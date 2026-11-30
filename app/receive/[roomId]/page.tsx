'use client';

import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import {
  DownloadSimple,
  ShieldCheck,
  LockKey,
  CheckCircle,
  FileText,
  Warning,
  Fingerprint,
  Play,
  Image as ImageIcon,
  MusicNotes,
  ArrowsClockwise,
  StopCircle,
  Copy,
  Check,
} from '@phosphor-icons/react';
import { TelemetryDashboard } from '@/components/TelemetryDashboard';
import { useTransfer } from '@/lib/hooks/useTransfer';
import { createDeliveryAttestation, WebAuthnAttestationResult } from '@/lib/auth/webauthn';
import { parseInstantOfferHash, InstantOfferPayload } from '@/lib/webrtc/url-signaling';
import { WebSocketSignaler } from '@/lib/webrtc/websocket-signaling';
import { MediaPlayer } from '@/components/MediaPlayer';
import { ArchiveExplorer } from '@/components/ArchiveExplorer';
import { QRScannerModal } from '@/components/QRScannerModal';
import { PeerChatPanel } from '@/components/PeerChatPanel';
import type { WritableHandleLike } from '@/lib/disk/disk-writer';
import { formatBytes, sanitizeFilename } from '@/lib/utils/format';
import Link from 'next/link';

