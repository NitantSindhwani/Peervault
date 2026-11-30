import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getKVBinding, type KVStoreBinding } from '@/lib/cloudflare/env';

export const dynamic = 'force-dynamic';

const MAX_SIGNAL_BODY_BYTES = 512 * 1024;
const MAX_CANDIDATES_PER_SIDE = 64;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_ROOM_REQUESTS_PER_WINDOW = 240;
const MAX_OFFER_CREATES_PER_WINDOW = 120;

const TTL_SECONDS = 7200;
const TTL_MS = TTL_SECONDS * 1000;

interface IceCandidateRecord {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

interface SignalState {
  authHash?: string;
  offer?: Record<string, unknown>;
  answer?: Record<string, unknown> | string;
  peerJoinedAt?: number;
  senderCandidates: IceCandidateRecord[];
  receiverCandidates: IceCandidateRecord[];
  updatedAt: number;
}

const localCache = new Map<string, SignalState>();
const localCacheTimers = new Map<string, ReturnType<typeof setTimeout>>();
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
const roomWriteQueues = new Map<string, Promise<unknown>>();

/**
 * Serializes read-modify-write mutations per room so concurrent signaling frames
 * (e.g. submit_answer and ICE candidates) never overwrite each other.
 */
function withRoomLock<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
  const previous = roomWriteQueues.get(roomId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(fn);
  roomWriteQueues.set(roomId, next);
  next.finally(() => {
    if (roomWriteQueues.get(roomId) === next) {
      roomWriteQueues.delete(roomId);
    }
  });
  return next;
}

function getClientKey(request: NextRequest): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp;
  const realIp = request.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return 'local-client';
}

function checkRateLimit(bucketKey: string, maxRequests = MAX_ROOM_REQUESTS_PER_WINDOW): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const bucket = rateLimitBuckets.get(bucketKey);
  if (!bucket || now >= bucket.resetAt) {
    if (rateLimitBuckets.size > 5000) {
      rateLimitBuckets.clear();
    }
    rateLimitBuckets.set(bucketKey, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  bucket.count += 1;
  if (bucket.count > maxRequests) {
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

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function isAuthorizedForRoom(request: NextRequest, state: SignalState): Promise<boolean> {
  if (!state.authHash) return true;
  const token = request.headers.get('x-room-token');
  if (!token) return false;
  try {
    const candidateHash = await sha256Hex(token);
    return candidateHash === state.authHash;
  } catch {
    return false;
  }
}

function sanitizePublicSignalView(state: SignalState) {
  return {
    offer: state.offer,
    answer: state.answer,
    peerJoinedAt: state.peerJoinedAt,
    senderCandidates: state.senderCandidates,
    receiverCandidates: state.receiverCandidates,
    updatedAt: state.updatedAt,
  };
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

function getKV(): KVStoreBinding | null {
  return getKVBinding<KVStoreBinding>('SIGNAL_KV');
}

async function kvGet(kv: KVStoreBinding, roomId: string): Promise<SignalState> {
  try {
    const raw = await kv.get(roomId, 'text');
    if (raw) return JSON.parse(raw) as SignalState;
  } catch {}
  return { senderCandidates: [], receiverCandidates: [], updatedAt: Date.now() };
}

async function kvSet(kv: KVStoreBinding, roomId: string, state: SignalState) {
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
  const clientKey = getClientKey(request);
  const { searchParams } = new URL(request.url);
  const cleanId = sanitizeRoomId(searchParams.get('roomId'));

  const rl = checkRateLimit(
    `room:${clientKey}:${cleanId ?? 'invalid'}`,
    cleanId ? MAX_ROOM_REQUESTS_PER_WINDOW : 60
  );
  if (!rl.allowed) {
    return signalResponse(
      { error: 'Rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  if (!cleanId) return signalResponse({ error: 'Missing or invalid roomId' }, { status: 400 });

  const state = await readState(cleanId);
  if (!(await isAuthorizedForRoom(request, state))) {
    return signalResponse({ error: 'Room capability token required or invalid' }, { status: 403 });
  }

  return signalResponse(sanitizePublicSignalView(state));
}

export async function POST(request: NextRequest) {
  try {
    const clientKey = getClientKey(request);
    const contentLength = Number(request.headers.get('content-length') || '0');
    if (contentLength > MAX_SIGNAL_BODY_BYTES) {
      return signalResponse({ error: 'Signal payload is too large' }, { status: 413 });
    }

    const body = (await request.json()) as {
      roomId?: string;
      action?: string;
      authHash?: string;
      offer?: Record<string, unknown>;
      answer?: Record<string, unknown> | string;
      candidate?: IceCandidateRecord;
    };

    const cleanId = sanitizeRoomId(body.roomId ?? null);
    const rl = checkRateLimit(
      `room:${clientKey}:${cleanId ?? 'invalid'}`,
      cleanId ? MAX_ROOM_REQUESTS_PER_WINDOW : 60
    );
    if (!rl.allowed) {
      return signalResponse(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
      );
    }

    if (!cleanId) return signalResponse({ error: 'Missing or invalid roomId' }, { status: 400 });

    const { action, offer, answer, candidate, authHash } = body;

    return await withRoomLock(cleanId, async () => {
      const state = await readState(cleanId);

      if (action === 'submit_offer' && offer && typeof offer === 'object') {
        if (!state.offer) {
          const createRl = checkRateLimit(`create:${clientKey}`, MAX_OFFER_CREATES_PER_WINDOW);
          if (!createRl.allowed) {
            return signalResponse(
              { error: 'Room creation rate limit exceeded' },
              { status: 429, headers: { 'Retry-After': String(createRl.retryAfterSec) } }
            );
          }
        }
        if (state.authHash && !(await isAuthorizedForRoom(request, state))) {
          return signalResponse({ error: 'Room already claimed by another sender token' }, { status: 403 });
        }
        if (!state.authHash && typeof authHash === 'string' && /^[a-f0-9]{64}$/i.test(authHash)) {
          state.authHash = authHash.toLowerCase();
        }
        state.offer = offer;
        await writeState(cleanId, state);
        return signalResponse({ success: true, message: 'Offer registered' });
      }

      if (!(await isAuthorizedForRoom(request, state))) {
        return signalResponse({ error: 'Room capability token required or invalid' }, { status: 403 });
      }

      if (action === 'submit_answer' && answer) {
        state.answer = answer;
        state.peerJoinedAt = state.peerJoinedAt || Date.now();
        await writeState(cleanId, state);
        return signalResponse({ success: true, message: 'Answer registered' });
      }

      if (action === 'peer_joined') {
        state.peerJoinedAt = Date.now();
        await writeState(cleanId, state);
        return signalResponse({ success: true, peerJoinedAt: state.peerJoinedAt });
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
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Server error';
    return signalResponse({ error: message }, { status: 500 });
  }
}
