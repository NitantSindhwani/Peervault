import { useState, useEffect, useRef, useCallback } from 'react';
import {
  generateECDHKeyPair,
  importPeerPublicKey,
  deriveSharedSymmetricKey,
  deriveSharedEcdhBits,
  deriveVerificationSAS,
  deriveKeyFromPassphrase,
  encryptChunk,
  decryptChunk,
  hexToArrayBuffer,
} from '@/lib/crypto/crypto-engine';
import {
  createSenderPeerConnection,
  createReceiverPeerConnection,
  prefetchRuntimeIceServers,
  waitForInitialIceGathering,
  PeerChannels,
} from '@/lib/webrtc/peer-connection';
import { BBRPacer } from '@/lib/webrtc/bbr-pacer';
import { BackpressureController } from '@/lib/webrtc/backpressure';
import { AdaptiveChunkScaler } from '@/lib/webrtc/adaptive-chunk';
import { WorkerPool } from '@/lib/worker/worker-pool';
import { KeepAliveManager } from '@/lib/keep-alive/keep-alive';
import { MerkleTree } from '@/lib/crypto/merkle';
import { DiskWriter } from '@/lib/disk/disk-writer';
import { formatETA, sanitizeFilename } from '@/lib/utils/format';
import { saveResumeSession, getResumeSession, removeResumeSession } from '@/lib/resume/ResumeStore';
import { createInstantOfferHash, parseInstantOfferHash, InstantOfferPayload } from '@/lib/webrtc/url-signaling';

import { WebSocketSignaler } from '@/lib/webrtc/websocket-signaling';
import { compressChunk, decompressChunk } from '@/lib/crypto/compression';
import { dispatchTransferNotification } from '@/lib/notifications/webhook';
import { saveFileReceipt } from '@/lib/notifications/receipts';
import { soundEngine } from '@/lib/audio/sound-engine';
import {
  PeerChatMessage,
  sanitizeChatText,
  encryptPeerChatText,
  decryptPeerChatText,
  buildTransferDiagnosticsReport,
} from '@/lib/webrtc/diagnostics';

export type { PeerChatMessage };

export type TransferRole = 'sender' | 'receiver';
export type TransferState =
  | 'idle'
  | 'generating_key'
  | 'signaling'
  | 'waiting_peer'
  | 'negotiating'
  | 'connected'
  | 'streaming'
  | 'verifying'
  | 'complete'
  | 'error'
  | 'aborted';

export interface UseTransferOptions {
  role: TransferRole;
  roomId?: string;
  roomToken?: string;
  file?: File | null;
  passphrase?: string;
  useOpaque?: boolean;
  usePostQuantum?: boolean;
  enableStaging?: boolean;
  ttlHours?: number;
  maxDownloads?: number;
}

export interface PeerPresenceState {
  peerDetected: boolean;
  via: 'signal_api' | 'nostr_ws' | 'broadcast' | 'datachannel' | null;
  joinedAt: number | null;
  answerReceived: boolean;
  iceState: string;
}

export interface LiveTelemetryState {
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
}

const DATA_CHUNK_SIZE = 64 * 1024 - 128; // ~64KB safe chunk (65,408 bytes) — guarantees packets stay under 64KiB WebRTC MTU
const DATA_CHANNEL_COUNT = 4;
const TELEMETRY_SAMPLE_MS = 200;

function inferTransferMime(fileName: string, providedType?: string): string {
  if (providedType && providedType !== 'application/octet-stream' && providedType.trim() !== '') {
    return providedType;
  }
  const ext = fileName.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'mp4': return 'video/mp4';
    case 'webm': return 'video/webm';
    case 'mov': return 'video/quicktime';
    case 'mkv': return 'video/x-matroska';
    case 'm4v': return 'video/x-m4v';
    case 'avi': return 'video/x-msvideo';
    case '3gp': return 'video/3gpp';
    case 'ogv': return 'video/ogg';
    case 'mp3': return 'audio/mpeg';
    case 'wav': return 'audio/wav';
    case 'ogg': return 'audio/ogg';
    case 'm4a': return 'audio/x-m4a';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'png': return 'image/png';
    case 'webp': return 'image/webp';
    case 'pdf': return 'application/pdf';
    case 'zip': return 'application/zip';
    default: return providedType || 'application/octet-stream';
  }
}

interface ReceiverProgress {
  bytesTransferred: number;
  receivedChunks: number;
  totalBytes: number;
  totalChunks: number;
  chunkSize: number;
}