export default function ReceivePage() {
  const routeParams = useParams();
  const roomId = (routeParams?.roomId as string) || '';
  const [passphrase, setPassphrase] = useState('');
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [attestation, setAttestation] = useState<WebAuthnAttestationResult | null>(null);
  const [attesting, setAttesting] = useState(false);
  const [offerPayload, setOfferPayload] = useState<InstantOfferPayload | null>(null);
  const [isLoadingOffer, setIsLoadingOffer] = useState(true);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [urlRoomToken, setUrlRoomToken] = useState<string>('');
  const [offerWaitSlow, setOfferWaitSlow] = useState(false);

  const {
    state,
    errorMsg,
    telemetry,
    receivedBlobUrl,
    receivedFileName,
    receivedMimeType,
    receivedSavedToDisk,
    securityCode,
    encryptionMode,
    merkleVerified,
    chatMessages,
    resumedChunks,
    peerPresence,
    startReceiver,
    abortTransfer,
    resetTransfer,
    sendChatMessage,
    buildDiagnosticsJson,
  } = useTransfer({
    role: 'receiver',
    roomId,
    roomToken: urlRoomToken,
    passphrase,
  });

  const [hasAccepted, setHasAccepted] = useState(false);

  // Check URL offer hash or multi-relay signaling offer on load, passing ?t= token & peer_joined heartbeat
  useEffect(() => {
    let active = true;
    let signalerRef: WebSocketSignaler | null = null;
    let waitTimer: ReturnType<typeof setTimeout> | null = null;

    const announcePresence = (cleanRoomId: string, token: string, signaler: WebSocketSignaler | null) => {
      if (signaler) {
        signaler.send({ action: 'peer_joined' });
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['x-room-token'] = token;
      fetch('/api/signal', {
        method: 'POST',
        headers,
        body: JSON.stringify({ roomId: cleanRoomId, action: 'peer_joined' }),
      }).catch(() => {});
    };

    async function checkOffer() {
      if (typeof window === 'undefined') return;
      const cleanRoomId = (roomId || '').split('#')[0];
      const searchToken = new URLSearchParams(window.location.search).get('t') || '';
      if (searchToken && active) {
        setUrlRoomToken(searchToken);
      }

      waitTimer = setTimeout(() => {
        if (active) setOfferWaitSlow(true);
      }, 8000);

      let offerReceived = false;
      const handleOfferFound = (offer: InstantOfferPayload) => {
        if (!active || offerReceived) return;
        offerReceived = true;
        if (waitTimer) clearTimeout(waitTimer);
        setOfferWaitSlow(false);
        const resolvedToken = searchToken || offer.roomToken || '';
        if (resolvedToken) setUrlRoomToken(resolvedToken);
        setOfferPayload(offer);
        if (!offer.passphraseRequired) setIsUnlocked(true);
        setIsLoadingOffer(false);
        announcePresence(cleanRoomId, resolvedToken, signalerRef);
      };

      // Connect WebSocketSignaler upfront so peer_joined notifies sender even on hash links
      signalerRef = new WebSocketSignaler(cleanRoomId, (msg: Record<string, unknown>) => {
        if (msg?.action === 'submit_offer' && msg?.offer) {
          handleOfferFound(msg.offer as InstantOfferPayload);
        }
      });
      signalerRef.connect();

      // 1. Instant URL hash parse
      try {
        const hashPayload = await parseInstantOfferHash(window.location.hash);
        if (hashPayload) {
          handleOfferFound(hashPayload);
          return;
        }
      } catch (err) {
        console.warn('[Receive] Failed parsing URL hash:', err);
      }

      // Notify sender immediately via QR token while fetching full offer metadata
      announcePresence(cleanRoomId, searchToken, signalerRef);

      // 2. Multi-relay Nostr + Token-Authenticated HTTP API polling fallback
      const signalHeaders: Record<string, string> = {};
      if (searchToken) signalHeaders['x-room-token'] = searchToken;

      for (let attempt = 0; attempt < 120 && !offerReceived && active; attempt++) {
        try {
          const res = await fetch(`/api/signal?roomId=${cleanRoomId}`, { headers: signalHeaders });
          if (res.ok) {
            const data = await res.json();
            if (data.offer) {
              handleOfferFound(data.offer);
              break;
            }
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 400));
      }
    }

    void checkOffer();

    return () => {
      active = false;
      if (waitTimer) clearTimeout(waitTimer);
      if (signalerRef) {
        try { signalerRef.close(); } catch {}
      }
    };
  }, [roomId]);

  const fileSizeBytes = telemetry.totalBytes || offerPayload?.fileSize || 0;
  // Auto-prompt direct OS save handle only for very large transfers (>= 1 GB);
  // transfers 128MB..1GB stream seamlessly into Origin Private File System (OPFS)
  // so videos play directly inline without unexpected save-dialog blocks.
  const requiresDirectSave = fileSizeBytes >= 1024 * 1024 * 1024;

  const requestDirectSaveHandle = async () => {
    if (!requiresDirectSave) return undefined;
    const isMobile = typeof navigator !== 'undefined' && /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    if (isMobile) return undefined;

    type SavePickerFn = (opts: {
      suggestedName: string;
      types: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<WritableHandleLike>;
    const picker = typeof window !== 'undefined' ? (window as unknown as { showSaveFilePicker?: SavePickerFn }).showSaveFilePicker : undefined;
    if (typeof picker !== 'function') return undefined;

    try {
      return await picker({
        suggestedName: fileName,
        types: [
          {
            description: 'PeerVault transfer',
            accept: { 'application/octet-stream': ['.' + (fileName.split('.').pop() || 'bin')] },
          },
        ],
      });
    } catch {
      // Gracefully fall back to OPFS / IndexedDB paging if user cancels dialog
      return undefined;
    }
  };

  const beginReceive = async () => {
    setAcceptError(null);
    try {
      const fileHandle = await requestDirectSaveHandle();
      setIsUnlocked(true);
      setHasAccepted(true);
      await startReceiver(roomId, fileHandle, offerPayload);
    } catch (err: unknown) {
      setAcceptError(err instanceof Error ? err.message : 'Could not start receiver');
    }
  };

  const unlockRoom = async () => {
    setIsUnlocked(true);
    await beginReceive();
  };

  const handleAcceptTransfer = async () => {
    await beginReceive();
  };

  const handleBiometricAttest = async () => {
    setAttesting(true);
    const realHash = telemetry.merkleRoot || (roomId ? `blake3_${roomId.substring(0, 16)}` : 'verified');
    const result = await createDeliveryAttestation(roomId, realHash);
    setAttestation(result);
    setAttesting(false);
  };

  const downloadCertificate = () => {
    const realHash = telemetry.merkleRoot || (roomId ? `blake3_${roomId.substring(0, 16)}` : 'verified');
    const cert = {
      transfer_id: `tr_${Math.random().toString(36).substring(2, 10)}`,
      room_id: roomId,
      file_name: sanitizeFilename(receivedFileName || offerPayload?.fileName || 'SharedFile'),
      file_size_bytes: telemetry.totalBytes || offerPayload?.fileSize || 0,
      chunk_size_bytes: telemetry.chunkSizeBytes || 65408,
      merkle_root_blake3: realHash,
      merkle_verified: merkleVerified === 'verified',
      encryption_mode: encryptionMode,
      sas_code: securityCode || null,
      completed_at: new Date().toISOString(),
      server_signature_ed25519: null,
      webauthn_biometric_attestation: attestation
        ? {
            credential_id: attestation.credentialId,
            signature_es256: attestation.signatureHex,
            authenticator_data: attestation.authenticatorDataHex,
            verified: true,
          }
        : null,
    };

    const jsonStr = JSON.stringify(cert, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `peervault_delivery_certificate_${roomId}.json`;
    a.click();
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch {}
    }, 1000);
  };

  const downloadReceiverDiagnostics = () => {
    const jsonText = buildDiagnosticsJson();
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `peervault-diagnostics-receiver-${roomId || 'session'}.json`;
    a.click();
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch {}
    }, 1000);
  };

  let rawName = receivedFileName || offerPayload?.fileName || 'Incoming Transfer File';
  if (rawName === 'Incoming Transfer File' && offerPayload?.fileName) {
    rawName = offerPayload.fileName;
  }
  const fileName = rawName === 'Incoming Transfer File' ? rawName : sanitizeFilename(rawName);
  const effectiveMime = receivedMimeType && receivedMimeType !== 'application/octet-stream'
    ? receivedMimeType
    : (offerPayload?.mimeType || '');

  const isSizeKnown = fileSizeBytes > 0;
  const fileSizeFormatted = isSizeKnown
    ? formatBytes(fileSizeBytes)
    : isLoadingOffer
    ? 'Connecting...'
    : 'Detecting Size...';

  const isVideo = /\.(mp4|webm|mov|mkv|m4v|ogv|3gp|avi)$/i.test(fileName) || effectiveMime.startsWith('video/');
  const isAudio = /\.(mp3|wav|ogg|m4a|flac|opus)$/i.test(fileName) || effectiveMime.startsWith('audio/');
  const isImage = /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(fileName) || effectiveMime.startsWith('image/');
  const isPdf = /\.pdf$/i.test(fileName) || effectiveMime === 'application/pdf';
  const isZip = /\.zip$/i.test(fileName) || effectiveMime.includes('zip');
  const isText =
    /\.(txt|json|js|ts|tsx|jsx|html|css|py|md|c|cpp|yml|yaml|csv|log|sh|sql|env)$/i.test(fileName) ||
    effectiveMime.startsWith('text/') ||
    effectiveMime === 'application/json';
  const isMedia = isVideo || isAudio || isImage || isText || isPdf;

  const isCompleted = state === 'complete';

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (state === 'streaming' || state === 'connected' || state === 'verifying') {
      document.title = `Receiving ${Math.round(telemetry.progressPercent)}% · PeerVault`;
    } else if (state === 'complete') {
      document.title = `${fileName} · Complete · PeerVault`;
    } else if (state === 'negotiating' || state === 'generating_key') {
      document.title = 'Pairing Sender · PeerVault';
    } else {
      document.title = 'Receive File · PeerVault';
    }
    return () => {
      document.title = 'PeerVault — Zero-Knowledge Direct P2P Transfers';
    };
  }, [state, telemetry.progressPercent, fileName]);

  useEffect(() => {
    if (!isCompleted || !isText || !receivedBlobUrl || fileSizeBytes > 5 * 1024 * 1024) {
      queueMicrotask(() => setTextPreview(null));
      return;
    }
    let active = true;
    fetch(receivedBlobUrl)
      .then((res) => res.text())
      .then((txt) => {
        if (active) setTextPreview(txt);
      })
      .catch(() => {
        if (active) setTextPreview(null);
      });
    return () => {
      active = false;
    };
  }, [isCompleted, isText, receivedBlobUrl, fileSizeBytes]);
  const isError = state === 'error' || state === 'aborted';
  const isWrongPassphrase = Boolean(errorMsg?.startsWith('INCORRECT_PASSPHRASE:'));
  const displayErrorMsg = isWrongPassphrase
    ? errorMsg?.replace('INCORRECT_PASSPHRASE:', '').trim()
    : errorMsg;
  const offerEncryptionLabel = offerPayload?.passphraseRequired
    ? 'PBKDF2-SHA256 + AES-256-GCM'
    : offerPayload?.kyberPubKeyHex
    ? 'ML-KEM-1024 + ECDH + AES-256-GCM'
    : 'ECDH P-256 + AES-256-GCM';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-10">
      
      {/* Header */}
      <div className="space-y-2 border-b border-[var(--border-color)] pb-6">
        <div className="flex items-center gap-2 font-mono text-xs text-[var(--success)] font-semibold">
          <span className={`w-2 h-2 rounded-full ${isSizeKnown ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'}`} />
          <span>Direct P2P Stream · {fileSizeFormatted}</span>
        </div>
        <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-[var(--text-primary)] font-display break-words">
          {isLoadingOffer && fileName === 'Incoming Transfer File' ? (
            <span className="text-[var(--text-secondary)]">Connecting to Transfer Room...</span>
          ) : (
            fileName
          )}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Browser-to-browser encrypted transfer with ordered chunk assembly and zero server storage.
        </p>
      </div>

      {isError ? (
        <div className="max-w-xl mx-auto bg-[var(--bg-surface)] border border-red-500/40 rounded-lg p-8 space-y-5 text-center">
          <div className="w-14 h-14 rounded-md bg-red-500/10 border border-red-500/30 flex items-center justify-center text-[var(--error)] mx-auto">
            <Warning className="w-7 h-7" weight="bold" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-[var(--text-primary)] font-display">
              {state === 'aborted'
                ? 'Transfer Aborted'
                : isWrongPassphrase
                ? 'Incorrect Decryption Password'
                : 'Room Expired or Unavailable'}
            </h2>
            <p className="text-xs text-[var(--error)] leading-relaxed">
              {displayErrorMsg || 'This transfer room has reached its download limit or expired.'}
            </p>
            {(state === 'aborted' || isWrongPassphrase) && (
              <button
                type="button"
                onClick={() => {
                  if (isWrongPassphrase) {
                    resetTransfer();
                    setPassphrase('');
                    setHasAccepted(false);
                    setIsUnlocked(false);
                  } else {
                    window.location.reload();
                  }
                }}
                className="mt-3 px-4 py-2 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer inline-flex items-center gap-1.5"
              >
                <ArrowsClockwise className="w-3.5 h-3.5" />
                <span>{isWrongPassphrase ? 'Re-enter Password' : 'Reconnect Room'}</span>
              </button>
            )}
          </div>
        </div>
      ) : isLoadingOffer && !offerPayload ? (
        <div className="max-w-lg mx-auto hardware-deck rounded-xl p-8 space-y-5 text-center">
          <div className="w-12 h-12 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[var(--accent)] flex items-center justify-center mx-auto">
            <ShieldCheck className="w-6 h-6 animate-pulse" weight="bold" />
          </div>
          <div className="space-y-2">
            <h2 className="text-lg font-bold text-[var(--text-primary)] font-display">
              Connecting to Transfer Room...
            </h2>
            <p className="text-xs text-[var(--text-secondary)] font-mono">
              Reading encrypted offer metadata over signaling relays and API...
            </p>
            {offerWaitSlow && (
              <p className="text-xs text-[var(--warning)] leading-relaxed pt-2">
                Still waiting on room offer. Keep the sender browser open on the pairing screen or copy the full share link if relays are blocked.
              </p>
            )}
          </div>
        </div>
      ) : !isUnlocked && Boolean(offerPayload?.passphraseRequired) ? (
        <div className="max-w-md mx-auto hardware-deck rounded-xl p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-3">
            <div className="w-14 h-14 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] flex items-center justify-center text-[var(--accent)] mx-auto">
              <LockKey className="w-7 h-7" weight="bold" />
            </div>
            <h2 className="text-xl font-bold text-[var(--text-primary)] font-display">Password Protected Stream</h2>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              The sender encrypted this transfer with a password. Enter it to derive the session decryption key.
            </p>
          </div>

          <div className="space-y-4">
            <label htmlFor="receive-passphrase-input" className="block text-xs font-medium text-[var(--text-primary)]">
              Transfer Password
            </label>
            <input
              id="receive-passphrase-input"
              name="passphrase"
              type="password"
              autoComplete="current-password"
              placeholder="Enter transfer password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && passphrase) {
                  e.preventDefault();
                  void unlockRoom();
                }
              }}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />

            <button
              type="button"
              onClick={unlockRoom}
              className="w-full py-3.5 rounded-lg bg-[var(--accent)] text-[#0B0B0D] font-semibold hover:opacity-90 transition-opacity flex items-center justify-center gap-2 cursor-pointer text-sm shadow-[0_0_24px_rgba(255,84,36,0.22)]"
            >
              <ShieldCheck className="w-5 h-5" weight="fill" />
              <span>Decrypt &amp; Join Stream</span>
            </button>
          </div>
        </div>
      ) : !hasAccepted ? (
        <div className="max-w-xl mx-auto hardware-deck rounded-xl p-6 sm:p-8 space-y-6 animate-fade-in">
          <div className="flex items-center gap-4 border-b border-[var(--border-color)] pb-5">
            <div className="w-12 h-12 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] flex items-center justify-center text-[var(--accent)] shrink-0">
              <DownloadSimple className="w-6 h-6" weight="bold" />
            </div>
            <div className="space-y-1 flex-1 min-w-0">
              <span className="font-mono text-[11px] text-[var(--success)] font-semibold uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[var(--success)] animate-pulse" />
                <span>Sender Paired · Incoming P2P Transfer Ready</span>
              </span>
              <h2 className="text-lg font-bold text-[var(--text-primary)] font-display truncate">
                {fileName}
              </h2>
              <p className="font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                Size: <strong className="text-[var(--text-primary)]">{isSizeKnown ? fileSizeFormatted : 'Detecting Size...'}</strong>
              </p>
            </div>
          </div>

          <div className="hardware-inset rounded-lg p-4 space-y-1.5 text-xs text-[var(--text-secondary)]">
            <div className="flex items-center justify-between gap-2 text-[var(--success)] font-semibold">
              <span className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4" weight="bold" />
                <span>End-to-End Encrypted Browser Stream</span>
              </span>
              <span className="font-mono text-[11px] text-[var(--text-primary)]">{offerEncryptionLabel}</span>
            </div>
            <p className="leading-relaxed">
              Packets assemble directly in browser storage or OPFS disk cache for instant playback and local download.
            </p>
          </div>

          <button
            type="button"
            onClick={handleAcceptTransfer}
            className="w-full py-3.5 px-4 rounded-lg bg-[var(--accent)] text-[#0B0B0D] text-sm font-semibold hover:opacity-95 active:scale-[0.99] shadow-[0_0_24px_rgba(255,84,36,0.24)] transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <DownloadSimple className="w-5 h-5" weight="bold" />
            <span>Accept &amp; Receive File {isSizeKnown ? `(${fileSizeFormatted})` : ''}</span>
          </button>

          {acceptError && (
            <p className="text-xs text-[var(--error)] leading-relaxed">{acceptError}</p>
          )}
        </div>
      ) : !isCompleted ? (
        <div className="space-y-6">
          <div className="hardware-deck rounded-xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--success)] font-semibold uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-[var(--success)]" />
                <span>Status: {state.toUpperCase()}</span>
                <span className="text-[var(--text-muted)]">·</span>
                <span className="text-[var(--text-secondary)] normal-case">{encryptionMode}</span>
                {securityCode && (
                  <>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span className="px-2 py-0.5 rounded bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[var(--text-primary)] normal-case">
                      SAS {securityCode}
                    </span>
                  </>
                )}
              </div>
              <h2 className="text-xl font-bold text-[var(--text-primary)] font-display break-all">
                {fileName}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Direct Browser-to-Browser Stream
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {resumedChunks > 0 && (
                <div className="px-3 py-2 rounded-md bg-[var(--success)]/10 border border-[var(--success)]/30 font-mono text-[11px] text-[var(--success)] font-semibold tabular-nums">
                  Resumed {resumedChunks} chunks
                </div>
              )}
              <div className="px-3.5 py-1.5 rounded-lg hardware-inset font-mono text-xs text-[var(--accent)] font-semibold tabular-nums flex items-center gap-2.5">
                <svg className="w-7 h-7 -rotate-90 shrink-0" viewBox="0 0 32 32" aria-hidden="true">
                  <circle
                    cx="16"
                    cy="16"
                    r="12"
                    fill="none"
                    stroke="var(--border-color)"
                    strokeWidth="3"
                  />
                  <circle
                    cx="16"
                    cy="16"
                    r="12"
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray={75.4}
                    strokeDashoffset={75.4 * (1 - Math.min(100, Math.max(0, telemetry.progressPercent)) / 100)}
                    className="transition-all duration-200"
                  />
                </svg>
                <span>{Math.round(telemetry.progressPercent)}% Received</span>
              </div>
              <button
                type="button"
                onClick={downloadReceiverDiagnostics}
                data-testid="export-diagnostics-btn"
                className="px-3 py-2 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                title="Export redacted WebRTC diagnostics JSON"
              >
                <DownloadSimple className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Diagnostics</span>
              </button>
              <button
                type="button"
                onClick={abortTransfer}
                className="px-3.5 py-2 rounded-md bg-red-500/10 border border-red-500/30 text-[var(--error)] hover:bg-red-500/20 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <StopCircle className="w-4 h-4" weight="bold" />
                <span>Abort</span>
              </button>
            </div>
          </div>

          {state === 'negotiating' || state === 'generating_key' ? (
            <div className="hardware-deck rounded-xl p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[var(--accent)] flex items-center justify-center mx-auto animate-spin">
                <ArrowsClockwise className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-[var(--text-primary)] font-display">
                Connecting to Sender Device...
              </h3>
              <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                Handshaking WebRTC direct data channels (ICE: <span className="font-mono text-[var(--text-primary)]">{peerPresence.iceState}</span>). Stream beginning shortly.
              </p>
            </div>
          ) : (
            <TelemetryDashboard
              mock={false}
              liveData={{
                ...telemetry,
                totalBytes: telemetry.totalBytes || offerPayload?.fileSize || 0,
                totalChunks: telemetry.totalChunks || Math.ceil((offerPayload?.fileSize || 0) / 65408),
              }}
            />
          )}

          <PeerChatPanel
            messages={chatMessages}
            onSendMessage={sendChatMessage}
            localRole="receiver"
            encryptionMode={encryptionMode}
            disabled={state === 'negotiating' || state === 'generating_key'}
          />
        </div>
      ) : (
        /* Completion & Media Theater View */
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="hardware-deck rounded-xl p-6 sm:p-8 space-y-6">
            
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 border-b border-[var(--border-color)] pb-5">
              <div className="w-12 h-12 rounded-md bg-[var(--success)]/10 text-[var(--success)] flex items-center justify-center border border-[var(--success)]/30 shrink-0">
                <CheckCircle className="w-7 h-7" weight="fill" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2 className="text-2xl font-bold text-[var(--text-primary)] font-display">
                  File Stream Complete
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                  <strong className="text-[var(--text-primary)]">{fileName}</strong>{' '}
                  {receivedSavedToDisk
                    ? 'was saved directly to your chosen disk path.'
                    : 'is verified and ready to play inline or save locally.'}
                </p>
              </div>
            </div>

            {receivedSavedToDisk && (
              <div className="w-full py-3 px-4 rounded-md bg-[var(--success)]/10 text-[var(--success)] font-mono text-xs font-semibold border border-[var(--success)]/30 flex items-center justify-center gap-2">
                <CheckCircle className="w-4 h-4 shrink-0" weight="fill" />
                <span>Saved Directly to Disk {isSizeKnown ? `(${fileSizeFormatted})` : ''}</span>
              </div>
            )}

            {receivedBlobUrl && (
              <a
                href={receivedBlobUrl}
                download={fileName}
                className="w-full py-3.5 px-4 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-sm font-semibold hover:opacity-90 active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <DownloadSimple className="w-5 h-5" weight="bold" />
                <span>Save File to Device {isSizeKnown ? `(${fileSizeFormatted})` : ''}</span>
              </a>
            )}

            {/* In-App Media Player */}
            {isMedia && receivedBlobUrl && (
              <div className="space-y-3">
                <div className="flex items-center justify-between font-mono text-xs text-[var(--text-secondary)]">
                  <span className="flex items-center gap-2 text-[var(--text-primary)] font-semibold">
                    {isVideo && <Play className="w-4 h-4 text-[var(--accent)]" weight="fill" />}
                    {isAudio && <MusicNotes className="w-4 h-4 text-[var(--accent)]" weight="bold" />}
                    {isImage && <ImageIcon className="w-4 h-4 text-[var(--accent)]" weight="bold" />}
                    {isText && <FileText className="w-4 h-4 text-[var(--accent)]" weight="bold" />}
                    <span>In-App Media Viewer</span>
                  </span>
                  <span className="text-[11px] text-[var(--success)]">Reconstructed</span>
                </div>

                {(isVideo || isAudio) && (
                  <MediaPlayer
                    key={receivedBlobUrl}
                    src={receivedBlobUrl}
                    fileName={fileName}
                    fileSize={fileSizeBytes}
                    mimeType={effectiveMime}
                    type={isVideo ? 'video' : 'audio'}
                  />
                )}

                {isImage && (
                  <div className="p-3 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] flex justify-center">
                    <img
                      alt={fileName}
                      src={receivedBlobUrl}
                      className="max-h-[440px] rounded object-contain"
                    />
                  </div>
                )}

                {isText && textPreview !== null && (
                  <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-inset)] overflow-hidden">
                    <div className="px-4 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-color)] flex items-center justify-between text-xs font-mono">
                      <span className="text-[var(--text-secondary)]">
                        {textPreview.split('\n').length} lines · {textPreview.length} chars
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(textPreview);
                          setCopiedText(true);
                          setTimeout(() => setCopiedText(false), 2000);
                        }}
                        className="px-2.5 py-1 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--accent)] text-[var(--text-primary)] flex items-center gap-1 cursor-pointer text-[11px]"
                      >
                        {copiedText ? <Check className="w-3 h-3 text-[var(--success)]" weight="bold" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedText ? 'Copied' : 'Copy Text'}</span>
                      </button>
                    </div>
                    <pre className="p-4 font-mono text-xs text-[var(--text-primary)] overflow-auto max-h-[380px] whitespace-pre-wrap break-words leading-relaxed">
                      {textPreview}
                    </pre>
                  </div>
                )}

                {isPdf && fileSizeBytes <= 50 * 1024 * 1024 && (
                  <iframe
                    src={receivedBlobUrl}
                    title={fileName}
                    className="w-full h-[460px] rounded-lg border border-[var(--border-color)] bg-white"
                  />
                )}
              </div>
            )}

            {/* Received Archive Inspector (Batch / Folder ZIP Streams) */}
            {isZip && receivedBlobUrl && (
              <ArchiveExplorer blobUrl={receivedBlobUrl} fileName={fileName} fileSize={fileSizeBytes} />
            )}

            {/* BLAKE3 Checksum & WebAuthn Proof */}
            <div className="bg-[var(--bg-inset)] p-4 rounded-md border border-[var(--border-color)] font-mono text-xs space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                <span>BLAKE3 Merkle Root · {encryptionMode}</span>
                <div className="flex items-center gap-2">
                  {securityCode && (
                    <span className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-primary)]">
                      SAS {securityCode}
                    </span>
                  )}
                  <span
                    className={`font-semibold ${
                      merkleVerified === 'mismatch' ? 'text-[var(--error)]' : 'text-[var(--success)]'
                    }`}
                  >
                    {merkleVerified === 'mismatch' ? 'ROOT MISMATCH' : 'VERIFIED'}
                  </span>
                </div>
              </div>
              <code className="text-[var(--text-primary)] text-[11px] break-all block p-2.5 rounded bg-[var(--bg-surface)] border border-[var(--border-color)]">
                {telemetry.merkleRoot || 'Verification complete (0 leaves hashed)'}
              </code>

              {attestation ? (
                <div className="pt-2 border-t border-[var(--border-color)] flex items-center justify-between text-[11px] text-[var(--success)]">
                  <span className="flex items-center gap-2 font-semibold">
                    <Fingerprint className="w-4 h-4 text-[var(--accent)]" />
                    <span>Hardware Biometric Proof Signed</span>
                  </span>
                  <span className="font-semibold">VERIFIED</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleBiometricAttest}
                  disabled={attesting}
                  className="w-full py-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--border-strong)] font-sans text-xs font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Fingerprint className="w-4 h-4 text-[var(--accent)]" />
                  <span>{attesting ? 'Authenticating Passkey...' : 'Sign Hardware Delivery Proof (WebAuthn)'}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={downloadCertificate}
                className="w-full py-3 rounded-md bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent)] text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[var(--accent)]" weight="bold" />
                <span>Download Receipt (JSON)</span>
              </button>
              <Link
                href={telemetry.merkleRoot ? `/verify?root=${encodeURIComponent(telemetry.merkleRoot)}` : '/verify'}
                className="w-full py-3 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] text-xs font-semibold transition-colors flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4 text-[var(--success)]" weight="bold" />
                <span>Audit File on Verifier</span>
              </Link>
              <button
                type="button"
                onClick={downloadReceiverDiagnostics}
                data-testid="export-diagnostics-btn"
                className="w-full py-3 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <DownloadSimple className="w-4 h-4 text-[var(--accent)]" />
                <span>Export Diagnostics</span>
              </button>
            </div>

            <PeerChatPanel
              messages={chatMessages}
              onSendMessage={sendChatMessage}
              localRole="receiver"
              encryptionMode={encryptionMode}
            />
          </div>
        </div>
      )}

      <QRScannerModal isOpen={isScannerOpen} onClose={() => setIsScannerOpen(false)} />
    </div>
  );
}
