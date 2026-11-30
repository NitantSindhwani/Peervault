export const MAX_CHAT_TEXT_LENGTH = 2000;

export interface PeerChatMessage {
  id: string;
  sender: 'sender' | 'receiver';
  text: string;
  timestamp: number;
  encrypted: boolean;
}

export interface DiagnosticsLogEntry {
  id: string;
  timestamp: string;
  category: 'ICE' | 'SIGNAL' | 'CHANNEL' | 'ERROR' | 'DATA' | 'INFO';
  message: string;
}

export interface TransferDiagnosticsInput {
  role: 'sender' | 'receiver';
  roomId: string | null;
  shareUrl: string | null;
  state: string;
  encryptionMode: string;
  securityCode: string | null;
  merkleVerified: 'idle' | 'verified' | 'mismatch';
  resumedChunks: number;
  telemetry: {
    bytesTransferred: number;
    totalBytes: number;
    progressPercent: number;
    speedBytesPerSec: number;
    rttMs: number;
    chunkIndex: number;
    totalChunks: number;
    bbrState: string;
    connectionType: string;
    merkleRoot: string | null;
    etaString: string;
    chunkSizeBytes: number;
  };
  logs: DiagnosticsLogEntry[];
  errorMsg: string | null;
}

export interface TransferDiagnosticsReport {
  schemaVersion: '1.0';
  generatedAt: string;
  role: 'sender' | 'receiver';
  roomId: string | null;
  redactedShareUrl: string | null;
  state: string;
  encryptionMode: string;
  securityCode: string | null;
  merkleVerified: 'idle' | 'verified' | 'mismatch';
  resumedChunks: number;
  errorMsg: string | null;
  telemetry: TransferDiagnosticsInput['telemetry'];
  logs: DiagnosticsLogEntry[];
}

export function sanitizeChatText(rawText: string): string {
  const withoutControls = rawText.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  return withoutControls.trim().slice(0, MAX_CHAT_TEXT_LENGTH);
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function encryptPeerChatText(
  key: CryptoKey,
  plaintext: string
): Promise<{ ivHex: string; cipherHex: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    encoded as unknown as BufferSource
  );
  return {
    ivHex: bytesToHex(iv),
    cipherHex: bytesToHex(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptPeerChatText(
  key: CryptoKey,
  ivHex: string,
  cipherHex: string
): Promise<string> {
  const iv = hexToBytes(ivHex);
  const cipherBytes = hexToBytes(cipherHex);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    cipherBytes as unknown as BufferSource
  );
  return sanitizeChatText(new TextDecoder().decode(plainBuffer));
}

/**
 * Strips URL hash fragments (#offer/...) and sensitive query parameters so
 * exported diagnostics JSON can safely be shared for support without leaking
 * WebRTC SDP tokens or room keys.
 */
export function redactShareUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url, 'https://peervault.local');
    parsed.hash = '';
    if (parsed.searchParams.has('t')) {
      parsed.searchParams.set('t', '[REDACTED]');
    }
    if (parsed.searchParams.has('token')) {
      parsed.searchParams.set('token', '[REDACTED]');
    }
    return url.startsWith('http') ? parsed.toString() : `${parsed.pathname}${parsed.search}`;
  } catch {
    return url.split('#')[0];
  }
}

export function buildTransferDiagnosticsReport(input: TransferDiagnosticsInput): TransferDiagnosticsReport {
  return {
    schemaVersion: '1.0',
    generatedAt: new Date().toISOString(),
    role: input.role,
    roomId: input.roomId,
    redactedShareUrl: redactShareUrl(input.shareUrl),
    state: input.state,
    encryptionMode: input.encryptionMode,
    securityCode: input.securityCode,
    merkleVerified: input.merkleVerified,
    resumedChunks: input.resumedChunks,
    errorMsg: input.errorMsg,
    telemetry: { ...input.telemetry },
    logs: input.logs.slice(-150),
  };
}