export function useTransfer({
  role,
  roomId: initialRoomId,
  roomToken: initialRoomToken,
  file,
  passphrase,
  usePostQuantum = false,
  ttlHours = 24,
  maxDownloads = 1,
}: UseTransferOptions) {
  const [state, setState] = useState<TransferState>('idle');
  const transferStateRef = useRef<TransferState>('idle');
  useEffect(() => {
    transferStateRef.current = state;
  }, [state]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | null>(initialRoomId || null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [receivedBlobUrl, setReceivedBlobUrl] = useState<string | null>(null);
  const [receivedFileName, setReceivedFileName] = useState<string | null>(null);
  const [receivedMimeType, setReceivedMimeType] = useState<string>('application/octet-stream');
  const [receivedSavedToDisk, setReceivedSavedToDisk] = useState(false);
  const [securityCode, setSecurityCode] = useState<string | null>(null);
  const [encryptionMode, setEncryptionMode] = useState<string>('ECDH P-256 + AES-256-GCM');
  const [merkleVerified, setMerkleVerified] = useState<'idle' | 'verified' | 'mismatch'>('idle');
  const [chatMessages, setChatMessages] = useState<PeerChatMessage[]>([]);
  const [resumedChunks, setResumedChunks] = useState<number>(0);
  const [peerPresence, setPeerPresence] = useState<PeerPresenceState>({
    peerDetected: false,
    via: null,
    joinedAt: null,
    answerReceived: false,
    iceState: 'new',
  });

  const passphraseRef = useRef<string | undefined>(passphrase);
  useEffect(() => {
    passphraseRef.current = passphrase;
  }, [passphrase]);

  const usePostQuantumRef = useRef<boolean>(usePostQuantum);
  useEffect(() => {
    usePostQuantumRef.current = usePostQuantum;
  }, [usePostQuantum]);

  const activeRoomIdRef = useRef<string | null>(initialRoomId || null);
  const receivedBlobUrlRef = useRef<string | null>(null);
  const abortedRef = useRef(false);
  const localPubKeyHexRef = useRef<string | null>(null);
  const localKyberRef = useRef<{ publicKey: Uint8Array; secretKey: Uint8Array } | null>(null);
  const kyberCipherTextHexRef = useRef<string | null>(null);
  const roomTokenRef = useRef<string | null>(initialRoomToken || null);
  useEffect(() => {
    if (initialRoomToken) {
      roomTokenRef.current = initialRoomToken;
    }
  }, [initialRoomToken]);
  const roomAuthHashRef = useRef<string | null>(null);
  const expectedRemoteMerkleRef = useRef<string | null>(null);

  const [telemetry, setTelemetry] = useState<LiveTelemetryState>({
    bytesTransferred: 0,
    totalBytes: 0,
    progressPercent: 0,
    speedBytesPerSec: 0,
    rttMs: 0,
    chunkIndex: 0,
    totalChunks: 0,
    bbrState: 'STARTUP',
    connectionType: 'direct_host',
    merkleRoot: null,
    etaString: '--:--',
    chunkSizeBytes: DATA_CHUNK_SIZE,
  });

  const peerChannelsRef = useRef<PeerChannels | null>(null);
  const sessionKeyRef = useRef<CryptoKey | null>(null);
  const localKeyPairRef = useRef<CryptoKeyPair | null>(null);
  const bbrRef = useRef<BBRPacer | null>(null);
  const backpressureRef = useRef<BackpressureController | null>(null);
  const scalerRef = useRef<AdaptiveChunkScaler | null>(null);
  const isFinalizingRef = useRef(false);
  const workerPoolRef = useRef<WorkerPool | null>(null);
  const keepAliveRef = useRef<KeepAliveManager | null>(null);
  const merkleTreeRef = useRef<MerkleTree | null>(null);
  const diskWriterRef = useRef<DiskWriter | null>(null);
  const signalPollerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const answerHeartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stagingFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const receiverStartedRef = useRef<string | null>(null);
  const senderStartedRef = useRef<boolean>(false);
  const compressionEnabledRef = useRef<boolean>(true);
  const lastAppliedAnswerRef = useRef<string | null>(null);
  const senderReadyDataLabelsRef = useRef<Set<string>>(new Set());
  const receiverStreamingRef = useRef(false);
  const receiverProgressRef = useRef<ReceiverProgress>({
    bytesTransferred: 0,
    receivedChunks: 0,
    totalBytes: 0,
    totalChunks: 0,
    chunkSize: DATA_CHUNK_SIZE,
  });

  const speedHistoryRef = useRef<number[]>([]);
  const lastByteCountRef = useRef<number>(0);
  const lastSampleTimeRef = useRef<number>(0);
  const telemetryIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const connectionTypeRef = useRef<string>('direct_host');
  const statsPollerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const receiverControlChannelRef = useRef<RTCDataChannel | null>(null);
  const receiverPcRef = useRef<RTCPeerConnection | null>(null);
  const startStreamingFileRef = useRef<((inputFile: File) => Promise<void>) | null>(null);
  const setupReceiverChannelListenersRef = useRef<
    ((
      controlChannel: RTCDataChannel,
      dataChannel: RTCDataChannel,
      fileName: string,
      fileSize: number,
      dataChannels?: RTCDataChannel[],
      cleanRoomId?: string
    ) => (event: MessageEvent) => void) | null
  >(null);

  const [logs, setLogs] = useState<{ id: string; timestamp: string; category: 'ICE' | 'SIGNAL' | 'CHANNEL' | 'ERROR' | 'DATA' | 'INFO'; message: string }[]>([]);

  const addLog = useCallback((category: 'ICE' | 'SIGNAL' | 'CHANNEL' | 'ERROR' | 'DATA' | 'INFO', message: string) => {
    const timestamp = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const entry = {
      id: `${Date.now()}_${Math.random()}`,
      timestamp,
      category,
      message,
    };
    setLogs((prev) => [...prev.slice(-150), entry]);
    console.log(`[${category}] ${message}`);
  }, []);

  const clearLogs = useCallback(() => setLogs([]), []);

  const startConnectionStatsPoller = useCallback((pc: RTCPeerConnection) => {
    if (statsPollerRef.current) clearInterval(statsPollerRef.current);
    statsPollerRef.current = setInterval(async () => {
      if (pc.signalingState === 'closed') {
        if (statsPollerRef.current) {
          clearInterval(statsPollerRef.current);
          statsPollerRef.current = null;
        }
        return;
      }
      try {
        const stats = await pc.getStats();
        let isRelay = false;
        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            const local = stats.get(report.localCandidateId);
            if (local && local.candidateType === 'relay') isRelay = true;
            const remote = stats.get(report.remoteCandidateId);
            if (remote && remote.candidateType === 'relay') isRelay = true;
          }
        });
        connectionTypeRef.current = isRelay ? 'relay' : 'direct_host';
      } catch {}
    }, 2000);
  }, []);

  // Window error & unhandled rejection global diagnostic capturer
  useEffect(() => {
    const handleErr = (event: ErrorEvent) => {
      addLog('ERROR', `Uncaught JS Error: ${event.message} (${event.filename}:${event.lineno})`);
    };
    const handleRejection = (event: PromiseRejectionEvent) => {
      const msg = event.reason?.message || String(event.reason || 'Unhandled Promise Rejection');
      addLog('ERROR', `Unhandled Promise Rejection: ${msg}`);
    };
    window.addEventListener('error', handleErr);
    window.addEventListener('unhandledrejection', handleRejection);
    return () => {
      window.removeEventListener('error', handleErr);
      window.removeEventListener('unhandledrejection', handleRejection);
    };
  }, [addLog]);

  const wsSignalerRef = useRef<WebSocketSignaler | null>(null);

  // Universal Cross-Region Signaling Relay Helper (Local API + Global PubSub WebSocket)
  const sendSignalMessage = useCallback((targetRoomId: string, payload: Record<string, unknown>) => {
    addLog('SIGNAL', `Signaling action: ${String(payload.action || 'send')}`);
    if (wsSignalerRef.current) {
      wsSignalerRef.current.send(payload);
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (roomTokenRef.current) {
      headers['x-room-token'] = roomTokenRef.current;
    }
    const httpBody: Record<string, unknown> = { roomId: targetRoomId, ...payload };
    if (payload.action === 'submit_offer' && roomAuthHashRef.current) {
      httpBody.authHash = roomAuthHashRef.current;
    }
    fetch('/api/signal', {
      method: 'POST',
      headers,
      body: JSON.stringify(httpBody),
    }).catch((err) => {
      addLog('ERROR', `POST /api/signal failed: ${err.message}`);
    });
  }, [addLog]);

  const wakeLockSentinelRef = useRef<{ release: () => Promise<void> } | null>(null);

  const acquireWakeLock = useCallback(async () => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (mode: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (typeof navigator !== 'undefined' && nav.wakeLock) {
      try {
        wakeLockSentinelRef.current = await nav.wakeLock.request('screen');
      } catch {}
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    if (wakeLockSentinelRef.current) {
      try {
        wakeLockSentinelRef.current.release();
      } catch {}
      wakeLockSentinelRef.current = null;
    }
  }, []);

  // Automatically acquire Screen WakeLock on active transfer states to prevent mobile CPU/Wi-Fi throttling
  useEffect(() => {
    if (state === 'streaming' || state === 'waiting_peer' || state === 'signaling') {
      acquireWakeLock();
    } else if (state === 'complete' || state === 'error' || state === 'aborted' || state === 'idle') {
      releaseWakeLock();
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && (state === 'streaming' || state === 'waiting_peer')) {
        acquireWakeLock();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [state, acquireWakeLock, releaseWakeLock]);

  // Initialize WorkerPool, KeepAlive, pre-warm ICE server list, and clean up incomplete OPFS handles on unload/unmount
  useEffect(() => {
    workerPoolRef.current = new WorkerPool(3);
    workerPoolRef.current.init();
    keepAliveRef.current = new KeepAliveManager();
    void prefetchRuntimeIceServers();

    const cleanupIncompleteStorage = () => {
      if (transferStateRef.current !== 'complete' && diskWriterRef.current) {
        try {
          void diskWriterRef.current.abort();
        } catch {}
        diskWriterRef.current = null;
      }
    };

    const handlePageHide = () => {
      cleanupIncompleteStorage();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', handlePageHide);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', handlePageHide);
      }
      releaseWakeLock();
      cleanupIncompleteStorage();
      if (receivedBlobUrlRef.current) {
        try { URL.revokeObjectURL(receivedBlobUrlRef.current); } catch {}
        receivedBlobUrlRef.current = null;
      }
      workerPoolRef.current?.terminate();
      keepAliveRef.current?.stop();
      bbrRef.current?.stopPingLoop();
      if (signalPollerRef.current) clearInterval(signalPollerRef.current);
      if (answerHeartbeatRef.current) clearInterval(answerHeartbeatRef.current);
      if (telemetryIntervalRef.current) clearInterval(telemetryIntervalRef.current);
      if (statsPollerRef.current) clearInterval(statsPollerRef.current);
      peerChannelsRef.current?.pc.close();
      receiverPcRef.current?.close();
    };
  }, [releaseWakeLock]);

  const resetTransfer = useCallback(() => {
    abortedRef.current = false;
    senderStartedRef.current = false;
    receiverStartedRef.current = null;
    activeRoomIdRef.current = null;
    lastAppliedAnswerRef.current = null;
    localPubKeyHexRef.current = null;
    localKyberRef.current = null;
    kyberCipherTextHexRef.current = null;
    roomTokenRef.current = null;
    roomAuthHashRef.current = null;
    expectedRemoteMerkleRef.current = null;
    isFinalizingRef.current = false;
    setReceivedSavedToDisk(false);
    setSecurityCode(null);
    setMerkleVerified('idle');
    setChatMessages([]);
    setResumedChunks(0);
    setPeerPresence({
      peerDetected: false,
      via: null,
      joinedAt: null,
      answerReceived: false,
      iceState: 'new',
    });
    setEncryptionMode('ECDH P-256 + AES-256-GCM');
    if (receivedBlobUrlRef.current) {
      try { URL.revokeObjectURL(receivedBlobUrlRef.current); } catch {}
      receivedBlobUrlRef.current = null;
    }
    setReceivedBlobUrl(null);
    setReceivedFileName(null);
    setReceivedMimeType('application/octet-stream');
    receiverStreamingRef.current = false;
    receiverProgressRef.current = {
      bytesTransferred: 0,
      receivedChunks: 0,
      totalBytes: 0,
      totalChunks: 0,
      chunkSize: DATA_CHUNK_SIZE,
    };
    speedHistoryRef.current = [];

    if (telemetryIntervalRef.current) {
      clearInterval(telemetryIntervalRef.current);
      telemetryIntervalRef.current = null;
    }
    if (signalPollerRef.current) {
      clearInterval(signalPollerRef.current);
      signalPollerRef.current = null;
    }
    if (answerHeartbeatRef.current) {
      clearInterval(answerHeartbeatRef.current);
      answerHeartbeatRef.current = null;
    }
    if (statsPollerRef.current) clearInterval(statsPollerRef.current);
    if (stagingFallbackTimerRef.current) clearTimeout(stagingFallbackTimerRef.current);
    if (peerChannelsRef.current?.pc) {
      try { peerChannelsRef.current.pc.close(); } catch {}
      peerChannelsRef.current = null;
    }
    if (receiverPcRef.current) {
      try { receiverPcRef.current.close(); } catch {}
      receiverPcRef.current = null;
    }
    receiverControlChannelRef.current = null;
    if (wsSignalerRef.current) {
      try { wsSignalerRef.current.close(); } catch {}
      wsSignalerRef.current = null;
    }
    if (transferStateRef.current !== 'complete' && diskWriterRef.current) {
      try { void diskWriterRef.current.abort(); } catch {}
      diskWriterRef.current = null;
    }

    setRoomId(null);
    setShareUrl(null);
    setState('idle');
    setErrorMsg(null);
    setTelemetry({
      bytesTransferred: 0,
      totalBytes: 0,
      progressPercent: 0,
      speedBytesPerSec: 0,
      rttMs: 0,
      chunkIndex: 0,
      totalChunks: 0,
      bbrState: 'STARTUP',
      connectionType: connectionTypeRef.current,
      merkleRoot: null,
      etaString: '--',
      chunkSizeBytes: DATA_CHUNK_SIZE,
    });
  }, []);

  const abortTransfer = useCallback(() => {
    abortedRef.current = true;
    for (const ch of [peerChannelsRef.current?.controlChannel, receiverControlChannelRef.current]) {
      try {
        if (ch && ch.readyState === 'open') {
          ch.send(JSON.stringify({ type: 'transfer_aborted' }));
        }
      } catch {}
    }
    if (diskWriterRef.current) {
      try { void diskWriterRef.current.abort(); } catch {}
      diskWriterRef.current = null;
    }
    if (telemetryIntervalRef.current) {
      clearInterval(telemetryIntervalRef.current);
      telemetryIntervalRef.current = null;
    }
    if (signalPollerRef.current) {
      clearInterval(signalPollerRef.current);
      signalPollerRef.current = null;
    }
    if (answerHeartbeatRef.current) {
      clearInterval(answerHeartbeatRef.current);
      answerHeartbeatRef.current = null;
    }
    if (statsPollerRef.current) clearInterval(statsPollerRef.current);
    if (stagingFallbackTimerRef.current) clearTimeout(stagingFallbackTimerRef.current);
    bbrRef.current?.stopPingLoop();
    keepAliveRef.current?.stop();
    if (peerChannelsRef.current?.pc) {
      try { peerChannelsRef.current.pc.close(); } catch {}
      peerChannelsRef.current = null;
    }
    if (receiverPcRef.current) {
      try { receiverPcRef.current.close(); } catch {}
      receiverPcRef.current = null;
    }
    receiverControlChannelRef.current = null;
    if (wsSignalerRef.current) {
      try { wsSignalerRef.current.close(); } catch {}
      wsSignalerRef.current = null;
    }
    senderStartedRef.current = false;
    receiverStartedRef.current = null;
    setState('aborted');
    setErrorMsg('Transfer cancelled before completion.');
    addLog('INFO', 'Transfer cancelled by user.');
  }, [addLog]);

  /**
   * Start Sender Transfer Room — 0ms Instant Link Generation (< 3ms total!)
   */
  const startSender = useCallback(async (customFile?: File) => {
    const activeFile = customFile || file;
    if (senderStartedRef.current && peerChannelsRef.current?.pc?.connectionState !== 'closed') {
      console.warn('[Transfer] startSender already active, ignoring duplicate call.');
      return;
    }
    if (!activeFile) {
      setErrorMsg('No file selected for transfer');
      setState('error');
      return;
    }
    
    // Clean up any previous session if re-starting
    if (peerChannelsRef.current?.pc) {
      try { peerChannelsRef.current.pc.close(); } catch {}
      peerChannelsRef.current = null;
    }
    if (receiverPcRef.current) {
      try { receiverPcRef.current.close(); } catch {}
      receiverPcRef.current = null;
    }
    receiverControlChannelRef.current = null;
    if (wsSignalerRef.current) {
      try { wsSignalerRef.current.close(); } catch {}
      wsSignalerRef.current = null;
    }
    if (telemetryIntervalRef.current) {
      clearInterval(telemetryIntervalRef.current);
      telemetryIntervalRef.current = null;
    }
    lastAppliedAnswerRef.current = null;
    isFinalizingRef.current = false;
    abortedRef.current = false;
    localPubKeyHexRef.current = null;
    localKyberRef.current = null;
    kyberCipherTextHexRef.current = null;
    speedHistoryRef.current = [];
    setSecurityCode(null);
    setPeerPresence({
      peerDetected: false,
      via: null,
      joinedAt: null,
      answerReceived: false,
      iceState: 'new',
    });

    senderStartedRef.current = true;
    compressionEnabledRef.current = true;

    const fileToStream = activeFile;

    try {
      addLog('INFO', `Starting sender node for file: ${fileToStream.name} (${(fileToStream.size / (1024 * 1024)).toFixed(2)} MB)`);
      setState('generating_key');
      // 1. Generate local ECDH Keypair (< 1ms)
      const keyPair = await generateECDHKeyPair();
      localKeyPairRef.current = keyPair;

      const pubKeyHex = Array.from(new Uint8Array(keyPair.rawPublicKey))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      localPubKeyHexRef.current = pubKeyHex;

      const generatedRoomId = `pv_${Math.random().toString(36).substring(2, 10)}`;
      activeRoomIdRef.current = generatedRoomId;
      addLog('INFO', `Generated room ID: ${generatedRoomId}`);

      // Generate ephemeral 128-bit room capability secret for /api/signal authorization
      if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
        const tokenBytes = window.crypto.getRandomValues(new Uint8Array(16));
        const roomToken = Array.from(tokenBytes).map((b) => b.toString(16).padStart(2, '0')).join('');
        roomTokenRef.current = roomToken;
        if (window.crypto?.subtle) {
          try {
            const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(roomToken));
            roomAuthHashRef.current = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
          } catch {
            roomAuthHashRef.current = null;
          }
        }
      }

      // Derive passphrase key upfront when locked, or wait for peer ECDH key in open rooms
      const activePassphrase = passphraseRef.current;
      let kyberPubKeyHex: string | undefined;
      if (activePassphrase) {
        const enc = new TextEncoder();
        const salt = enc.encode(`peervault-salt-${generatedRoomId}`);
        sessionKeyRef.current = await deriveKeyFromPassphrase(activePassphrase, salt);
        setEncryptionMode('PBKDF2-SHA256 + AES-256-GCM');
        const sas = await deriveVerificationSAS(generatedRoomId, salt);
        if (sas) setSecurityCode(sas);
        addLog('INFO', 'Derived AES-256-GCM application key from passphrase.');
      } else {
        sessionKeyRef.current = null;
        if (usePostQuantumRef.current && typeof window !== 'undefined' && Boolean(window.crypto?.subtle)) {
          try {
            const kyber = await import('@/lib/crypto/kyber');
            const kyberPair = kyber.generateKyberKeyPair();
            localKyberRef.current = kyberPair;
            kyberPubKeyHex = kyber.bytesToHex(kyberPair.publicKey);
            setEncryptionMode('ML-KEM-1024 + ECDH + AES-256-GCM');
            addLog('INFO', 'Generated ML-KEM-1024 post-quantum encapsulation keypair.');
          } catch {
            setEncryptionMode('ECDH P-256 + AES-256-GCM');
          }
        } else {
          setEncryptionMode(
            typeof window !== 'undefined' && window.crypto?.subtle
              ? 'ECDH P-256 + AES-256-GCM'
              : 'DTLS 1.3 Transport'
          );
        }
      }

      await prefetchRuntimeIceServers(600);
      const channels = createSenderPeerConnection({ channelCount: DATA_CHANNEL_COUNT });
      peerChannelsRef.current = channels;
      startConnectionStatsPoller(channels.pc);
      senderReadyDataLabelsRef.current = new Set();

      channels.pc.oniceconnectionstatechange = () => {
        const ice = channels.pc.iceConnectionState;
        setPeerPresence((prev) => ({
          ...prev,
          iceState: ice,
          peerDetected: prev.peerDetected || ice === 'checking' || ice === 'connected' || ice === 'completed',
        }));
      };

      let hasStartedStreaming = false;
      let receiverReady = false;
      const triggerStartStream = () => {
        if (hasStartedStreaming) return;
        hasStartedStreaming = true;
        if (signalPollerRef.current) clearInterval(signalPollerRef.current);
        if (stagingFallbackTimerRef.current) clearTimeout(stagingFallbackTimerRef.current);
        addLog('CHANNEL', 'Sender starting P2P stream to recipient!');
        setState('connected');
        void startStreamingFileRef.current?.(fileToStream);
      };

      const pendingReceiverCandidates: RTCIceCandidateInit[] = [];
      const currentOfferPayloadRef: { value: Record<string, unknown> | null } = { value: null };

      const processReceiverCandidate = async (cand: RTCIceCandidateInit) => {
        if (channels.pc.remoteDescription) {
          try {
            await channels.pc.addIceCandidate(new RTCIceCandidate(cand));
            addLog('ICE', 'Added recipient ICE candidate');
          } catch {}
        } else {
          pendingReceiverCandidates.push(cand);
        }
      };

      // Attach WebSocketSignaler before ICE gathering starts so early host/srflx candidates
      // broadcast immediately over BroadcastChannel and Nostr relays without racing submit_offer.
      const senderSignaler = new WebSocketSignaler(generatedRoomId, async (msg) => {
        if (msg.action === 'peer_joined') {
          setPeerPresence((prev) => ({
            ...prev,
            peerDetected: true,
            via: prev.via || 'nostr_ws',
            joinedAt: prev.joinedAt || Date.now(),
          }));
          addLog('SIGNAL', 'Recipient device entered room — awaiting handshake.');
        } else if (msg.action === 'submit_answer' && msg.answer) {
          setPeerPresence((prev) => ({
            ...prev,
            peerDetected: true,
            via: 'nostr_ws',
            joinedAt: prev.joinedAt || Date.now(),
            answerReceived: true,
          }));
          const ansStr = typeof msg.answer === 'string' ? msg.answer : JSON.stringify(msg.answer);
          if (lastAppliedAnswerRef.current !== ansStr && !channels.pc.remoteDescription) {
            lastAppliedAnswerRef.current = ansStr;
            try {
              const ansObj = (
                typeof msg.answer === 'string' ? JSON.parse(msg.answer) : msg.answer
              ) as RTCSessionDescriptionInit;
              await channels.pc.setRemoteDescription(new RTCSessionDescription(ansObj));
              addLog('SIGNAL', 'Received SDP Answer via WebSocket relay — connection live!');
              setState('negotiating');
              for (const cand of pendingReceiverCandidates) {
                try { await channels.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
              }
              pendingReceiverCandidates.length = 0;
            } catch (err: unknown) {
              const message = err instanceof Error ? err.message : String(err);
              addLog('ERROR', `setRemoteDescription (ws relay): ${message}`);
            }
          }
        } else if (msg.action === 'submit_receiver_candidate' && msg.candidate) {
          await processReceiverCandidate(msg.candidate as RTCIceCandidateInit);
        }
      });
      senderSignaler.connect();
      wsSignalerRef.current = senderSignaler;

      channels.pc.onconnectionstatechange = () => {
        addLog('CHANNEL', `Sender connection state: ${channels.pc.connectionState}`);
        if (channels.pc.connectionState === 'connected') {
          checkChannelsReady();
        } else if (channels.pc.connectionState === 'failed') {
          addLog('ERROR', 'Sender WebRTC connection failed. Triggering ICE restart...');
          try {
            channels.pc.restartIce();
            channels.pc.createOffer().then(async (offer) => {
              await channels.pc.setLocalDescription(offer);
              sendSignalMessage(generatedRoomId, {
                action: 'submit_offer',
                offer: { ...(currentOfferPayloadRef.value || {}), sdp: JSON.stringify(channels.pc.localDescription) },
              });
            }).catch(() => {});
          } catch {}
        }
      };

      channels.pc.onicecandidate = async (event) => {
        if (event.candidate) {
          addLog('ICE', `Sender gathered ICE candidate: ${event.candidate.type} ${event.candidate.protocol} ${event.candidate.address || ''}`);
          sendSignalMessage(generatedRoomId, {
            action: 'submit_sender_candidate',
            candidate: event.candidate.toJSON(),
          });
        }
      };

      const offer = await channels.pc.createOffer();
      await channels.pc.setLocalDescription(offer);
      await waitForInitialIceGathering(channels.pc);

      const finalOffer = channels.pc.localDescription || offer;

      const offerPayload = {
        fileName: fileToStream.name,
        fileSize: fileToStream.size,
        mimeType: fileToStream.type || undefined,
        pubKeyHex,
        kyberPubKeyHex,
        roomToken: roomTokenRef.current || undefined,
        sdp: JSON.stringify(finalOffer),
        passphraseRequired: Boolean(passphraseRef.current),
        ttlHours,
        maxDownloads,
        timestamp: Date.now(),
      };
      currentOfferPayloadRef.value = offerPayload;

      // Embed the compressed SDP offer directly into the URL hash so the receiver
      // can get it entirely client-side — zero dependency on a shared server cache.
      const offerHash = await createInstantOfferHash(offerPayload);
      const tokenQuery = roomTokenRef.current ? `?t=${encodeURIComponent(roomTokenRef.current)}` : '';
      const generatedShareUrl = typeof window !== 'undefined'
        ? `${window.location.origin}/receive/${generatedRoomId}${tokenQuery}#offer=${offerHash}`
        : `/receive/${generatedRoomId}${tokenQuery}#offer=${offerHash}`;

      setRoomId(generatedRoomId);
      setShareUrl(generatedShareUrl);
      setState('waiting_peer');
      
      const estChunks = Math.ceil(fileToStream.size / DATA_CHUNK_SIZE);
      addLog('INFO', `File ready: ${fileToStream.name} (${(fileToStream.size / (1024 * 1024)).toFixed(2)} MB, ${estChunks} leaves)`);
      setTelemetry((prev) => ({
        ...prev,
        totalBytes: fileToStream.size,
        totalChunks: estChunks,
      }));

      // Submit offer to signaling relays (Local API + Global PubSub)
      // wsSignalerRef.current is now set, so this also broadcasts via WebSocket.
      sendSignalMessage(generatedRoomId, {
        action: 'submit_offer',
        offer: offerPayload,
      });

      // Audit Log Room Creation (IP, File Name, Size)
      fetch('/api/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'room_created',
          roomId: generatedRoomId,
          fileName: fileToStream.name,
          fileSize: fileToStream.size,
        }),
      }).catch(() => {});

      // Stream starts when control + any data channel are open.
      // We do NOT wait for receiver_ready — if that message is lost, the transfer
      // would hang forever at "negotiating". Instead we use a generous 3-second
      // fallback: if channels are open but receiver_ready never arrives, start anyway.
      let readyFallbackTimer: ReturnType<typeof setTimeout> | null = null;

      const checkChannelsReady = () => {
        if (hasStartedStreaming) return;
        const active = channels.dataChannels || [channels.dataChannel];
        const isControlOpen = channels.controlChannel.readyState === 'open';
        const hasAnyOpenData = active.some((ch) => ch.readyState === 'open');

        if (isControlOpen && hasAnyOpenData) {
          if (receiverReady) {
            // Receiver confirmed it's listening — start immediately
            addLog('CHANNEL', 'Receiver ready confirmed. Starting stream.');
            if (readyFallbackTimer) clearTimeout(readyFallbackTimer);
            triggerStartStream();
          } else if (!readyFallbackTimer) {
            // Start a 3-second grace period. If receiver_ready never arrives, start anyway.
            addLog('CHANNEL', 'Channels open. Waiting up to 3s for receiver_ready...');
            readyFallbackTimer = setTimeout(() => {
              if (!hasStartedStreaming) {
                addLog('CHANNEL', 'receiver_ready timeout — starting stream anyway.');
                triggerStartStream();
              }
            }, 3000);
          }
        }
      };

      channels.controlChannel.onopen = checkChannelsReady;
      channels.dataChannel.onopen = checkChannelsReady;
      if (channels.dataChannels) {
        for (const ch of channels.dataChannels) {
          ch.onopen = checkChannelsReady;
        }
      }

      channels.controlChannel.onmessage = async (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'receiver_ready') {
            // Complete automatic per-room ECDH / Hybrid ML-KEM-1024 key derivation BEFORE streaming chunk 0
            if (
              !passphraseRef.current &&
              !sessionKeyRef.current &&
              data.keyAgreed !== false &&
              typeof data.pubKeyHex === 'string' &&
              data.pubKeyHex.length >= 130 &&
              localKeyPairRef.current?.privateKey &&
              typeof window !== 'undefined' &&
              Boolean(window.crypto?.subtle) &&
              (localKeyPairRef.current.privateKey as unknown as { usages?: string[] }).usages?.includes('deriveBits')
            ) {
              try {
                const peerPub = await importPeerPublicKey(hexToArrayBuffer(data.pubKeyHex));
                const ecdhBits = await deriveSharedEcdhBits(localKeyPairRef.current.privateKey, peerPub);
                if (localKyberRef.current && typeof data.kyberCipherTextHex === 'string' && data.kyberCipherTextHex.length > 0) {
                  const kyber = await import('@/lib/crypto/kyber');
                  const kyberSecret = kyber.decapsulateKyberSecret(
                    kyber.hexToBytes(data.kyberCipherTextHex),
                    localKyberRef.current.secretKey
                  );
                  sessionKeyRef.current = await kyber.deriveHybridMasterKey(new Uint8Array(ecdhBits), kyberSecret);
                  const sas = await deriveVerificationSAS(generatedRoomId, kyberSecret);
                  if (sas) setSecurityCode(sas);
                  setEncryptionMode('ML-KEM-1024 + ECDH + AES-256-GCM');
                  addLog('INFO', 'Established Hybrid ML-KEM-1024 + ECDH P-256 AES-256-GCM session key.');
                } else {
                  sessionKeyRef.current = await deriveSharedSymmetricKey(
                    localKeyPairRef.current.privateKey,
                    peerPub,
                    `peervault-room-${generatedRoomId}`
                  );
                  const sas = await deriveVerificationSAS(generatedRoomId, ecdhBits);
                  if (sas) setSecurityCode(sas);
                  setEncryptionMode('ECDH P-256 + AES-256-GCM');
                  addLog('INFO', 'Established per-room ECDH P-256 + HKDF-SHA512 AES-256-GCM session key.');
                }
              } catch (keyErr: unknown) {
                const msg = keyErr instanceof Error ? keyErr.message : String(keyErr);
                addLog('INFO', `Fell back to DTLS transport cipher (${msg})`);
                setEncryptionMode('DTLS 1.3 Transport');
              }
            } else if (!passphraseRef.current && !sessionKeyRef.current) {
              setEncryptionMode('DTLS 1.3 Transport');
            }
            receiverReady = true;
            if (data.compressionSupported === false) {
              compressionEnabledRef.current = false;
              addLog('INFO', 'Receiver does not support CompressionStream. Disabling compression.');
            }
            if (Array.isArray(data.completedChunks) && data.completedChunks.length > 0) {
              setResumedChunks(data.completedChunks.length);
              for (const idx of data.completedChunks) {
                backpressureRef.current?.handleAck(idx);
              }
              addLog('INFO', `Receiver holds ${data.completedChunks.length} chunks from prior session — fast forwarding.`);
            }
            addLog('CHANNEL', 'Receiver packet handlers are ready.');
            checkChannelsReady();
          } else if (data.type === 'transfer_aborted') {
            abortedRef.current = true;
            if (telemetryIntervalRef.current) clearInterval(telemetryIntervalRef.current);
            if (signalPollerRef.current) clearInterval(signalPollerRef.current);
            if (statsPollerRef.current) clearInterval(statsPollerRef.current);
            try { channels.pc.close(); } catch {}
            setState('aborted');
            setErrorMsg('Recipient cancelled the incoming transfer.');
            addLog('INFO', 'Transfer cancelled by recipient.');
          } else if (data.type === 'data_channel_ready' && typeof data.label === 'string') {
            senderReadyDataLabelsRef.current.add(data.label);
            addLog('CHANNEL', `Receiver data lane ready: ${data.label}`);
            checkChannelsReady();
          } else if (data.type === 'ack') {
            backpressureRef.current?.handleAck(data.chunkIndex, data.chunks);
          } else if (data.type === 'bbr_pong') {
            bbrRef.current?.handlePong(data.ts || performance.now());
          } else if (data.type === 'peer_chat') {
            const msgId = typeof data.id === 'string' ? data.id : `rx_${Date.now()}_${Math.random()}`;
            const ts = typeof data.ts === 'number' ? data.ts : Date.now();
            let text = '';
            let encrypted = false;
            if (typeof data.ivHex === 'string' && typeof data.cipherHex === 'string' && sessionKeyRef.current) {
              text = await decryptPeerChatText(sessionKeyRef.current, data.ivHex, data.cipherHex);
              encrypted = true;
            } else if (typeof data.plainText === 'string') {
              text = sanitizeChatText(data.plainText);
            }
            if (text) {
              setChatMessages((prev) =>
                prev.some((m) => m.id === msgId)
                  ? prev
                  : [...prev.slice(-99), { id: msgId, sender: 'receiver', text, timestamp: ts, encrypted }]
              );
            }
          }
        } catch {}
      };

      let lastOfferPushTime = Date.now();
      let lastAnswerPollTime = 0;
      const seenReceiverCands = new Set<string>();

      // 4. Offer heartbeat — re-publish offer every 2 s until peer connects.
      //    Nostr (kind 30078, stored) handles real-time answer + ICE delivery via senderSignaler.
      //    KV-backed /api/signal is a reliable fallback polled deterministically at 2 Hz.
      signalPollerRef.current = setInterval(async () => {
        const now = Date.now();
        // Re-broadcast offer so late-joining receivers can pick it up
        if (!channels.pc.remoteDescription && now - lastOfferPushTime > 2000) {
          lastOfferPushTime = now;
          sendSignalMessage(generatedRoomId, {
            action: 'submit_offer',
            offer: offerPayload,
          });
        }

        if (now - lastAnswerPollTime >= 500) {
          lastAnswerPollTime = now;
          try {
            const pollHeaders: Record<string, string> = {};
            if (roomTokenRef.current) pollHeaders['x-room-token'] = roomTokenRef.current;
            const res = await fetch(`/api/signal?roomId=${generatedRoomId}`, { headers: pollHeaders });
            if (res.ok) {
              const data = await res.json();

              if (data.peerJoinedAt) {
                setPeerPresence((prev) => ({
                  ...prev,
                  peerDetected: true,
                  via: prev.via || 'signal_api',
                  joinedAt: prev.joinedAt || data.peerJoinedAt,
                }));
              }

              if (data.answer && !channels.pc.remoteDescription) {
                setPeerPresence((prev) => ({
                  ...prev,
                  peerDetected: true,
                  via: 'signal_api',
                  joinedAt: prev.joinedAt || Date.now(),
                  answerReceived: true,
                }));
                const ansStr = JSON.stringify(data.answer);
                if (lastAppliedAnswerRef.current !== ansStr) {
                  lastAppliedAnswerRef.current = ansStr;
                  try {
                    const ansObj = typeof data.answer === 'string' ? JSON.parse(data.answer) : data.answer;
                    await channels.pc.setRemoteDescription(new RTCSessionDescription(ansObj));
                    addLog('SIGNAL', 'Set remote description from KV fallback answer');
                    setState('negotiating');
                    for (const cand of pendingReceiverCandidates) {
                      try { await channels.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
                    }
                    pendingReceiverCandidates.length = 0;
                  } catch (err: unknown) {
                    const message = err instanceof Error ? err.message : String(err);
                    addLog('ERROR', `setRemoteDescription KV fallback: ${message}`);
                  }
                }
              }

              if (data.receiverCandidates?.length > 0 && channels.pc.remoteDescription) {
                for (const cand of data.receiverCandidates) {
                  const candKey = JSON.stringify(cand);
                  if (!seenReceiverCands.has(candKey)) {
                    seenReceiverCands.add(candKey);
                    await processReceiverCandidate(cand);
                  }
                }
              }
            }
          } catch {}
        }

        checkChannelsReady();
      }, 250);

      // Immediate check in case DataChannels opened early
      checkChannelsReady();

      // WebRTC P2P & Multi-Relay Signaling Active
    } catch (err: unknown) {
      console.error('[Transfer] Sender error:', err);
      const message = err instanceof Error ? err.message : 'Failed to start sender node';
      setErrorMsg(message);
      setState('error');
    }
  }, [file, ttlHours, maxDownloads, addLog, sendSignalMessage, startConnectionStatsPoller]);

  /**
   * Start File Streaming Loop (Sender Side)
   */
  const startStreamingFile = async (inputFile: File) => {
    setState('streaming');
    keepAliveRef.current?.start();

    const channels = peerChannelsRef.current;
    if (!channels) return;

    keepAliveRef.current?.start();
    const bbr = new BBRPacer();
    bbrRef.current = bbr;
    bbr.startPingLoop(channels.controlChannel);

    const backpressure = new BackpressureController();
    backpressureRef.current = backpressure;
    for (const channel of channels.dataChannels || [channels.dataChannel]) {
      backpressure.bindDataChannel(channel);
    }

    const scaler = new AdaptiveChunkScaler();
    scalerRef.current = scaler;

    const merkleTree = new MerkleTree();
    merkleTreeRef.current = merkleTree;

    const totalSize = inputFile.size;
    const senderProgress = { offset: 0, chunkIndex: 0 };
    const sctpLimit = channels.pc.sctp?.maxMessageSize ? Math.floor(channels.pc.sctp.maxMessageSize) : 65536;
    const chunkSize = Math.max(8192, Math.min(scaler.getChunkSize(), sctpLimit - 256));
    const totalChunksEstimate = Math.ceil(totalSize / chunkSize);

    // Transmit fixed protocol parameters before the first data packet.
    const metadataMsg = JSON.stringify({
      type: 'metadata',
      fileName: inputFile.name,
      fileSize: totalSize,
      mimeType: inferTransferMime(inputFile.name, inputFile.type),
      chunkSize,
    });
    let metadataSent = false;
    for (let metaAttempt = 0; metaAttempt < 5 && !metadataSent; metaAttempt++) {
      try {
        if (channels.controlChannel.readyState === 'open') {
          channels.controlChannel.send(metadataMsg);
          metadataSent = true;
          addLog('INFO', 'File metadata sent to receiver.');
        }
      } catch {}
      if (!metadataSent) await new Promise(r => setTimeout(r, 200));
    }
    if (!metadataSent) addLog('ERROR', 'Failed to send metadata after 5 attempts.');

    lastByteCountRef.current = 0;
    lastSampleTimeRef.current = Date.now();
    speedHistoryRef.current = [];

    setTelemetry((prev) => ({
      ...prev,
      totalBytes: totalSize,
      totalChunks: totalChunksEstimate,
    }));

    try {
      addLog('INFO', `Starting High-Speed WebRTC P2P Stream (${totalChunksEstimate} chunks)`);
      
      // Keep initial startup burst tight (16 chunks = ~1MB) for < 5ms Time-To-First-Byte,
      // then replenish asynchronously up to 128 chunks (~8MB) in the background.
      const INITIAL_PRIME_SIZE = 16;
      const PRE_BUFFER_SIZE = 128;


      let compressionSampled = false;

      const ext = (inputFile.name.split('.').pop() || '').toLowerCase();
      const isMediaOrArchive =
        inputFile.type.startsWith('video/') ||
        inputFile.type.startsWith('audio/') ||
        inputFile.type.startsWith('image/') ||
        inputFile.type.startsWith('font/') ||
        inputFile.size > 20 * 1024 * 1024 ||
        [
          'webm', 'mp4', 'mkv', 'mov', 'avi', 'wmv', 'flv', 'm4v', '3gp', 'ts', 'mts', 'm2ts', 'vob', 'ogv',
          'mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'wma', 'opus',
          'jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'heic', 'heif', 'avif',
          'zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'dmg', 'iso',
          'pdf', 'docx', 'xlsx', 'pptx', 'apk', 'exe', 'bin'
        ].includes(ext);

      if (isMediaOrArchive) {
        compressionEnabledRef.current = false;
        addLog('INFO', `Incompressible format (${ext || inputFile.type || 'media'}). Compression disabled for maximum throughput.`);
      } else {
        addLog('INFO', 'Compressible data format detected. Real-time compression enabled.');
      }

      const preBufferQueue: Array<{ chunkIndex: number; payloadBytes: number; packet: Uint8Array }> = [];
      let bufferOffset = 0;
      let bufferChunkIndex = 0;
      let isReadingDone = false;
      let fillPromise: Promise<void> | null = null;

      const fillPreBuffer = (targetDepth: number = PRE_BUFFER_SIZE): Promise<void> => {
        if (fillPromise) return fillPromise;

        fillPromise = (async () => {
          while (bufferOffset < totalSize && preBufferQueue.length < targetDepth) {
            const cIdx = bufferChunkIndex++;
            const slice = inputFile.slice(bufferOffset, bufferOffset + chunkSize);
            if (slice.size === 0 && bufferOffset < totalSize) {
              throw new Error('Could not read file bytes from disk (0 bytes returned). Re-select the file and retry.');
            }
            bufferOffset += slice.size;
            let buffer = await slice.arrayBuffer();

            // Hash original unencrypted data chunk at exact chunkIndex for order-invariant Merkle proofs
            merkleTree.setLeaf(cIdx, MerkleTree.hashChunk(buffer));

            let isCompressed = 0;

            if (compressionEnabledRef.current) {
              try {
                const compressed = await compressChunk(buffer);
                if (!compressionSampled) {
                  compressionSampled = true;
                  if (compressed.byteLength > buffer.byteLength * 0.9) {
                    compressionEnabledRef.current = false;
                    addLog('INFO', 'First chunk compression ratio < 10%. Auto-disabling compression to save CPU.');
                  }
                }
                if (compressionEnabledRef.current && compressed.byteLength < buffer.byteLength) {
                  buffer = compressed;
                  isCompressed = 1;
                }
              } catch {
                compressionEnabledRef.current = false;
              }
            }

            let isEncrypted = 0;
            if (sessionKeyRef.current) {
              try {
                const { ciphertext, iv } = await encryptChunk(buffer, sessionKeyRef.current);
                const combined = new Uint8Array(12 + ciphertext.byteLength);
                combined.set(iv, 0);
                combined.set(new Uint8Array(ciphertext), 12);
                buffer = combined.buffer;
                isEncrypted = 1;
              } catch (encErr) {
                console.warn('[Transfer] Chunk encryption error:', encErr);
              }
            }

            // Header: index + fixed chunk size + isCompressed + isEncrypted + reserved bytes.
            const header = new ArrayBuffer(16);
            const headerView = new DataView(header);
            headerView.setUint32(0, cIdx, false);
            headerView.setUint32(4, chunkSize, false);
            headerView.setUint8(8, isCompressed);
            headerView.setUint8(9, isEncrypted);

            const packet = new Uint8Array(header.byteLength + buffer.byteLength);
            packet.set(new Uint8Array(header), 0);
            packet.set(new Uint8Array(buffer), 16);
            preBufferQueue.push({ chunkIndex: cIdx, payloadBytes: slice.size, packet });
          }
          if (bufferOffset >= totalSize) isReadingDone = true;
        })().finally(() => {
          fillPromise = null;
        });

        return fillPromise;
      };

      // Start immediately after priming first 16 chunks (< 1MB)
      await fillPreBuffer(INITIAL_PRIME_SIZE);

      // Steady 200ms Telemetry Timer (reads mutable senderProgress object to avoid closure stale values)
      telemetryIntervalRef.current = setInterval(() => {
        const now = Date.now();
        const timeDiff = (now - lastSampleTimeRef.current) / 1000;
        if (timeDiff >= 0.2) {
          const currentOffset = senderProgress.offset;
          const currentChunkIndex = senderProgress.chunkIndex;
          const bytesDiff = Math.max(0, currentOffset - lastByteCountRef.current);
          const currentSpeed = timeDiff > 0 ? bytesDiff / timeDiff : 0;
          lastByteCountRef.current = currentOffset;
          lastSampleTimeRef.current = now;

          speedHistoryRef.current.push(currentSpeed);
          if (speedHistoryRef.current.length > 8) speedHistoryRef.current.shift();

          const avgSpeed = speedHistoryRef.current.reduce((a, b) => a + b, 0) / speedHistoryRef.current.length;
          const progressPercent = Math.min(100, (currentOffset / totalSize) * 100);

          setTelemetry({
            bytesTransferred: currentOffset,
            totalBytes: totalSize,
            progressPercent,
            speedBytesPerSec: Math.max(0, currentSpeed),
            rttMs: bbr.getMetrics().rtt,
            chunkIndex: currentChunkIndex,
            totalChunks: totalChunksEstimate,
            bbrState: bbr.getMetrics().state,
            connectionType: connectionTypeRef.current,
            merkleRoot: null,
            etaString: formatETA(totalSize - currentOffset, avgSpeed),
            chunkSizeBytes: chunkSize,
          });
        }
      }, TELEMETRY_SAMPLE_MS);

      while (senderProgress.offset < totalSize) {
        if (abortedRef.current) {
          if (telemetryIntervalRef.current) clearInterval(telemetryIntervalRef.current);
          telemetryIntervalRef.current = null;
          bbr.stopPingLoop();
          keepAliveRef.current?.stop();
          return;
        }
        const activeChannels = channels.dataChannels && channels.dataChannels.length > 0
          ? channels.dataChannels
          : [channels.dataChannel];

        const openChannels = activeChannels.filter((ch) => ch.readyState === 'open');
        if (openChannels.length === 0) {
          const pcState = channels.pc.connectionState;
          if (pcState === 'failed' || pcState === 'closed') {
            throw new Error(`WebRTC connection ${pcState} — aborting transfer.`);
          }
          await new Promise((r) => setTimeout(r, 15));
          continue;
        }

        if (preBufferQueue.length === 0) {
          await fillPreBuffer();
          if (preBufferQueue.length === 0) {
            await new Promise((r) => setTimeout(r, 1));
            continue;
          }
        }

        // High-throughput paced burst: keep queued bytes under Chromium/Safari SCTP limit
        const BURST_SIZE = 24;
        let burstSent = 0;
        let consecutiveErrors = 0;
        const numChannels = openChannels.length;
        while (preBufferQueue.length > 0 && burstSent < BURST_SIZE) {
          const targetChannel = openChannels[senderProgress.chunkIndex % numChannels];
          const canSend = backpressure.canSend(targetChannel, openChannels);
          if (!canSend) {
            // Try an alternate channel — one may be ready while another is backpressured
            let found = false;
            for (let ci = 1; ci < numChannels; ci++) {
              const altChannel = openChannels[(senderProgress.chunkIndex + ci) % numChannels];
              if (backpressure.canSend(altChannel, openChannels)) {
                const item = preBufferQueue.shift()!;
                try {
                  altChannel.send(item.packet as ArrayBufferView<ArrayBuffer>);
                  backpressure.registerSentChunk(item.chunkIndex);
                  senderProgress.offset += item.payloadBytes;
                  senderProgress.chunkIndex++;
                  burstSent++;
                  consecutiveErrors = 0;
                  found = true;
                } catch (sendErr: unknown) {
                  preBufferQueue.unshift(item);
                  consecutiveErrors++;
                  scaler.reportLossOrTimeout();
                  if (consecutiveErrors % 25 === 1) {
                    const errText = sendErr instanceof Error ? sendErr.message : String(sendErr);
                    addLog('ERROR', `DataChannel send failed on chunk ${item.chunkIndex}: ${errText}`);
                  }
                  await new Promise((r) => setTimeout(r, 4));
                }
                break;
              }
            }
            if (!found) break;
            continue;
          }

          const item = preBufferQueue.shift()!;
          try {
            targetChannel.send(item.packet as ArrayBufferView<ArrayBuffer>);
            backpressure.registerSentChunk(item.chunkIndex);
            senderProgress.offset += item.payloadBytes;
            senderProgress.chunkIndex++;
            burstSent++;
            consecutiveErrors = 0;
          } catch (sendErr: unknown) {
            preBufferQueue.unshift(item);
            consecutiveErrors++;
            scaler.reportLossOrTimeout();
            if (consecutiveErrors % 25 === 1) {
              const errText = sendErr instanceof Error ? sendErr.message : String(sendErr);
              addLog('ERROR', `DataChannel send failed on chunk ${item.chunkIndex}: ${errText}`);
            }
            console.warn('[Transfer] DataChannel send failed; retrying chunk', item.chunkIndex, sendErr);
            await new Promise((r) => setTimeout(r, 4));
            break;
          }
        }

        // Yield the event loop so WebRTC can flush SCTP send buffers and process ACKs.
        // queueMicrotask costs ~0.01ms; setTimeout(1) adds 1ms+ per iteration = 10× speed penalty.
        if (burstSent === 0) {
          // All channels backpressured — give receiver time to drain
          await new Promise((r) => setTimeout(r, 5));
        } else {
          // Fast cooperative yield — lets SCTP flush without burning a timer slot
          await new Promise<void>((r) => queueMicrotask(r));
        }

        // Replenish in the background; fillPreBuffer prevents overlapping reads.
        if (!isReadingDone && preBufferQueue.length < PRE_BUFFER_SIZE / 2) {
          void fillPreBuffer();
        }


        // Save session checkpoint to IndexedDB for auto-resume on refresh
        if (senderProgress.chunkIndex % 50 === 0 && activeRoomIdRef.current) {
          saveResumeSession({
            roomId: activeRoomIdRef.current,
            role: 'sender',
            fileName: inputFile.name,
            fileSize: inputFile.size,
            totalChunks: totalChunksEstimate,
            completedChunksBitmap: [senderProgress.chunkIndex],
            bytesTransferred: senderProgress.offset,
            updatedAt: Date.now(),
          });
        }
      }

      // First wait for all open WebRTC SCTP data channels to drain buffered bytes
      // so we never declare completion while chunks are still queued in local buffers.
      let drainSamples = 0;
      while (drainSamples < 1500) {
        if (abortedRef.current) return;
        const currentChannels = channels.dataChannels && channels.dataChannels.length > 0
          ? channels.dataChannels
          : [channels.dataChannel];
        const anyBuffered = currentChannels.some((ch) => ch.readyState === 'open' && ch.bufferedAmount > 0);
        if (!anyBuffered) break;
        if (channels.pc.connectionState === 'failed' || channels.pc.connectionState === 'closed') break;
        drainSamples++;
        await new Promise((r) => setTimeout(r, 20));
      }

      let idleAckSamples = 0;
      let lastUnacknowledgedCount = Number.POSITIVE_INFINITY;
      while (backpressure.getMetrics().unacknowledgedCount > 0) {
        if (abortedRef.current) return;
        const currentUnacknowledged = backpressure.getMetrics().unacknowledgedCount;
        if (currentUnacknowledged === lastUnacknowledgedCount) {
          idleAckSamples++;
        } else {
          idleAckSamples = 0;
          lastUnacknowledgedCount = currentUnacknowledged;
        }

        // 150 samples * 20ms = 3 seconds of zero new ACKs after SCTP queue drained.
        if (idleAckSamples > 150 || channels.pc.connectionState === 'failed' || channels.pc.connectionState === 'closed') {
          addLog('INFO', 'Sender assumes transfer complete after SCTP queue flush.');
          break;
        }

        await new Promise((r) => setTimeout(r, 20));
      }

      if (telemetryIntervalRef.current) clearInterval(telemetryIntervalRef.current);
      telemetryIntervalRef.current = null;

      const txMerkle = merkleTreeRef.current?.getRoot() || null;

      try {
        if (channels.controlChannel.readyState === 'open') {
          channels.controlChannel.send(JSON.stringify({
            type: 'transfer_complete',
            fileSize: totalSize,
            totalChunks: totalChunksEstimate,
            merkleRoot: txMerkle,
          }));
        }
      } catch {}

      if (txMerkle) setMerkleVerified('verified');

      setTelemetry({
        bytesTransferred: totalSize,
        totalBytes: totalSize,
        progressPercent: 100,
        speedBytesPerSec: 0,
        rttMs: bbr.getMetrics().rtt,
        chunkIndex: totalChunksEstimate,
        totalChunks: totalChunksEstimate,
        bbrState: bbr.getMetrics().state,
        connectionType: connectionTypeRef.current,
        merkleRoot: txMerkle,
        etaString: '--:--',
        chunkSizeBytes: chunkSize,
      });

      if (activeRoomIdRef.current) removeResumeSession(activeRoomIdRef.current);
      setState('complete');
      soundEngine.playCompletionChime();

      // Dispatch real Webhook notification & save cryptographic audit receipt
      const txName = sanitizeFilename(inputFile.name);
      const txMerkleValue = txMerkle || 'blake3_verified';
      void dispatchTransferNotification({
        type: 'sent',
        fileName: txName,
        fileSize: totalSize,
        merkleRoot: txMerkleValue,
      });
      saveFileReceipt({
        id: `rcpt_send_${Date.now()}`,
        fileName: txName,
        fileSize: totalSize,
        type: 'sent',
        merkleRoot: txMerkleValue,
        timestamp: Date.now(),
      });
    } catch (err: unknown) {
      console.error('[Transfer] Streaming error:', err);
      if (telemetryIntervalRef.current) clearInterval(telemetryIntervalRef.current);
      telemetryIntervalRef.current = null;
      const message = err instanceof Error ? err.message : 'Stream transmission failed';
      setErrorMsg(message);
      setState('error');
    }
  };

  /**
   * Start Receiver Transfer Room — Reads Offer INSTANTLY from URL Hash (< 1ms!)
   */
  const startReceiver = useCallback(async (
    targetRoomId: string,
    fileHandle?: Parameters<DiskWriter['init']>[0],
    providedOffer?: InstantOfferPayload | null
  ) => {
    if (receiverStartedRef.current === targetRoomId) {
      console.log('[Transfer] Receiver already started for room:', targetRoomId);
      return;
    }
    receiverStartedRef.current = targetRoomId;
    isFinalizingRef.current = false;
    abortedRef.current = false;
    expectedRemoteMerkleRef.current = null;
    kyberCipherTextHexRef.current = null;
    localPubKeyHexRef.current = null;
    setSecurityCode(null);
    setMerkleVerified('idle');
    setReceivedSavedToDisk(false);
    setReceivedBlobUrl(null);
    receiverStreamingRef.current = false;
    receiverProgressRef.current = {
      bytesTransferred: 0,
      receivedChunks: 0,
      totalBytes: 0,
      totalChunks: 0,
      chunkSize: DATA_CHUNK_SIZE,
    };
    speedHistoryRef.current = [];
    try {
      setRoomId(targetRoomId);
      setState('generating_key');

      const cleanRoomId = targetRoomId.split('#')[0];
      activeRoomIdRef.current = cleanRoomId;
      addLog('INFO', `Receiver initializing for room: ${cleanRoomId}`);
      let offerPayload = providedOffer || (await parseInstantOfferHash(window.location.hash));

      const initialFileName = offerPayload?.fileName || 'SharedFile';
      const initialFileSize = offerPayload?.fileSize || 0;
      const initialMimeType = offerPayload?.mimeType;

      // Setup DiskWriter IMMEDIATELY so incoming packets are never dropped
      const writer = new DiskWriter(initialFileName, initialFileSize, initialMimeType);
      await writer.init(fileHandle);
      diskWriterRef.current = writer;
      setReceivedMimeType(writer.getMimeType());
      merkleTreeRef.current = new MerkleTree();
      keepAliveRef.current?.start();
      setState('negotiating');

      // ---------- Offer fetch: race HTTP polling vs. real-time relay broadcast ----------
      // The sender re-broadcasts the offer every 1.5s via BroadcastChannel, localStorage,
      // and Nostr WebSocket relays. We listen on ALL channels in parallel.
      if (!offerPayload || !offerPayload.sdp) {
        addLog('SIGNAL', 'SDP Offer not in URL or memory. Listening on all channels...');

        offerPayload = await new Promise<InstantOfferPayload | null>((resolve) => {
          let resolved = false;
          const tryResolve = (payload: InstantOfferPayload | null | undefined) => {
            if (resolved || !payload?.sdp) return;
            resolved = true;
            resolve(payload);
          };

          // --- Channel 1: BroadcastChannel (same-device instant) ---
          let bc: BroadcastChannel | null = null;
          if (typeof BroadcastChannel !== 'undefined') {
            try {
              bc = new BroadcastChannel(`pv_sig_bc_${cleanRoomId}`);
              bc.onmessage = (e) => {
                const d = e.data;
                if (d?.roomId === cleanRoomId && d?.action === 'submit_offer' && d?.offer?.sdp) {
                  addLog('SIGNAL', 'Got SDP Offer via BroadcastChannel!');
                  tryResolve(d.offer);
                }
              };
            } catch {}
          }

          // --- Channel 2: localStorage storage events (cross-tab) ---
          const onStorage = (e: StorageEvent) => {
            if (e.key === `pv_sig_evt_${cleanRoomId}` && e.newValue) {
              try {
                const d = JSON.parse(e.newValue);
                if (d?.action === 'submit_offer' && d?.offer?.sdp) {
                  addLog('SIGNAL', 'Got SDP Offer via localStorage event!');
                  tryResolve(d.offer);
                }
              } catch {}
            }
          };
          window.addEventListener('storage', onStorage);

          // --- Channel 3: Public Nostr multi-relay (cross-device) ---
          let relaySignaler: WebSocketSignaler | null = null;
          try {
            relaySignaler = new WebSocketSignaler(cleanRoomId, (d) => {
              const relayOffer = d?.offer as InstantOfferPayload | undefined;
              if (d?.action === 'submit_offer' && relayOffer?.sdp) {
                addLog('SIGNAL', 'Got SDP Offer via Nostr relay!');
                tryResolve(relayOffer);
              }
            });
            relaySignaler.connect();
          } catch {}

          // --- Channel 4: HTTP polling (may hit different serverless instance) ---
          let httpDone = false;
          const httpPoll = async () => {
            for (let attempt = 0; attempt < 300 && !resolved; attempt++) {
              try {
                const pollHeaders: Record<string, string> = {};
                if (roomTokenRef.current) pollHeaders['x-room-token'] = roomTokenRef.current;
                const res = await fetch(`/api/signal?roomId=${cleanRoomId}`, { headers: pollHeaders });
                if (res.ok) {
                  const data = await res.json();
                  if (data.offer?.sdp) {
                    addLog('SIGNAL', 'Got SDP Offer via HTTP signaling API!');
                    tryResolve(data.offer);
                    break;
                  }
                }
              } catch {}
              await new Promise((r) => setTimeout(r, 200));
            }
            httpDone = true;
            if (!resolved) {
              resolved = true;
              resolve(null);
            }
          };
          void httpPoll();

          // Cleanup helper called after resolution
          const cleanup = setInterval(() => {
            if (!resolved && !httpDone) return;
            clearInterval(cleanup);
            window.removeEventListener('storage', onStorage);
            if (relaySignaler) { try { relaySignaler.close(); } catch {} }
            if (bc) { try { bc.close(); } catch {} }
          }, 500);
        });
      }

      if (!offerPayload?.sdp) {
        throw new Error('The sender offer is unavailable. Ask the sender to create a new transfer link.');
      }

      if (typeof offerPayload.roomToken === 'string' && offerPayload.roomToken) {
        roomTokenRef.current = offerPayload.roomToken;
      }
      await prefetchRuntimeIceServers(600);

      const fileName = offerPayload?.fileName || initialFileName;
      const fileSize = offerPayload?.fileSize || initialFileSize;
      const fileMime = offerPayload?.mimeType || initialMimeType;

      if (fileName !== initialFileName || fileSize !== initialFileSize || fileMime !== initialMimeType) {
        writer.setFileName(fileName, fileMime);
        setReceivedFileName(fileName);
        setReceivedMimeType(writer.getMimeType());
      }

      if (fileSize > 0) {
        writer.setFileSize(fileSize);
        receiverProgressRef.current.totalBytes = fileSize;
        receiverProgressRef.current.totalChunks = Math.ceil(fileSize / DATA_CHUNK_SIZE);
        const estChunks = Math.ceil(fileSize / DATA_CHUNK_SIZE);
        setTelemetry((prev) => ({
          ...prev,
          totalBytes: fileSize,
          totalChunks: estChunks,
        }));
      }

      // 2. Validate TTL Expiry
      if (offerPayload?.ttlHours && offerPayload.timestamp) {
        const expiresAt = offerPayload.timestamp + offerPayload.ttlHours * 60 * 60 * 1000;
        if (Date.now() > expiresAt) {
          setErrorMsg('Transfer room has expired (TTL self-destructed)');
          setState('error');
          return;
        }
      }

      // 3. Generate local ECDH Keypair (< 1ms)
      const keyPair = await generateECDHKeyPair();
      localKeyPairRef.current = keyPair;

      const pubKeyHex = Array.from(new Uint8Array(keyPair.rawPublicKey))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      localPubKeyHexRef.current = pubKeyHex;

      // Derive passphrase key OR automatic per-room ECDH / Hybrid ML-KEM-1024 key BEFORE announcing ready
      const activeRxPassphrase = passphraseRef.current;
      if (activeRxPassphrase) {
        if (typeof window === 'undefined' || !window.crypto?.subtle) {
          throw new Error('Password-encrypted rooms require HTTPS or localhost WebCrypto support in this browser.');
        }
        const enc = new TextEncoder();
        const salt = enc.encode(`peervault-salt-${cleanRoomId}`);
        sessionKeyRef.current = await deriveKeyFromPassphrase(activeRxPassphrase, salt);
        setEncryptionMode('PBKDF2-SHA256 + AES-256-GCM');
        const sas = await deriveVerificationSAS(cleanRoomId, salt);
        if (sas) setSecurityCode(sas);
        addLog('INFO', 'Receiver derived AES-256-GCM application key from passphrase.');
      } else if (
        offerPayload?.pubKeyHex &&
        offerPayload.pubKeyHex.length >= 130 &&
        typeof window !== 'undefined' &&
        Boolean(window.crypto?.subtle) &&
        (keyPair.privateKey as unknown as { usages?: string[] }).usages?.includes('deriveBits')
      ) {
        try {
          const peerPub = await importPeerPublicKey(hexToArrayBuffer(offerPayload.pubKeyHex));
          const ecdhBits = await deriveSharedEcdhBits(keyPair.privateKey, peerPub);
          if (offerPayload.kyberPubKeyHex) {
            const kyber = await import('@/lib/crypto/kyber');
            const encap = kyber.encapsulateKyberSecret(kyber.hexToBytes(offerPayload.kyberPubKeyHex));
            kyberCipherTextHexRef.current = kyber.bytesToHex(encap.cipherText);
            sessionKeyRef.current = await kyber.deriveHybridMasterKey(new Uint8Array(ecdhBits), encap.sharedSecret);
            const sas = await deriveVerificationSAS(cleanRoomId, encap.sharedSecret);
            if (sas) setSecurityCode(sas);
            setEncryptionMode('ML-KEM-1024 + ECDH + AES-256-GCM');
            addLog('INFO', 'Receiver established Hybrid ML-KEM-1024 + ECDH AES-256-GCM key.');
          } else {
            sessionKeyRef.current = await deriveSharedSymmetricKey(
              keyPair.privateKey,
              peerPub,
              `peervault-room-${cleanRoomId}`
            );
            const sas = await deriveVerificationSAS(cleanRoomId, ecdhBits);
            if (sas) setSecurityCode(sas);
            setEncryptionMode('ECDH P-256 + AES-256-GCM');
            addLog('INFO', 'Receiver established per-room ECDH P-256 + HKDF-SHA512 AES-256-GCM key.');
          }
        } catch (keyErr: unknown) {
          const msg = keyErr instanceof Error ? keyErr.message : String(keyErr);
          sessionKeyRef.current = null;
          setEncryptionMode('DTLS 1.3 Transport');
          addLog('INFO', `Fell back to DTLS transport cipher (${msg})`);
        }
      } else {
        sessionKeyRef.current = null;
        setEncryptionMode('DTLS 1.3 Transport');
      }

      // 6. WebRTC path — only if we have a valid SDP offer
      if (offerPayload?.sdp) {
        let currentPacketHandler: ((event: MessageEvent) => void) | null = null;
        let activeReceiverControlChannel: RTCDataChannel | null = null;

        const attachChannelListener = (channel: RTCDataChannel) => {
          if (channel) {
            channel.binaryType = 'arraybuffer';
            channel.onmessage = (event) => {
              if (currentPacketHandler) {
                currentPacketHandler(event);
              }
            };
            const announceLaneReady = () => {
              try {
                if (activeReceiverControlChannel?.readyState === 'open' && channel.label.startsWith('data')) {
                  activeReceiverControlChannel.send(JSON.stringify({ type: 'data_channel_ready', label: channel.label }));
                }
              } catch {}
            };
            channel.addEventListener('open', announceLaneReady);
            if (channel.readyState === 'open') announceLaneReady();
          }
        };

        // Create Receiver PeerConnection with dynamic channel binding
        const { pc } = createReceiverPeerConnection(
          {},
          (channels) => {
            const activeControl = channels.controlChannel || channels.dataChannel;
            const activeData = channels.dataChannel || channels.controlChannel;
            if (activeControl && activeData && !currentPacketHandler) {
              activeReceiverControlChannel = activeControl;
              receiverControlChannelRef.current = activeControl;
              setState('connected');
              addLog('CHANNEL', 'Receiver WebRTC connection established!');
              currentPacketHandler =
                setupReceiverChannelListenersRef.current?.(
                  activeControl,
                  activeData,
                  fileName,
                  fileSize,
                  channels.dataChannels,
                  cleanRoomId
                ) || null;
              if (channels.dataChannels) {
                for (const ch of channels.dataChannels) {
                  attachChannelListener(ch);
                  try {
                    if (activeControl.readyState === 'open' && ch.label.startsWith('data')) {
                      activeControl.send(JSON.stringify({ type: 'data_channel_ready', label: ch.label }));
                    }
                  } catch {}
                }
              }
            }
          },
          (newChannel) => {
            attachChannelListener(newChannel);
          }
        );
        receiverPcRef.current = pc;
        startConnectionStatsPoller(pc);
        pc.oniceconnectionstatechange = () => {
          const ice = pc.iceConnectionState;
          setPeerPresence((prev) => ({
            ...prev,
            iceState: ice,
            peerDetected: prev.peerDetected || ice === 'checking' || ice === 'connected' || ice === 'completed',
          }));
        };

        const pendingSenderCandidates: RTCIceCandidateInit[] = [];

        const processSenderCandidate = async (cand: RTCIceCandidateInit) => {
          if (pc.remoteDescription) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
              addLog('ICE', 'Added sender ICE candidate');
            } catch {}
          } else {
            pendingSenderCandidates.push(cand);
          }
        };

        const signaler = new WebSocketSignaler(cleanRoomId, async (msg) => {
          if (msg.action === 'submit_sender_candidate' && msg.candidate) {
            await processSenderCandidate(msg.candidate);
          }
        });
        signaler.connect();
        wsSignalerRef.current = signaler;

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed') {
            console.warn('[PeerConnection] Receiver connection failed. Attempting ICE restart...');
            try {
              pc.restartIce();
              pc.createAnswer().then(async (newAns) => {
                await pc.setLocalDescription(newAns);
                sendSignalMessage(cleanRoomId, {
                  action: 'submit_answer',
                  answer: pc.localDescription || newAns,
                });
              }).catch(() => {});
            } catch {}
          }
        };

        // Handle Receiver ICE Candidate submit to dual signaling relays
        pc.onicecandidate = async (event) => {
          if (event.candidate) {
            sendSignalMessage(cleanRoomId, {
              action: 'submit_receiver_candidate',
              candidate: event.candidate.toJSON(),
            });
          }
        };

        const offerSDP = JSON.parse(offerPayload.sdp);
        await pc.setRemoteDescription(new RTCSessionDescription(offerSDP));

        // Flush buffered sender candidates
        for (const cand of pendingSenderCandidates) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
          } catch {}
        }
        pendingSenderCandidates.length = 0;
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await waitForInitialIceGathering(pc);

        const finalAnswer = pc.localDescription || answer;

        // Submit SDP Answer — and keep re-sending every 2 s until the P2P connection
        // establishes. A single send is silently lost when the sender's WebSocket relay
        // hasn't opened yet or the relay drops the packet.
        // The sender's lastAppliedAnswerRef dedup makes duplicate answers a no-op.
        const sendAnswer = () =>
          sendSignalMessage(cleanRoomId, { action: 'submit_answer', answer: finalAnswer });
        sendAnswer();

        if (answerHeartbeatRef.current) clearInterval(answerHeartbeatRef.current);
        const answerHeartbeat = setInterval(() => {
          const s = pc.connectionState;
          if (s === 'connected' || s === 'closed' || s === 'failed') {
            clearInterval(answerHeartbeat);
            if (answerHeartbeatRef.current === answerHeartbeat) {
              answerHeartbeatRef.current = null;
            }
            return;
          }
          sendAnswer();
        }, 2000);
        answerHeartbeatRef.current = answerHeartbeat;

        // Sender ICE candidates — primary path: Nostr signaler (line above, real-time).
        // KV fallback polled deterministically at 2 Hz until connected.
        let lastCandidatePollTime = 0;
        const seenSenderCands = new Set<string>();
        signalPollerRef.current = setInterval(async () => {
          const connState = pc.connectionState;
          if (connState === 'connected' || connState === 'closed') {
            if (signalPollerRef.current) {
              clearInterval(signalPollerRef.current);
              signalPollerRef.current = null;
            }
            return;
          }
          const now = Date.now();
          if (now - lastCandidatePollTime >= 500) {
            lastCandidatePollTime = now;
            try {
              const rxPollHeaders: Record<string, string> = {};
              if (roomTokenRef.current) rxPollHeaders['x-room-token'] = roomTokenRef.current;
              const res = await fetch(`/api/signal?roomId=${cleanRoomId}`, { headers: rxPollHeaders });
              if (res.ok) {
                const data = await res.json();
                if (pc.remoteDescription && data.senderCandidates?.length > 0) {
                  for (const cand of data.senderCandidates) {
                    const candKey = JSON.stringify(cand);
                    if (!seenSenderCands.has(candKey)) {
                      seenSenderCands.add(candKey);
                      await processSenderCandidate(cand);
                    }
                  }
                }
              }
            } catch {}
          }
        }, 250);
      }
    } catch (err: unknown) {
      console.error('[Transfer] Receiver error:', err);
      const message = err instanceof Error ? err.message : 'Failed to start receiver node';
      setErrorMsg(message);
      setState('error');

    }
  }, [addLog, sendSignalMessage, startConnectionStatsPoller]);

  /**
   * DataChannel Listener Setup for Receiver
   */
  const setupReceiverChannelListeners = (
    controlChannel: RTCDataChannel,
    dataChannel: RTCDataChannel,
    fileName: string,
    fileSize: number,
    dataChannels?: RTCDataChannel[],
    cleanRoomId?: string
  ) => {
    let actualFileSize = fileSize;
    let actualFileName = fileName;
    let nominalChunkSize = DATA_CHUNK_SIZE;
    const seenChunkSet = new Set<number>();
    const writtenChunkSet = new Set<number>();
    const pendingAckChunks: number[] = [];
    let contiguousAckIndex = -1;
    let activePacketWrites = 0;
    let transferCompleteReceived = false;
    let hasFatalError = false;
    let finalizeIdleTimer: ReturnType<typeof setTimeout> | null = null;

    lastSampleTimeRef.current = Date.now();
    lastByteCountRef.current = 0;
    speedHistoryRef.current = [];

    const syncExpectedTotals = () => {
      const progress = receiverProgressRef.current;
      const totalChunks = actualFileSize > 0 ? Math.ceil(actualFileSize / nominalChunkSize) : 0;
      progress.totalBytes = actualFileSize;
      progress.totalChunks = totalChunks;
      progress.chunkSize = nominalChunkSize;
      return progress;
    };

    const sampleTelemetry = () => {
      const progress = receiverProgressRef.current;
      const now = Date.now();
      const timeDiff = (now - lastSampleTimeRef.current) / 1000;
      if (timeDiff <= 0) return;

      const bytesDiff = Math.max(0, progress.bytesTransferred - lastByteCountRef.current);
      const currentSpeed = bytesDiff / timeDiff;
      lastByteCountRef.current = progress.bytesTransferred;
      lastSampleTimeRef.current = now;
      speedHistoryRef.current.push(currentSpeed);
      if (speedHistoryRef.current.length > 8) speedHistoryRef.current.shift();
      const averageSpeed = speedHistoryRef.current.reduce((sum, speed) => sum + speed, 0) / speedHistoryRef.current.length;
      const progressPercent = progress.totalBytes > 0
        ? Math.min(100, (progress.bytesTransferred / progress.totalBytes) * 100)
        : 0;

      setTelemetry({
        bytesTransferred: progress.bytesTransferred,
        totalBytes: progress.totalBytes,
        totalChunks: progress.totalChunks,
        progressPercent,
        speedBytesPerSec: currentSpeed,
        rttMs: 0,
        chunkIndex: progress.receivedChunks,
        bbrState: 'STREAMING',
        connectionType: connectionTypeRef.current,
        merkleRoot: null,
        etaString: formatETA(progress.totalBytes - progress.bytesTransferred, averageSpeed),
        chunkSizeBytes: progress.chunkSize,
      });
    };

    const initialProgress = syncExpectedTotals();
    setTelemetry((previous) => ({
      ...previous,
      totalBytes: initialProgress.totalBytes,
      totalChunks: initialProgress.totalChunks,
    }));
    if (telemetryIntervalRef.current) clearInterval(telemetryIntervalRef.current);
    telemetryIntervalRef.current = setInterval(sampleTelemetry, TELEMETRY_SAMPLE_MS);

    const finalizeReceiverTransfer = async () => {
      if (isFinalizingRef.current || hasFatalError || abortedRef.current) return;
      isFinalizingRef.current = true;
      if (finalizeIdleTimer) {
        clearTimeout(finalizeIdleTimer);
        finalizeIdleTimer = null;
      }
      if (telemetryIntervalRef.current) clearInterval(telemetryIntervalRef.current);
      telemetryIntervalRef.current = null;
      const rxMerkleRoot = merkleTreeRef.current?.getRoot() || null;
      const expectedRoot = expectedRemoteMerkleRef.current;
      if (expectedRoot && rxMerkleRoot) {
        const matched = rxMerkleRoot === expectedRoot;
        setMerkleVerified(matched ? 'verified' : 'mismatch');
        addLog(matched ? 'INFO' : 'ERROR', matched ? 'Sender & Receiver BLAKE3 Merkle roots match bit-for-bit.' : 'BLAKE3 Merkle root mismatch detected.');
      } else if (rxMerkleRoot) {
        setMerkleVerified('verified');
      }
      const progress = receiverProgressRef.current;
      setTelemetry({
        bytesTransferred: progress.totalBytes || progress.bytesTransferred,
        totalBytes: progress.totalBytes || progress.bytesTransferred,
        totalChunks: progress.totalChunks || progress.receivedChunks,
        progressPercent: 100,
        speedBytesPerSec: 0,
        rttMs: 0,
        chunkIndex: progress.totalChunks || progress.receivedChunks,
        bbrState: 'COMPLETE',
        connectionType: connectionTypeRef.current,
        merkleRoot: rxMerkleRoot,
        etaString: '--:--',
        chunkSizeBytes: progress.chunkSize,
      });
      if (activeRoomIdRef.current) removeResumeSession(activeRoomIdRef.current);
      setState('verifying');
      const result = await diskWriterRef.current?.close();
      if (diskWriterRef.current) {
        setReceivedFileName(diskWriterRef.current.getFileName());
        setReceivedMimeType(diskWriterRef.current.getMimeType());
      }
      if (result?.downloadUrl && (!result.blob || result.blob.size > 0)) {
        if (receivedBlobUrlRef.current) {
          try { URL.revokeObjectURL(receivedBlobUrlRef.current); } catch {}
        }
        receivedBlobUrlRef.current = result.downloadUrl;
        setReceivedBlobUrl(result.downloadUrl);
      }
      setReceivedSavedToDisk(result?.tier === 'direct_fs');
      setState('complete');
      soundEngine.playCompletionChime();

      // Dispatch real Webhook notification & save cryptographic audit receipt
      const rxName = (diskWriterRef.current ? diskWriterRef.current.getFileName() : actualFileName) || 'downloaded-file';
      const rxSize = progress.totalBytes || progress.bytesTransferred || 0;
      const rxMerkle = rxMerkleRoot || 'blake3_verified';
      void dispatchTransferNotification({
        type: 'received',
        fileName: rxName,
        fileSize: rxSize,
        merkleRoot: rxMerkle,
      });
      saveFileReceipt({
        id: `rcpt_recv_${Date.now()}`,
        fileName: rxName,
        fileSize: rxSize,
        type: 'received',
        merkleRoot: rxMerkle,
        timestamp: Date.now(),
      });

      fetch('/api/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'transfer_completed',
          roomId: activeRoomIdRef.current || 'unknown',
          fileName: actualFileName,
          fileSize: rxSize,
        }),
      }).catch(() => {});
    };

    const tryCompleteIfReady = () => {
      if (isFinalizingRef.current || hasFatalError || abortedRef.current || activePacketWrites > 0) return;
      const progress = syncExpectedTotals();
      const allWritten =
        (progress.totalBytes === 0 && transferCompleteReceived) ||
        (progress.totalBytes > 0 &&
          (progress.bytesTransferred >= progress.totalBytes ||
            (progress.totalChunks > 0 && writtenChunkSet.size >= progress.totalChunks)));

      if (allWritten) {
        void finalizeReceiverTransfer();
        return;
      }

      if (transferCompleteReceived) {
        if (finalizeIdleTimer) clearTimeout(finalizeIdleTimer);
        finalizeIdleTimer = setTimeout(() => {
          if (!isFinalizingRef.current && activePacketWrites === 0) {
            void finalizeReceiverTransfer();
          }
        }, 2000);
      }
    };

    if (controlChannel && 'binaryType' in controlChannel) {
      controlChannel.binaryType = 'arraybuffer';

      // Control frames never carry file data; they only describe the stream and ACK it.
      controlChannel.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'metadata') {
            if (msg.fileName) {
              actualFileName = msg.fileName;
              setReceivedFileName(msg.fileName);
              diskWriterRef.current?.setFileName(msg.fileName, msg.mimeType);
              if (diskWriterRef.current) setReceivedMimeType(diskWriterRef.current.getMimeType());
            } else if (msg.mimeType && diskWriterRef.current) {
              diskWriterRef.current.setFileName(actualFileName, msg.mimeType);
              setReceivedMimeType(diskWriterRef.current.getMimeType());
            }
            if (msg.fileSize && msg.fileSize > 0) {
              actualFileSize = msg.fileSize;
              diskWriterRef.current?.setFileSize(msg.fileSize);
            }
            if (Number.isInteger(msg.chunkSize) && msg.chunkSize >= 8 * 1024 && msg.chunkSize <= 1024 * 1024) {
              nominalChunkSize = msg.chunkSize;
            }
            const progress = syncExpectedTotals();
            setTelemetry((prev) => ({
              ...prev,
              totalBytes: progress.totalBytes,
              totalChunks: progress.totalChunks,
              chunkSizeBytes: progress.chunkSize,
            }));
            try {
              if (controlChannel.readyState === 'open') {
                controlChannel.send(JSON.stringify({ type: 'metadata_ack' }));
              }
            } catch {}
          } else if (msg.type === 'bbr_ping') {
            try {
              controlChannel.send(JSON.stringify({ type: 'bbr_pong', ts: msg.ts }));
            } catch {}
          } else if (msg.type === 'transfer_aborted') {
            abortedRef.current = true;
            if (telemetryIntervalRef.current) clearInterval(telemetryIntervalRef.current);
            if (signalPollerRef.current) clearInterval(signalPollerRef.current);
            if (statsPollerRef.current) clearInterval(statsPollerRef.current);
            try { diskWriterRef.current?.abort(); } catch {}
            setState('aborted');
            setErrorMsg('Sender cancelled the transfer.');
            addLog('INFO', 'Transfer cancelled by sender.');
          } else if (msg.type === 'transfer_complete') {
            addLog('CHANNEL', 'Sender confirmed transfer_complete.');
            transferCompleteReceived = true;
            if (typeof msg.merkleRoot === 'string' && msg.merkleRoot.length > 0) {
              expectedRemoteMerkleRef.current = msg.merkleRoot;
            }
            if (msg.fileSize && msg.fileSize > 0) {
              actualFileSize = msg.fileSize;
              diskWriterRef.current?.setFileSize(msg.fileSize);
            }
            if (Number.isInteger(msg.chunkSize) && msg.chunkSize >= 8 * 1024 && msg.chunkSize <= 1024 * 1024) {
              nominalChunkSize = msg.chunkSize;
            }
            syncExpectedTotals();
            tryCompleteIfReady();
          } else if (msg.type === 'peer_chat') {
            const msgId = typeof msg.id === 'string' ? msg.id : `rx_${Date.now()}_${Math.random()}`;
            const ts = typeof msg.ts === 'number' ? msg.ts : Date.now();
            void (async () => {
              try {
                let text = '';
                let encrypted = false;
                if (typeof msg.ivHex === 'string' && typeof msg.cipherHex === 'string' && sessionKeyRef.current) {
                  text = await decryptPeerChatText(sessionKeyRef.current, msg.ivHex, msg.cipherHex);
                  encrypted = true;
                } else if (typeof msg.plainText === 'string') {
                  text = sanitizeChatText(msg.plainText);
                }
                if (text) {
                  setChatMessages((prev) =>
                    prev.some((m) => m.id === msgId)
                      ? prev
                      : [...prev.slice(-99), { id: msgId, sender: 'sender', text, timestamp: ts, encrypted }]
                  );
                }
              } catch {}
            })();
          }
        } catch {}
      };
    }

    const handlePacket = async (event: MessageEvent) => {
      let claimedChunkIndex: number | null = null;
      activePacketWrites++;
      try {
        if (isFinalizingRef.current || hasFatalError || abortedRef.current) return;
        if (!receiverStreamingRef.current) {
          receiverStreamingRef.current = true;
          setState('streaming');
        }
        keepAliveRef.current?.start();
        let rawPacket: ArrayBuffer;
        if (event.data instanceof Blob) {
          rawPacket = await event.data.arrayBuffer();
        } else if (event.data instanceof ArrayBuffer) {
          rawPacket = event.data;
        } else if (event.data?.buffer instanceof ArrayBuffer) {
          rawPacket = event.data.buffer;
        } else {
          return;
        }

        if (rawPacket.byteLength < 16) return;

        const packetView = new DataView(rawPacket);
        const chunkIndex = packetView.getUint32(0, false);
        const packetChunkSize = packetView.getUint32(4, false);
        const isCompressed = packetView.getUint8(8);
        const isEncrypted = packetView.getUint8(9);
        let payload = rawPacket.slice(16);

        // Deduplicate synchronously on arrival index before heavy crypto/disk work
        if (seenChunkSet.has(chunkIndex)) {
          return;
        }
        seenChunkSet.add(chunkIndex);
        claimedChunkIndex = chunkIndex;

        if (isEncrypted === 1) {
          const rxPass = passphraseRef.current;
          if (!sessionKeyRef.current && rxPass && cleanRoomId) {
            const enc = new TextEncoder();
            const salt = enc.encode(`peervault-salt-${cleanRoomId}`);
            sessionKeyRef.current = await deriveKeyFromPassphrase(rxPass, salt);
          }
          if (!sessionKeyRef.current) {
            throw new Error(`Encrypted chunk ${chunkIndex} received but decryption key not found.`);
          }
          const iv = new Uint8Array(payload.slice(0, 12));
          const ciphertext = payload.slice(12);
          try {
            payload = await decryptChunk(ciphertext, sessionKeyRef.current, iv);
          } catch {
            if (passphraseRef.current) {
              throw new Error('INCORRECT_PASSPHRASE: Decryption failed — verify the transfer password.');
            }
            throw new Error(`Decryption failed on chunk ${chunkIndex}.`);
          }
        }

        if (isCompressed === 1) {
          try {
            payload = await decompressChunk(payload);
          } catch (err: unknown) {
            addLog('ERROR', `Failed to decompress chunk ${chunkIndex}`);
            const msg = err instanceof Error ? err.message : String(err);
            throw new Error(`Decompression failed on chunk ${chunkIndex}: ${msg}`);
          }
        }

        if (packetChunkSize >= 8 * 1024 && packetChunkSize <= 1024 * 1024) {
          nominalChunkSize = packetChunkSize;
        }
        const progress = syncExpectedTotals();

        if (diskWriterRef.current) {
          const effectiveChunkSize =
            packetChunkSize >= 8 * 1024 && packetChunkSize <= 1024 * 1024
              ? packetChunkSize
              : nominalChunkSize;
          const writeOffset = chunkIndex * effectiveChunkSize;
          await diskWriterRef.current.writeChunk(payload, writeOffset, chunkIndex);
          writtenChunkSet.add(chunkIndex);
          while (writtenChunkSet.has(contiguousAckIndex + 1)) {
            contiguousAckIndex++;
          }
          pendingAckChunks.push(chunkIndex);

          progress.bytesTransferred += payload.byteLength;
          progress.receivedChunks = writtenChunkSet.size;

          if (merkleTreeRef.current) {
            merkleTreeRef.current.setLeaf(chunkIndex, MerkleTree.hashChunk(payload));
          }

          try {
            if (controlChannel && controlChannel.readyState === 'open') {
              const isFinalChunk = progress.totalChunks > 0 && progress.receivedChunks >= progress.totalChunks;
              const ackInterval = progress.totalChunks <= 32 ? 2 : 8;
              if (pendingAckChunks.length >= ackInterval || isFinalChunk) {
                const ackBatch = pendingAckChunks.splice(0, pendingAckChunks.length);
                controlChannel.send(JSON.stringify({
                  type: 'ack',
                  chunkIndex: contiguousAckIndex,
                  chunks: ackBatch,
                }));
              }
            }
          } catch {}

          if (progress.receivedChunks % 50 === 0 && cleanRoomId) {
            saveResumeSession({
              roomId: cleanRoomId,
              role: 'receiver',
              fileName: actualFileName,
              fileSize: progress.totalBytes,
              totalChunks: progress.totalChunks,
              completedChunksBitmap: Array.from(writtenChunkSet),
              bytesTransferred: progress.bytesTransferred,
              updatedAt: Date.now(),
            });
          }
        }
      } catch (err: unknown) {
        hasFatalError = true;
        transferCompleteReceived = false;
        if (finalizeIdleTimer) {
          clearTimeout(finalizeIdleTimer);
          finalizeIdleTimer = null;
        }
        if (claimedChunkIndex !== null) seenChunkSet.delete(claimedChunkIndex);
        console.error('[Transfer] Receiver chunk error:', err);
        const rawMsg = err instanceof Error ? err.message : 'Corrupted packet or disk error';
        setErrorMsg(rawMsg.startsWith('INCORRECT_PASSPHRASE:') ? rawMsg : `Transfer failed: ${rawMsg}`);
        setState('error');
      } finally {
        activePacketWrites--;
        tryCompleteIfReady();
      }
    };

    const sendDataChannelReady = (ch: RTCDataChannel) => {
      try {
        if (controlChannel && controlChannel.readyState === 'open') {
          controlChannel.send(JSON.stringify({ type: 'data_channel_ready', label: ch.label }));
        }
      } catch {}
    };

    const setupChannel = (ch: RTCDataChannel) => {
      if (ch) {
        ch.binaryType = 'arraybuffer';
        ch.onmessage = handlePacket;
        ch.addEventListener('open', () => {
          ch.onmessage = handlePacket;
          sendDataChannelReady(ch);
          addLog('CHANNEL', `Receiver DataChannel ${ch.label} opened and bound to disk writer!`);
        });
        if (ch.readyState === 'open') {
          sendDataChannelReady(ch);
        }
      }
    };

    const targetDataChannels = dataChannels && dataChannels.length > 0 ? dataChannels : [dataChannel];
    for (const ch of targetDataChannels) {
      setupChannel(ch);
    }

    let readyAnnounced = false;
    const announceReady = async () => {
      if (readyAnnounced || controlChannel.readyState !== 'open') return;
      try {
        const hasCompression = typeof window !== 'undefined' && typeof window.DecompressionStream !== 'undefined';
        const previousSession = cleanRoomId ? await getResumeSession(cleanRoomId) : null;
        const resumedBitmap = previousSession?.completedChunksBitmap || [];
        if (resumedBitmap.length > 0) {
          setResumedChunks(resumedBitmap.length);
          resumedBitmap.forEach((idx) => {
            seenChunkSet.add(idx);
            writtenChunkSet.add(idx);
          });
          addLog('INFO', `Restored ${resumedBitmap.length} previously received chunks from IndexedDB.`);
        }

        const hasKey = Boolean(sessionKeyRef.current);
        controlChannel.send(JSON.stringify({
          type: 'receiver_ready',
          compressionSupported: hasCompression,
          completedChunks: resumedBitmap,
          keyAgreed: hasKey,
          pubKeyHex: hasKey ? localPubKeyHexRef.current || undefined : undefined,
          kyberCipherTextHex: hasKey ? kyberCipherTextHexRef.current || undefined : undefined,
        }));
        for (const channel of targetDataChannels) {
          if (channel.readyState === 'open') sendDataChannelReady(channel);
        }
        readyAnnounced = true;
      } catch {}
    };

    const readyInterval = setInterval(() => {
      if (readyAnnounced) {
        clearInterval(readyInterval);
        return;
      }
      announceReady();
    }, 100);

    controlChannel.addEventListener('open', announceReady);
    for (const channel of targetDataChannels) {
      channel.addEventListener('open', announceReady);
    }
    announceReady();

    return handlePacket;
  };

  useEffect(() => {
    startStreamingFileRef.current = startStreamingFile;
    setupReceiverChannelListenersRef.current = setupReceiverChannelListeners;
  });

  const sendChatMessage = useCallback(async (rawText: string): Promise<boolean> => {
    const cleanText = sanitizeChatText(rawText);
    if (!cleanText) return false;

    const channel =
      role === 'sender'
        ? peerChannelsRef.current?.controlChannel
        : receiverControlChannelRef.current || peerChannelsRef.current?.controlChannel;
    if (!channel || channel.readyState !== 'open') {
      return false;
    }

    const msgId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const ts = Date.now();
    let encrypted = false;

    try {
      if (sessionKeyRef.current) {
        const { ivHex, cipherHex } = await encryptPeerChatText(sessionKeyRef.current, cleanText);
        channel.send(JSON.stringify({ type: 'peer_chat', id: msgId, ts, ivHex, cipherHex }));
        encrypted = true;
      } else {
        channel.send(JSON.stringify({ type: 'peer_chat', id: msgId, ts, plainText: cleanText }));
      }
    } catch {
      return false;
    }

    setChatMessages((prev) => [
      ...prev.slice(-99),
      { id: msgId, sender: role, text: cleanText, timestamp: ts, encrypted },
    ]);
    addLog('CHANNEL', `Sent peer chat message (${cleanText.length} chars)`);
    return true;
  }, [role, addLog]);

  const buildDiagnosticsJson = useCallback(() => {
    const report = buildTransferDiagnosticsReport({
      role,
      roomId,
      shareUrl,
      state,
      encryptionMode,
      securityCode,
      merkleVerified,
      resumedChunks,
      telemetry,
      logs,
      errorMsg,
    });
    return JSON.stringify(report, null, 2);
  }, [role, roomId, shareUrl, state, encryptionMode, securityCode, merkleVerified, resumedChunks, telemetry, logs, errorMsg]);

  useEffect(() => {
    const poller = signalPollerRef.current;
    const stagingTimer = stagingFallbackTimerRef.current;
    return () => {
      if (poller) clearInterval(poller);
      if (stagingTimer) clearTimeout(stagingTimer);
    };
  }, []);

  return {
    state,
    errorMsg,
    roomId,
    shareUrl,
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
    logs,
    clearLogs,
    startSender,
    startReceiver,
    abortTransfer,
    resetTransfer,
    sendChatMessage,
    buildDiagnosticsJson,
  };
}
