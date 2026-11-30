import { useState, useEffect, useRef, useCallback } from 'react';
import {
  generateECDHKeyPair,
  deriveSharedSymmetricKey,
  deriveSharedEcdhBits,
  deriveVerificationSAS,
  importPeerPublicKey,
  encryptChunk,
  decryptChunk,
  hexToArrayBuffer,
  arrayBufferToHex,
} from '@/lib/crypto/crypto-engine';
import { createSenderPeerConnection, createReceiverPeerConnection, prefetchRuntimeIceServers } from '@/lib/webrtc/peer-connection';
import { WebSocketSignaler } from '@/lib/webrtc/websocket-signaling';

export function useClipVault(initialPairId?: string) {
  const [pairId, setPairId] = useState<string | null>(initialPairId || null);
  const [content, setContent] = useState<string>('');
  const [status, setStatus] = useState<'idle' | 'pairing' | 'synced' | 'error'>('idle');
  const [securityCode, setSecurityCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const dataChannelRef = useRef<RTCDataChannel | null>(null);
  const sessionKeyRef = useRef<CryptoKey | null>(null);
  const signalPollerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsSignalerRef = useRef<WebSocketSignaler | null>(null);
  const latestContentRef = useRef<string>('');

  const cleanupSession = useCallback(() => {
    if (signalPollerRef.current) {
      clearInterval(signalPollerRef.current);
      signalPollerRef.current = null;
    }
    if (wsSignalerRef.current) {
      try { wsSignalerRef.current.close(); } catch {}
      wsSignalerRef.current = null;
    }
    if (pcRef.current) {
      try { pcRef.current.close(); } catch {}
      pcRef.current = null;
    }
    dataChannelRef.current = null;
    sessionKeyRef.current = null;
  }, []);

  const transmitClipPayload = useCallback(async (text: string) => {
    const ch = dataChannelRef.current;
    if (!ch || ch.readyState !== 'open') return;
    try {
      const textBuffer = new TextEncoder().encode(text).buffer as ArrayBuffer;
      if (sessionKeyRef.current) {
        const { ciphertext, iv } = await encryptChunk(textBuffer, sessionKeyRef.current);
        ch.send(
          JSON.stringify({
            type: 'clip_update',
            encrypted: true,
            payload: Array.from(new Uint8Array(ciphertext)),
            iv: Array.from(iv),
          })
        );
      } else {
        ch.send(
          JSON.stringify({
            type: 'clip_update',
            encrypted: false,
            text,
          })
        );
      }
      setLastSyncedAt(Date.now());
    } catch (err) {
      console.warn('[ClipVault] Send encrypted chunk failed:', err);
    }
  }, []);

  const attachChannelEvents = useCallback((channel: RTCDataChannel) => {
    dataChannelRef.current = channel;
    channel.binaryType = 'arraybuffer';

    const markOpen = () => {
      setStatus('synced');
      setErrorMsg(null);
      if (signalPollerRef.current) {
        clearInterval(signalPollerRef.current);
        signalPollerRef.current = null;
      }
      if (latestContentRef.current) {
        void transmitClipPayload(latestContentRef.current);
      }
    };

    channel.onopen = markOpen;
    if (channel.readyState === 'open') {
      queueMicrotask(markOpen);
    }
    channel.onclose = () => setStatus('idle');
    channel.onerror = () => setStatus('error');

    channel.onmessage = async (event) => {
      try {
        const msg = typeof event.data === 'string' ? JSON.parse(event.data) : null;
        if (msg?.type === 'clip_update') {
          if (msg.encrypted && msg.payload && msg.iv && sessionKeyRef.current) {
            const iv = new Uint8Array(msg.iv);
            const encryptedBuffer = new Uint8Array(msg.payload).buffer as ArrayBuffer;
            const decrypted = await decryptChunk(encryptedBuffer, sessionKeyRef.current, iv);
            const decoded = new TextDecoder().decode(decrypted);
            latestContentRef.current = decoded;
            setContent(decoded);
            setLastSyncedAt(Date.now());
          } else if (!msg.encrypted && typeof msg.text === 'string') {
            latestContentRef.current = msg.text;
            setContent(msg.text);
            setLastSyncedAt(Date.now());
          }
        }
      } catch (e) {
        console.error('[ClipVault] Decryption error:', e);
      }
    };
  }, [transmitClipPayload]);

  const sendClipSignal = useCallback((roomId: string, payload: Record<string, unknown>) => {
    if (wsSignalerRef.current) {
      wsSignalerRef.current.send(payload);
    }
    fetch('/api/signal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, ...payload }),
    }).catch(() => {});
  }, []);

  // ─── SENDER: Start pairing room ──────────────────────────────────────────
  const startPairing = useCallback(async () => {
    cleanupSession();
    setErrorMsg(null);
    setSecurityCode(null);

    try {
      await prefetchRuntimeIceServers(300);
      const newPairId = `clip_${Math.random().toString(36).substring(2, 10)}`;
      setPairId(newPairId);
      setStatus('pairing');

      const keyPair = await generateECDHKeyPair();
      const pubKeyHex = arrayBufferToHex(keyPair.rawPublicKey);
      const hasSubtle =
        typeof window !== 'undefined' &&
        Boolean(window.crypto?.subtle) &&
        Boolean((keyPair.privateKey as unknown as { usages?: string[] }).usages?.includes('deriveBits'));

      const channels = createSenderPeerConnection({ channelCount: 1 });
      pcRef.current = channels.pc;
      attachChannelEvents(channels.controlChannel);

      const pendingReceiverCandidates: RTCIceCandidateInit[] = [];
      let appliedAnswer = false;

      const handleAnswer = async (rawAns: Record<string, unknown> | string) => {
        if (appliedAnswer || channels.pc.remoteDescription) return;
        const ansPayload = typeof rawAns === 'string' ? JSON.parse(rawAns) : rawAns;
        const sdpObj = typeof ansPayload.sdp === 'string' ? JSON.parse(ansPayload.sdp) : ansPayload;
        appliedAnswer = true;
        await channels.pc.setRemoteDescription(new RTCSessionDescription(sdpObj));

        if (
          hasSubtle &&
          typeof ansPayload.pubKeyHex === 'string' &&
          ansPayload.pubKeyHex.length >= 130 &&
          ansPayload.keyAgreed !== false
        ) {
          try {
            const peerPub = await importPeerPublicKey(hexToArrayBuffer(ansPayload.pubKeyHex));
            sessionKeyRef.current = await deriveSharedSymmetricKey(keyPair.privateKey, peerPub, `clip_${newPairId}`);
            const bits = await deriveSharedEcdhBits(keyPair.privateKey, peerPub);
            const sas = await deriveVerificationSAS(newPairId, bits);
            if (sas) setSecurityCode(sas);
          } catch {}
        }

        for (const cand of pendingReceiverCandidates) {
          try { await channels.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
        }
        pendingReceiverCandidates.length = 0;
      };

      const processReceiverCandidate = async (cand: RTCIceCandidateInit) => {
        if (channels.pc.remoteDescription) {
          try { await channels.pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
        } else {
          pendingReceiverCandidates.push(cand);
        }
      };

      const signaler = new WebSocketSignaler(newPairId, async (msg) => {
        if (msg.action === 'submit_answer' && msg.answer) {
          try { await handleAnswer(msg.answer as Record<string, unknown>); } catch {}
        } else if (msg.action === 'submit_receiver_candidate' && msg.candidate) {
          await processReceiverCandidate(msg.candidate as RTCIceCandidateInit);
        }
      });
      signaler.connect();
      wsSignalerRef.current = signaler;

      channels.pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendClipSignal(newPairId, {
            action: 'submit_sender_candidate',
            candidate: event.candidate.toJSON(),
          });
        }
      };

      const offer = await channels.pc.createOffer();
      await channels.pc.setLocalDescription(offer);

      await new Promise<void>((r) => {
        if (channels.pc.iceGatheringState === 'complete') return r();
        const onIce = () => {
          if (channels.pc.iceGatheringState === 'complete') r();
        };
        channels.pc.addEventListener('icegatheringstatechange', onIce);
        setTimeout(r, 400);
      });

      const finalOffer = { pubKeyHex, sdp: JSON.stringify(channels.pc.localDescription || offer) };
      sendClipSignal(newPairId, { action: 'submit_offer', offer: finalOffer });

      signalPollerRef.current = setInterval(async () => {
        try {
          if (!appliedAnswer) {
            sendClipSignal(newPairId, { action: 'submit_offer', offer: finalOffer });
          }
          const res = await fetch(`/api/signal?roomId=${newPairId}`);
          if (!res.ok) return;
          const data = (await res.json()) as {
            answer?: Record<string, unknown> | string;
            receiverCandidates?: RTCIceCandidateInit[];
          };

          if (data.answer && !appliedAnswer) {
            await handleAnswer(data.answer);
          }

          if (data.receiverCandidates && Array.isArray(data.receiverCandidates)) {
            for (const cand of data.receiverCandidates) {
              await processReceiverCandidate(cand);
            }
          }
        } catch {}
      }, 800);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to create pairing room';
      setErrorMsg(message);
      setStatus('error');
    }
  }, [attachChannelEvents, cleanupSession, sendClipSignal]);

  // ─── RECEIVER: Auto-join from URL pairId ──────────────────────────────────
  useEffect(() => {
    if (!initialPairId) return;

    let active = true;
    queueMicrotask(() => {
      if (active) {
        setStatus('pairing');
        setErrorMsg(null);
      }
    });

    async function joinAsReceiver(targetPairId: string) {
      try {
        await prefetchRuntimeIceServers(300);
        const keyPair = await generateECDHKeyPair();
        const myPubKeyHex = arrayBufferToHex(keyPair.rawPublicKey);
        const hasSubtle =
          typeof window !== 'undefined' &&
          Boolean(window.crypto?.subtle) &&
          Boolean((keyPair.privateKey as unknown as { usages?: string[] }).usages?.includes('deriveBits'));

        let resolvedOffer: { pubKeyHex?: string; sdp?: string } | null = null;
        let pc: RTCPeerConnection | null = null;
        const pendingSenderCandidates: RTCIceCandidateInit[] = [];

        const processSenderCandidate = async (cand: RTCIceCandidateInit) => {
          if (pc && pc.remoteDescription) {
            try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
          } else {
            pendingSenderCandidates.push(cand);
          }
        };

        const signaler = new WebSocketSignaler(targetPairId, async (msg) => {
          if (msg.action === 'submit_offer' && msg.offer && !resolvedOffer) {
            resolvedOffer = msg.offer as { pubKeyHex?: string; sdp?: string };
          } else if (msg.action === 'submit_sender_candidate' && msg.candidate) {
            await processSenderCandidate(msg.candidate as RTCIceCandidateInit);
          }
        });
        signaler.connect();
        wsSignalerRef.current = signaler;

        for (let attempt = 0; attempt < 90 && active && !resolvedOffer?.sdp; attempt++) {
          try {
            const res = await fetch(`/api/signal?roomId=${encodeURIComponent(targetPairId)}`);
            if (res.ok) {
              const data = (await res.json()) as {
                offer?: { pubKeyHex?: string; sdp?: string };
                senderCandidates?: RTCIceCandidateInit[];
              };
              if (Array.isArray(data.senderCandidates)) {
                for (const cand of data.senderCandidates) pendingSenderCandidates.push(cand);
              }
              if (data.offer?.sdp) {
                resolvedOffer = data.offer;
                break;
              }
            }
          } catch {}
          await new Promise((r) => setTimeout(r, 350));
        }

        if (!active || !resolvedOffer?.sdp) {
          if (active) {
            setErrorMsg('Pairing session expired or unavailable.');
            setStatus('error');
          }
          return;
        }

        const rxConn = createReceiverPeerConnection({}, (channels) => {
          const ch = channels.controlChannel || channels.dataChannel;
          if (ch) attachChannelEvents(ch);
        });
        pc = rxConn.pc;
        pcRef.current = pc;

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            sendClipSignal(targetPairId, {
              action: 'submit_receiver_candidate',
              candidate: event.candidate.toJSON(),
            });
          }
        };

        const senderOffer = JSON.parse(resolvedOffer.sdp);
        await pc.setRemoteDescription(new RTCSessionDescription(senderOffer));

        for (const cand of pendingSenderCandidates) {
          try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
        }
        pendingSenderCandidates.length = 0;

        let keyAgreed = false;
        if (hasSubtle && resolvedOffer.pubKeyHex && resolvedOffer.pubKeyHex.length >= 130) {
          try {
            const importedSenderKey = await importPeerPublicKey(hexToArrayBuffer(resolvedOffer.pubKeyHex));
            sessionKeyRef.current = await deriveSharedSymmetricKey(keyPair.privateKey, importedSenderKey, `clip_${targetPairId}`);
            const bits = await deriveSharedEcdhBits(keyPair.privateKey, importedSenderKey);
            const sas = await deriveVerificationSAS(targetPairId, bits);
            if (sas) setSecurityCode(sas);
            keyAgreed = true;
          } catch {}
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        await new Promise<void>((r) => {
          if (pc && pc.iceGatheringState === 'complete') return r();
          const onIce = () => {
            if (pc && pc.iceGatheringState === 'complete') r();
          };
          pc?.addEventListener('icegatheringstatechange', onIce);
          setTimeout(r, 400);
        });

        const answerPayload = {
          sdp: JSON.stringify(pc.localDescription || answer),
          pubKeyHex: keyAgreed ? myPubKeyHex : undefined,
          keyAgreed,
        };
        sendClipSignal(targetPairId, { action: 'submit_answer', answer: answerPayload });

        signalPollerRef.current = setInterval(async () => {
          if (!active || !pc || pc.connectionState === 'connected' || pc.connectionState === 'closed') {
            if (signalPollerRef.current) clearInterval(signalPollerRef.current);
            return;
          }
          sendClipSignal(targetPairId, { action: 'submit_answer', answer: answerPayload });
          try {
            const res = await fetch(`/api/signal?roomId=${encodeURIComponent(targetPairId)}`);
            if (res.ok) {
              const data = (await res.json()) as { senderCandidates?: RTCIceCandidateInit[] };
              if (data.senderCandidates) {
                for (const cand of data.senderCandidates) {
                  await processSenderCandidate(cand);
                }
              }
            }
          } catch {}
        }, 1200);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to join pairing room';
        if (active) {
          setErrorMsg(message);
          setStatus('error');
        }
      }
    }

    void joinAsReceiver(initialPairId);

    return () => {
      active = false;
      cleanupSession();
    };
  }, [initialPairId, attachChannelEvents, cleanupSession, sendClipSignal]);

  const sendContent = useCallback(async (text: string) => {
    latestContentRef.current = text;
    setContent(text);
    await transmitClipPayload(text);
  }, [transmitClipPayload]);

  const resetPairing = useCallback(() => {
    cleanupSession();
    setPairId(null);
    setStatus('idle');
    setSecurityCode(null);
    setErrorMsg(null);
  }, [cleanupSession]);

  useEffect(() => {
    return () => {
      cleanupSession();
    };
  }, [cleanupSession]);

  return {
    pairId,
    content,
    status,
    securityCode,
    errorMsg,
    lastSyncedAt,
    startPairing,
    sendContent,
    resetPairing,
  };
}
