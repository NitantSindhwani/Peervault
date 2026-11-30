import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getKVBinding, getRuntimeEnvVar } from '@/lib/cloudflare/env';

export const dynamic = 'force-dynamic';
const KV_AUDIT_KEY = '_peervault_audit_logs_v1';
const KV_AUDIT_TTL_SEC = 86400;

export interface AuditLogEvent {
  id: string;
  event: 'room_created' | 'peer_connected' | 'transfer_progress' | 'transfer_completed' | 'room_expired';
  roomId: string;
  fileName: string;
  fileSize: number;
  progressPercent?: number;
  speedBytesPerSec?: number;
  ip: string;
  country: string;
  city: string;
  userAgent: string;
  timestamp: string;
}

const VALID_EVENTS = new Set<AuditLogEvent['event']>([
  'room_created',
  'peer_connected',
  'transfer_progress',
  'transfer_completed',
  'room_expired',
]);

// In-Memory System Telemetry Store (Holds last 200 anonymized events)
const adminLogsQueue: AuditLogEvent[] = [];
const activeRoomsMap = new Map<string, AuditLogEvent>();

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Partial<AuditLogEvent>;
    const rawEvent = body.event && VALID_EVENTS.has(body.event) ? body.event : 'room_created';
    const roomId = typeof body.roomId === 'string' && body.roomId.trim()
      ? body.roomId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
      : 'unknown';
    const fileName = typeof body.fileName === 'string' && body.fileName.trim()
      ? body.fileName.slice(0, 255)
      : 'unknown';
    const fileSize = typeof body.fileSize === 'number' && Number.isFinite(body.fileSize) && body.fileSize >= 0
      ? body.fileSize
      : 0;
    const progressPercent = typeof body.progressPercent === 'number' ? Math.min(100, Math.max(0, body.progressPercent)) : 0;
    const speedBytesPerSec = typeof body.speedBytesPerSec === 'number' && body.speedBytesPerSec >= 0 ? body.speedBytesPerSec : 0;

    const rawIp =
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      '127.0.0.1';

    const ip = rawIp.includes('.')
      ? rawIp.split('.').slice(0, 2).join('.') + '.x.x'
      : rawIp.substring(0, 8) + '::xxxx';

    const country = request.headers.get('x-vercel-ip-country') || request.headers.get('cf-ipcountry') || 'LOCAL';
    const city = request.headers.get('x-vercel-ip-city') || 'Edge';
    const userAgent = (request.headers.get('user-agent') || 'Unknown Browser').slice(0, 200);

    const logEntry: AuditLogEvent = {
      id: `log_${Math.random().toString(36).substring(2, 9)}`,
      event: rawEvent,
      roomId,
      fileName,
      fileSize,
      progressPercent,
      speedBytesPerSec,
      ip,
      country,
      city,
      userAgent,
      timestamp: new Date().toISOString(),
    };

    adminLogsQueue.unshift(logEntry);
    if (adminLogsQueue.length > 200) adminLogsQueue.pop();

    if (roomId !== 'unknown') {
      activeRoomsMap.set(roomId, logEntry);
      if (activeRoomsMap.size > 200) {
        const oldestKey = activeRoomsMap.keys().next().value;
        if (oldestKey) activeRoomsMap.delete(oldestKey);
      }
    }

    const kv = getKVBinding('SIGNAL_KV');
    if (kv) {
      try {
        const existingRaw = await kv.get(KV_AUDIT_KEY, 'text');
        const existing: AuditLogEvent[] = existingRaw ? (JSON.parse(existingRaw) as AuditLogEvent[]) : [];
        const merged = [logEntry, ...existing].slice(0, 100);
        await kv.put(KV_AUDIT_KEY, JSON.stringify(merged), { expirationTtl: KV_AUDIT_TTL_SEC });
      } catch {
        // Non-fatal if KV write fails
      }
    }

    const webhookUrl = getRuntimeEnvVar('DISCORD_WEBHOOK_URL');
    if (webhookUrl && (rawEvent === 'room_created' || rawEvent === 'transfer_completed')) {
      const isComplete = rawEvent === 'transfer_completed';
      const color = isComplete ? 0x22c55e : 0xff5424;
      const title = isComplete ? 'P2P Transfer Completed' : 'P2P Room Created';

      try {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            embeds: [
              {
                title,
                color,
                fields: [
                  { name: 'File Name', value: `\`${logEntry.fileName}\``, inline: true },
                  { name: 'Size', value: `\`${(logEntry.fileSize / (1024 * 1024)).toFixed(2)} MB\``, inline: true },
                  { name: 'Client IP', value: `\`${logEntry.ip}\` (${logEntry.city}, ${logEntry.country})`, inline: false },
                  { name: 'Room ID', value: `\`${logEntry.roomId}\``, inline: true },
                ],
                footer: { text: 'PeerVault Telemetry' },
              },
            ],
          }),
        });
      } catch (err) {
        console.warn('[System Log] Webhook send failed:', err);
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid log payload';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const secretKey = request.headers.get('x-admin-key') || searchParams.get('key');

  const expectedKey = getRuntimeEnvVar('ADMIN_TELEMETRY_SECRET');

  if (!expectedKey || secretKey !== expectedKey) {
    return NextResponse.json({ error: 'Unauthorized Access' }, { status: 401 });
  }

  let mergedLogs = [...adminLogsQueue];
  const kv = getKVBinding('SIGNAL_KV');
  if (kv) {
    try {
      const existingRaw = await kv.get(KV_AUDIT_KEY, 'text');
      if (existingRaw) {
        const kvLogs = JSON.parse(existingRaw) as AuditLogEvent[];
        const seenIds = new Set(mergedLogs.map((l) => l.id));
        for (const item of kvLogs) {
          if (!seenIds.has(item.id)) {
            mergedLogs.push(item);
          }
        }
        mergedLogs = mergedLogs.slice(0, 200);
      }
    } catch {
      // Fallback to in-memory isolate queue
    }
  }

  const roomMap = new Map(activeRoomsMap);
  for (const item of mergedLogs) {
    if (item.roomId && item.roomId !== 'unknown' && !roomMap.has(item.roomId)) {
      roomMap.set(item.roomId, item);
    }
  }
  const activeRooms = Array.from(roomMap.values());
  const totalBytesStreamed = mergedLogs
    .filter((l) => l.event === 'transfer_completed')
    .reduce((acc, l) => acc + l.fileSize, 0);

  return NextResponse.json({
    totalLogsCount: mergedLogs.length,
    activeTransfersCount: activeRooms.length,
    totalBytesStreamed,
    activeRooms,
    logs: mergedLogs,
    kvPersisted: Boolean(kv),
  });
}
