/**
 * PeerVault Multi-Channel Signaling Engine
 *
 * Cross-device signaling uses a layered approach for maximum reliability:
 *
 * Layer 1 — Same-device (< 0.1 ms): BroadcastChannel
 * Layer 2 — Same-device cross-tab (< 1 ms): localStorage storage events
 * Layer 3 — Cross-device real-time: Multi-Relay Nostr Mesh
 *            - Offers and answers: Kind 30078 (Parameterized Replaceable Events)
 *              Relays store the latest offer/answer per room, so late joiners
 *              receive the payload immediately upon subscription.
 *            - ICE candidates and heartbeats: Kind 20000 (Ephemeral Pub/Sub)
 *              Broadcast in real-time without overwriting offer/answer.
 *
 * Relay selection: High-uptime, globally distributed, zero-registration nodes.
 */

import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';

const NOSTR_RELAYS = [
  'wss://nos.lol',
  'wss://nostr.mom',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
];

const ACTIONS = [
  'submit_offer',
  'peer_joined',
  'submit_answer',
  'submit_sender_candidate',
  'submit_receiver_candidate',
  'ready',
  'msg',
];

export interface SignalingEnvelope {
  action?: string;
  roomId?: string;
  ts?: number;
  [key: string]: unknown;
}

export class WebSocketSignaler {
  private sockets: { ws: WebSocket; url: string }[] = [];
  private bc: BroadcastChannel | null = null;
  private roomId: string;
  private roomTag: string;
  private onMessageCallback: (data: SignalingEnvelope) => void;
  private isClosed: boolean = false;
  private storageHandler: ((e: StorageEvent) => void) | null = null;
  private relayAttempts = new Map<string, number>();

  // Replaceable state frames (offer / answer / peer_joined) kept separately so ICE bursts never evict them
  private latestReplaceableFrames = new Map<string, string>();
  private pendingCandidateFrames: string[] = [];

  // Ephemeral Schnorr keypair — generated fresh each session
  private privKey: Uint8Array;
  private pubKeyHex: string;

  constructor(roomId: string, onMessage: (data: SignalingEnvelope) => void) {
    this.roomId = roomId.replace(/[^a-zA-Z0-9_-]/g, '');
    this.roomTag = `pv_${this.roomId}`;
    this.onMessageCallback = onMessage;

    this.privKey = new Uint8Array(32);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(this.privKey);
    } else {
      for (let i = 0; i < 32; i++) this.privKey[i] = Math.floor(Math.random() * 256);
    }
    const pubBytes = schnorr.getPublicKey(this.privKey);
    this.pubKeyHex = Array.from(pubBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  public connect(): void {
    if (this.isClosed) return;

    // Layer 1: BroadcastChannel (same-device instant)
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.bc = new BroadcastChannel(`pv_sig_bc_${this.roomId}`);
        this.bc.onmessage = (event) => {
          if (event.data?.roomId === this.roomId) {
            this.onMessageCallback(event.data);
          }
        };
      } catch {}
    }

    // Layer 2: localStorage storage events (same-device cross-tab)
    if (typeof window !== 'undefined') {
      this.storageHandler = (event: StorageEvent) => {
        if (event.key === `pv_sig_evt_${this.roomId}` && event.newValue) {
          try {
            const data = JSON.parse(event.newValue);
            if (data?.roomId === this.roomId) this.onMessageCallback(data);
          } catch {}
        }
      };
      window.addEventListener('storage', this.storageHandler);
    }

