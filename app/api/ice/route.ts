import { NextResponse } from 'next/server';
import { getRuntimeEnvVar } from '@/lib/cloudflare/env';

export const dynamic = 'force-dynamic';

const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.services.mozilla.com:3478' },
];

export async function GET() {
  const iceServers: RTCIceServer[] = [...STUN_SERVERS];
  let turnConfigured = false;

  // Option 1: Static / metered TURN server configured via server env vars
  const turnUrlsRaw = getRuntimeEnvVar('TURN_URLS');
  const turnUser = getRuntimeEnvVar('TURN_USERNAME');
  const turnCred = getRuntimeEnvVar('TURN_CREDENTIAL');

  if (turnUrlsRaw && turnUser && turnCred) {
    const urls = turnUrlsRaw
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      iceServers.push({
        urls,
        username: turnUser,
        credential: turnCred,
      });
      turnConfigured = true;
    }
  }

  // Option 2: Cloudflare Calls ephemeral TURN credentials (1h TTL)
  const cfTurnId = getRuntimeEnvVar('CF_TURN_TOKEN_ID');
  const cfTurnToken = getRuntimeEnvVar('CF_TURN_API_TOKEN');
  if (!turnConfigured && cfTurnId && cfTurnToken) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${cfTurnId}/credentials/generate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfTurnToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl: 3600 }),
          signal: controller.signal,
        }
      );
      clearTimeout(timeout);
      if (res.ok) {
        const data = (await res.json()) as { iceServers?: RTCIceServer | RTCIceServer[] };
        if (data.iceServers) {
          const cfServers = Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
          iceServers.push(...cfServers);
          turnConfigured = true;
        }
      }
    } catch {
      // Fall back silently to STUN servers if TURN API is unreachable
    }
  }

  return NextResponse.json(
    { iceServers, turnConfigured },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}
