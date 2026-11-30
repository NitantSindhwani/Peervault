import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CHAT_TEXT_LENGTH,
  sanitizeChatText,
  redactShareUrl,
  encryptPeerChatText,
  decryptPeerChatText,
  buildTransferDiagnosticsReport,
} from '@/lib/webrtc/diagnostics';
import { BackpressureController } from '@/lib/webrtc/backpressure';
import { evaluatePassphraseStrength } from '@/lib/utils/format';
import { removeFileReceipt } from '@/lib/notifications/receipts';

describe('Encrypted Peer Chat & Diagnostics Helper', () => {
  it('sanitizes control characters and enforces max message bounds cleanly', () => {
    const dirty = '  \u0000\u0007Hello\nPeer\tVault\u001B  ';
    assert.equal(sanitizeChatText(dirty), 'Hello\nPeer\tVault');

    const oversized = 'A'.repeat(MAX_CHAT_TEXT_LENGTH + 250);
    assert.equal(sanitizeChatText(oversized).length, MAX_CHAT_TEXT_LENGTH);
  });

  it('encrypts and decrypts peer chat payloads with AES-256-GCM and fresh random IVs', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const otherKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);

    const first = await encryptPeerChatText(key, 'Top secret transfer note');
    const second = await encryptPeerChatText(key, 'Top secret transfer note');

    assert.equal(first.ivHex.length, 24);
    assert.notEqual(first.ivHex, second.ivHex);
    assert.notEqual(first.cipherHex, second.cipherHex);

    const decoded = await decryptPeerChatText(key, first.ivHex, first.cipherHex);
    assert.equal(decoded, 'Top secret transfer note');

    await assert.rejects(() => decryptPeerChatText(otherKey, first.ivHex, first.cipherHex));
  });

  it('redacts SDP hash fragments and room capability tokens from exported diagnostics URLs', () => {
    const share = 'https://peervault.example/receive/room-abc?t=secretcap123&mode=p2p#offer/compressedsdp';
    const redacted = redactShareUrl(share);
    assert.equal(redacted, 'https://peervault.example/receive/room-abc?t=%5BREDACTED%5D&mode=p2p');
    assert.equal(redacted?.includes('#'), false);
    assert.equal(redacted?.includes('secretcap123'), false);
    assert.equal(redactShareUrl(null), null);
  });

  it('builds structured diagnostics JSON reports and bounds log tail to 150 entries', () => {
    const manyLogs = Array.from({ length: 180 }, (_, idx) => ({
      id: `log_${idx}`,
      timestamp: '12:00:00',
      category: 'INFO' as const,
      message: `Event ${idx}`,
    }));

    const report = buildTransferDiagnosticsReport({
      role: 'sender',
      roomId: 'room-42',
      shareUrl: 'https://peervault.example/receive/room-42#secret-hash',
      state: 'complete',
      encryptionMode: 'ML-KEM-1024 + ECDH + AES-256-GCM',
      securityCode: '842-913',
      merkleVerified: 'verified',
      resumedChunks: 12,
      telemetry: {
        bytesTransferred: 1024,
        totalBytes: 1024,
        progressPercent: 100,
        speedBytesPerSec: 512,
        rttMs: 14,
        chunkIndex: 1,
        totalChunks: 1,
        bbrState: 'PROBE_BW',
        connectionType: 'direct_host',
        merkleRoot: 'deadbeef'.repeat(8),
        etaString: '0s',
        chunkSizeBytes: 65408,
      },
      logs: manyLogs,
      errorMsg: null,
    });

    assert.equal(report.schemaVersion, '1.0');
    assert.equal(report.resumedChunks, 12);
    assert.equal(report.redactedShareUrl, 'https://peervault.example/receive/room-42');
    assert.equal(report.logs.length, 150);
    assert.equal(report.logs[0].id, 'log_30');
  });

  it('caps aggregate SCTP send buffering across parallel DataChannels to prevent video queue overflow', () => {
    const bp = new BackpressureController();
    const makeChannel = (bufferedAmount: number) =>
      ({
        readyState: 'open',
        bufferedAmount,
        bufferedAmountLowThreshold: 0,
        onbufferedamountlow: null,
      }) as unknown as RTCDataChannel;

    const lanesLow = [makeChannel(512 * 1024), makeChannel(512 * 1024), makeChannel(512 * 1024), makeChannel(512 * 1024)];
    assert.equal(bp.canSend(lanesLow[0], lanesLow), true);

    // 4 lanes x 1.1 MB = 4.4 MB exceeds 4 MB aggregate SCTP queue ceiling even though each lane < 1.25 MB
    const lanesHigh = [
      makeChannel(1_100_000),
      makeChannel(1_100_000),
      makeChannel(1_100_000),
      makeChannel(1_100_000),
    ];
    assert.equal(bp.canSend(lanesHigh[0], lanesHigh), false);
  });

  it('scores passphrase entropy progressively across weak, fair, strong, and vault-grade inputs', () => {
    const empty = evaluatePassphraseStrength('');
    assert.equal(empty.score, 1);
    assert.equal(empty.entropyBits, 0);

    const weak = evaluatePassphraseStrength('1234');
    assert.equal(weak.score, 1);
    assert.equal(weak.label, 'Weak');

    const fair = evaluatePassphraseStrength('alpha123');
    assert.equal(fair.score, 2);
    assert.equal(fair.label, 'Fair');

    const strong = evaluatePassphraseStrength('Tr0ub4dour#');
    assert.equal(strong.score, 3);
    assert.equal(strong.label, 'Strong');

    const vault = evaluatePassphraseStrength('Signal-Carbon-Vault#98!');
    assert.equal(vault.score, 4);
    assert.equal(vault.label, 'Vault-Grade');
    assert.ok(vault.entropyBits >= 80);
  });

  it('removes a single receipt cleanly via removeFileReceipt when storage is available', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevStorage = (globalThis as Record<string, unknown>).localStorage;

    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    (globalThis as Record<string, unknown>).window = {};
    (globalThis as Record<string, unknown>).localStorage = mockStorage;

    try {
      store.set(
        'peervault_receipts',
        JSON.stringify([
          { id: 'r1', fileName: 'clip.mp4', fileSize: 1024, type: 'sent', merkleRoot: 'aa', timestamp: 1 },
          { id: 'r2', fileName: 'doc.pdf', fileSize: 512, type: 'received', merkleRoot: 'bb', timestamp: 2 },
        ])
      );
      const remaining = removeFileReceipt('r1');
      assert.equal(remaining.length, 1);
      assert.equal(remaining[0].id, 'r2');
    } finally {
      if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWindow;
      if (prevStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
      else (globalThis as Record<string, unknown>).localStorage = prevStorage;
    }
  });
});