    // Layer 3: Nostr relays (cross-device, cross-network)
    for (const url of NOSTR_RELAYS) {
      this.connectToRelay(url);
    }
  }

  private connectToRelay(url: string): void {
    if (this.isClosed) return;
    const attempt = this.relayAttempts.get(url) || 0;

    try {
      const ws = new WebSocket(url);
      const entry = { ws, url };
      this.sockets.push(entry);

      ws.onopen = () => {
        this.relayAttempts.set(url, 0);

        // Subscribe to ALL matching room tags and action sub-tags
        const dTags = [
          this.roomTag,
          ...ACTIONS.map((a) => `${this.roomTag}_${a}`),
        ];

        try {
          const subId = `pv_${this.roomId.substring(0, 10)}`;
          // Subscribe via both #d (stored 30078 offer/answer) and #t (live 20000 ICE candidates)
          ws.send(
            JSON.stringify([
              'REQ',
              subId,
              {
                kinds: [30078],
                '#d': dTags,
                limit: 20,
              },
              {
                kinds: [20000, 30078],
                '#t': [this.roomTag],
                limit: 50,
              },
            ])
          );
        } catch {}

        // Flush replaceable state first, then recent candidate frames
        for (const frame of this.latestReplaceableFrames.values()) {
          try {
            ws.send(frame);
          } catch {}
        }
        for (const frame of this.pendingCandidateFrames) {
          try {
            ws.send(frame);
          } catch {}
        }
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data);
          // NIP-01: ["EVENT", <sub_id>, <event_object>]
          if (Array.isArray(parsed) && parsed[0] === 'EVENT' && parsed[2]?.content) {
            const ev = parsed[2];
            // Ignore our own broadcasts
            if (ev.pubkey === this.pubKeyHex) return;
            const payload = JSON.parse(ev.content);
            if (payload && (payload.roomId === this.roomId || !payload.roomId)) {
              this.onMessageCallback(payload);
            }
          }
        } catch {}
      };

      ws.onerror = () => {};

      ws.onclose = () => {
        const idx = this.sockets.indexOf(entry);
        if (idx >= 0) this.sockets.splice(idx, 1);

        // Exponential backoff reconnect
        if (!this.isClosed && attempt < 8) {
          const delay = Math.min(20000, 1000 * Math.pow(1.5, attempt));
          this.relayAttempts.set(url, attempt + 1);
          setTimeout(() => this.connectToRelay(url), delay);
        }
      };
    } catch {}
  }

  public send(payload: SignalingEnvelope): void {
    const fullMessage = { roomId: this.roomId, ...payload, ts: Date.now() };

    // Layer 1: BroadcastChannel
    if (this.bc) {
      try {
        this.bc.postMessage(fullMessage);
      } catch {}
    }

    // Layer 2: localStorage
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(`pv_sig_evt_${this.roomId}`, JSON.stringify(fullMessage));
      } catch {}
    }

    // Layer 3: Nostr Mesh
    try {
      const content = JSON.stringify(fullMessage);
      const createdAt = Math.floor(Date.now() / 1000);
      const actionTag = (payload.action || 'msg').substring(0, 32);
      const dTag = `${this.roomTag}_${actionTag}`;

      // Single valid NIP-33 'd' identifier + indexed 't' room tag for all relays
      const tags = [
        ['d', dTag],
        ['t', this.roomTag],
      ];

      // Offer, answer, and peer_joined use kind 30078 (stored by relays for late joiners)
      const isReplaceable =
        actionTag === 'submit_offer' ||
        actionTag === 'submit_answer' ||
        actionTag === 'peer_joined';
      const kind = isReplaceable ? 30078 : 20000;

      const serialized = JSON.stringify([0, this.pubKeyHex, createdAt, kind, tags, content]);
      const idBytes = sha256(new TextEncoder().encode(serialized));
      const id = Array.from(idBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const sigBytes = schnorr.sign(idBytes, this.privKey);
      const sig = Array.from(sigBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

      const event = { id, pubkey: this.pubKeyHex, created_at: createdAt, kind, tags, content, sig };
      const frame = JSON.stringify(['EVENT', event]);

      if (isReplaceable) {
        this.latestReplaceableFrames.set(actionTag, frame);
      } else {
        this.pendingCandidateFrames.push(frame);
        if (this.pendingCandidateFrames.length > 24) {
          this.pendingCandidateFrames.shift();
        }
      }

      for (const { ws } of this.sockets) {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(frame);
          } catch {}
        }
      }
    } catch (err) {
      console.warn('[Signaler] Failed to sign Nostr frame:', err);
    }
  }

  public close(): void {
    this.isClosed = true;
    this.latestReplaceableFrames.clear();
    this.pendingCandidateFrames = [];
    if (this.bc) {
      try {
        this.bc.close();
      } catch {}
      this.bc = null;
    }
    if (this.storageHandler && typeof window !== 'undefined') {
      window.removeEventListener('storage', this.storageHandler);
      this.storageHandler = null;
    }
    for (const { ws } of this.sockets) {
      try {
        ws.close();
      } catch {}
    }
    this.sockets = [];
  }
}
