import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const MAX_SIGNAL_BODY_BYTES = 512 * 1024;
const MAX_CANDIDATES_PER_SIDE = 64;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 180;

// Signal state TTL: 2 hours in seconds (Cloudflare KV), in ms for in-memory fallback
const TTL_SECONDS = 7200;
const TTL_MS = TTL_SECONDS * 1000;

interface IceCandidateRecord {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

interface SignalState {
  offer?: Record<string, unknown>;
  answer?: Record<string, unknown> | string;
  senderCandidates: IceCandidateRecord[];
  receiverCandidates: IceCandidateRecord[];
  updatedAt: number;
}

const localCache = new Map<string, SignalState>();
const localCacheTimers = new Map<string, ReturnType<typeof setTimeout>>();
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function getClientKey(request: NextRequest): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp;
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return 'local-client';
}

function checkRateLimit(clientKey: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const bucket = rateLimitBuckets.get(clientKey);
  if (!bucket || now >= bucket.resetAt) {
    if (rateLimitBuckets.size > 5000) {
      rateLimitBuckets.clear();
    }
    rateLimitBuckets.set(clientKey, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  bucket.count += 1;
  if (bucket.count > MAX_REQUESTS_PER_WINDOW) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function sanitizeRoomId(roomId: string | null): string | null {
  if (!roomId) return null;
  const clean = roomId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (clean.length < 3 || clean.length > 64) return null;
  return clean;
}

function localGet(roomId: string): SignalState {
  return localCache.get(roomId) ?? { senderCandidates: [], receiverCandidates: [], updatedAt: Date.now() };
}

function localSet(roomId: string, state: SignalState) {
  state.updatedAt = Date.now();
  localCache.set(roomId, state);
  if (localCacheTimers.has(roomId)) clearTimeout(localCacheTimers.get(roomId)!);
  localCacheTimers.set(roomId, setTimeout(() => {
    localCache.delete(roomId);
    localCacheTimers.delete(roomId);
  }, TTL_MS));
}

function getKV(): KVNamespace | null {
  try {
    const env = process.env as unknown as Record<string, unknown>;
    if (env?.SIGNAL_KV) return env.SIGNAL_KV as KVNamespace;
    const g = globalThis as unknown as {
      SIGNAL_KV?: KVNamespace;
      __env__?: { SIGNAL_KV?: KVNamespace };
      env?: { SIGNAL_KV?: KVNamespace };
    };
    if (g?.SIGNAL_KV) return g.SIGNAL_KV;
    if (g?.__env__?.SIGNAL_KV) return g.__env__.SIGNAL_KV;
    if (g?.env?.SIGNAL_KV) return g.env.SIGNAL_KV;
    return null;
  } catch {
    return null;
  }
}

async function kvGet(kv: KVNamespace, roomId: string): Promise<SignalState> {
  try {
    const raw = await kv.get(roomId, 'text');
    if (raw) return JSON.parse(raw) as SignalState;
  } catch {}
  return { senderCandidates: [], receiverCandidates: [], updatedAt: Date.now() };
}

async function kvSet(kv: KVNamespace, roomId: string, state: SignalState) {
  state.updatedAt = Date.now();
  try {
    await kv.put(roomId, JSON.stringify(state), { expirationTtl: TTL_SECONDS });
  } catch {}
}

async function readState(roomId: string): Promise<SignalState> {
  const kv = getKV();
  if (kv) return kvGet(kv, roomId);
  return localGet(roomId);
}

async function writeState(roomId: string, state: SignalState) {
  const kv = getKV();
  if (kv) return kvSet(kv, roomId, state);
  localSet(roomId, state);
}

function signalResponse(body: unknown, init?: ResponseInit) {
  return NextResponse.json(body, {
    ...init,
    headers: {
      'Cache-Control': 'no-store, no-cache, max-age=0, must-revalidate',
      ...(init?.headers || {}),
    },
  });
}

export async function GET(request: NextRequest) {
  const rl = checkRateLimit(getClientKey(request));
  if (!rl.allowed) {
    return signalResponse(
      { error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  const { searchParams } = new URL(request.url);
  const cleanId = sanitizeRoomId(searchParams.get('roomId'));
  if (!cleanId) return signalResponse({ error: 'Missing or invalid roomId' }, { status: 400 });

  const state = await readState(cleanId);
  return signalResponse(state);
}

export async function POST(request: NextRequest) {
  try {
    const rl = checkRateLimit(getClientKey(request));
    if (!rl.allowed) {
      return signalResponse(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
      );
    }

    const contentLength = Number(request.headers.get('content-length') || '0');
    if (contentLength > MAX_SIGNAL_BODY_BYTES) {
      return signalResponse({ error: 'Signal payload is too large' }, { status: 413 });
    }

    const body = (await request.json()) as {
      roomId?: string;
      action?: string;
      offer?: Record<string, unknown>;
      answer?: Record<string, unknown> | string;
      candidate?: IceCandidateRecord;
    };

    const cleanId = sanitizeRoomId(body.roomId ?? null);
    if (!cleanId) return signalResponse({ error: 'Missing or invalid roomId' }, { status: 400 });

    const { action, offer, answer, candidate } = body;
    const state = await readState(cleanId);

    if (action === 'submit_offer' && offer && typeof offer === 'object') {
      state.offer = offer;
      await writeState(cleanId, state);
      return signalResponse({ success: true, message: 'Offer registered' });
    }

    if (action === 'submit_answer' && answer) {
      state.answer = answer;
      await writeState(cleanId, state);
      return signalResponse({ success: true, message: 'Answer registered' });
    }

    if (action === 'submit_sender_candidate' && candidate && typeof candidate === 'object') {
      if (!state.senderCandidates) state.senderCandidates = [];
      if (state.senderCandidates.length < MAX_CANDIDATES_PER_SIDE) {
        const key = JSON.stringify(candidate);
        if (!state.senderCandidates.some((c) => JSON.stringify(c) === key)) {
          state.senderCandidates.push(candidate);
          await writeState(cleanId, state);
        }
      }
      return signalResponse({ success: true });
    }

    if (action === 'submit_receiver_candidate' && candidate && typeof candidate === 'object') {
      if (!state.receiverCandidates) state.receiverCandidates = [];
      if (state.receiverCandidates.length < MAX_CANDIDATES_PER_SIDE) {
        const key = JSON.stringify(candidate);
        if (!state.receiverCandidates.some((c) => JSON.stringify(c) === key)) {
          state.receiverCandidates.push(candidate);
          await writeState(cleanId, state);
        }
      }
      return signalResponse({ success: true });
    }

    return signalResponse({ error: 'Invalid action' }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Server error';
    return signalResponse({ error: message }, { status: 500 });
  }
}

interface KVNamespace {
  get(key: string, type: 'text'): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}
