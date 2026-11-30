/**
 * Hardened PeerVault Multi-Channel WebRTC Factory
 * 
 * Sets up 3 dedicated RTCDataChannels per peer connection:
 * - Control channel: ordered, reliable ACKs & BBR pacing pings
 * - Data channel: unordered, maxPacketLifeTime for high throughput payload
 * - Telemetry channel: ordered, 500ms real-time metric stream
 */

export interface PeerConnectionConfig {
  iceServers?: RTCIceServer[];
  channelCount?: number;
}

export interface PeerChannels {
  pc: RTCPeerConnection;
  controlChannel: RTCDataChannel;
  dataChannel: RTCDataChannel;
  dataChannels?: RTCDataChannel[];
  telemetryChannel: RTCDataChannel;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.services.mozilla.com:3478' },
];

let cachedRuntimeIceServers: RTCIceServer[] | null = null;
let icePrefetchPromise: Promise<RTCIceServer[]> | null = null;

/**
 * Pre-warm runtime ICE server configuration (STUN + optional server-provisioned TURN).
 * Falls back to DEFAULT_ICE_SERVERS synchronously if offline or unconfigured.
 */
export async function prefetchRuntimeIceServers(timeoutMs = 500): Promise<RTCIceServer[]> {
  if (cachedRuntimeIceServers) return cachedRuntimeIceServers;
  if (typeof window === 'undefined') return DEFAULT_ICE_SERVERS;
  if (icePrefetchPromise) return icePrefetchPromise;

  icePrefetchPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch('/api/ice', { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as { iceServers?: RTCIceServer[] };
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          cachedRuntimeIceServers = data.iceServers;
          return cachedRuntimeIceServers;
        }
      }
    } catch {}
    return DEFAULT_ICE_SERVERS;
  })().finally(() => {
    icePrefetchPromise = null;
  });

  return icePrefetchPromise;
}

export function getCachedIceServers(override?: RTCIceServer[]): RTCIceServer[] {
  return override || cachedRuntimeIceServers || DEFAULT_ICE_SERVERS;
}

/**
 * Create a fully configured multi-channel RTCPeerConnection for sender
 */
export function createSenderPeerConnection(config?: PeerConnectionConfig): PeerChannels {
  const pc = new RTCPeerConnection({
    iceServers: getCachedIceServers(config?.iceServers),
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
    iceCandidatePoolSize: 4,
  });

  // Channel 0: Control (ordered, reliable)
  const controlChannel = pc.createDataChannel('control', {
    ordered: true,
  });
  controlChannel.binaryType = 'arraybuffer';

  // Parallel unordered DataChannels capped at 4 lanes so aggregate SCTP buffering
  // never saturates mobile or Chromium 16 MiB process queues during large video sends.
  const numChannels = config?.channelCount || (typeof window !== 'undefined' ? Math.min(4, Math.max(2, Math.floor((navigator.hardwareConcurrency || 4) / 2))) : 2);
  const dataChannels: RTCDataChannel[] = [];

  for (let i = 0; i < numChannels; i++) {
    const ch = pc.createDataChannel(`data_${i}`, { ordered: false });
    ch.binaryType = 'arraybuffer';
    dataChannels.push(ch);
  }

  // Channel: Telemetry (ordered, reliable metrics)
  const telemetryChannel = pc.createDataChannel('telemetry', {
    ordered: true,
  });
  telemetryChannel.binaryType = 'arraybuffer';

  return {
    pc,
    controlChannel,
    dataChannel: dataChannels[0],
    dataChannels,
    telemetryChannel,
  };
}

/**
 * Create RTCPeerConnection for receiver (listens for incoming data channels)
 */
export function createReceiverPeerConnection(
  config?: PeerConnectionConfig,
  onChannelsReady?: (channels: Partial<PeerChannels>) => void,
  onDataChannelAdded?: (channel: RTCDataChannel) => void
): { pc: RTCPeerConnection } {
  const pc = new RTCPeerConnection({
    iceServers: getCachedIceServers(config?.iceServers),
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
    iceCandidatePoolSize: 4,
  });

  const channels: Partial<PeerChannels> = { pc, dataChannels: [] };
  let fired = false;

  pc.ondatachannel = (event: RTCDataChannelEvent) => {
    const channel = event.channel;
    channel.binaryType = 'arraybuffer';

    if (channel.label === 'control') {
      channels.controlChannel = channel;
    } else if (channel.label.startsWith('data')) {
      if (!channels.dataChannel) channels.dataChannel = channel;
      channels.dataChannels = channels.dataChannels || [];
      if (!channels.dataChannels.includes(channel)) {
        channels.dataChannels.push(channel);
      }
      if (onDataChannelAdded) {
        onDataChannelAdded(channel);
      }
    } else if (channel.label === 'telemetry') {
      channels.telemetryChannel = channel;
    }

    const checkReady = () => {
      if (
        channels.controlChannel &&
        channels.dataChannel &&
        (channels.controlChannel.readyState === 'open' || channels.controlChannel.readyState === 'connecting') &&
        (channels.dataChannel.readyState === 'open' || channels.dataChannel.readyState === 'connecting') &&
        !fired
      ) {
        fired = true;
        if (onChannelsReady) {
          onChannelsReady(channels);
        }
      }
    };

    channel.onopen = checkReady;
    checkReady();

    let attempts = 0;
    const readyPoller = setInterval(() => {
      attempts++;
      if (fired || attempts > 200 || pc.connectionState === 'closed' || pc.connectionState === 'failed') {
        clearInterval(readyPoller);
        return;
      }
      checkReady();
    }, 50);
  };

  return { pc };
}

/**
 * Waits briefly for ICE gathering to embed at least one local candidate (plus a short grace
 * window for server-reflexive candidates) before serializing an SDP offer/answer.
 */
export function waitForInitialIceGathering(pc: RTCPeerConnection, maxWaitMs = 750): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const done = () => {
      if (settled) return;
      settled = true;
      if (graceTimer) clearTimeout(graceTimer);
      clearTimeout(maxTimer);
      pc.removeEventListener('icegatheringstatechange', onStateChange);
      pc.removeEventListener('icecandidate', onCandidate);
      resolve();
    };
    const onStateChange = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const onCandidate = (ev: RTCPeerConnectionIceEvent) => {
      if (ev.candidate && !graceTimer) {
        graceTimer = setTimeout(done, 120);
      }
    };
    const maxTimer = setTimeout(done, maxWaitMs);
    pc.addEventListener('icegatheringstatechange', onStateChange);
    pc.addEventListener('icecandidate', onCandidate);
  });
}

/**
 * Helper to inspect current selected candidate pair type (Host vs Reflected vs Relay)
 */
export async function getSelectedCandidatePairType(pc: RTCPeerConnection): Promise<'direct_host' | 'stun_reflected' | 'turn_relay' | 'unknown'> {
  try {
    const stats = await pc.getStats();
    let selectedPair: RTCIceCandidatePairStats | null = null;

    stats.forEach((report) => {
      if (report.type === 'transport' && (report as RTCTransportStats).selectedCandidatePairId) {
        const pair = stats.get((report as RTCTransportStats).selectedCandidatePairId!);
        if (pair) selectedPair = pair as RTCIceCandidatePairStats;
      }
    });

    if (!selectedPair) {
      stats.forEach((report) => {
        const pairReport = report as RTCIceCandidatePairStats;
        if (pairReport.type === 'candidate-pair' && pairReport.state === 'succeeded' && pairReport.nominated) {
          selectedPair = pairReport;
        }
      });
    }

    if (selectedPair) {
      const pair = selectedPair as RTCIceCandidatePairStats;
      const localCand = pair.localCandidateId ? (stats.get(pair.localCandidateId) as { candidateType?: string } | undefined) : undefined;
      const remoteCand = pair.remoteCandidateId ? (stats.get(pair.remoteCandidateId) as { candidateType?: string } | undefined) : undefined;

      if (localCand && remoteCand) {
        if (localCand.candidateType === 'relay' || remoteCand.candidateType === 'relay') {
          return 'turn_relay';
        }
        if (localCand.candidateType === 'srflx' || remoteCand.candidateType === 'srflx') {
          return 'stun_reflected';
        }
        if (localCand.candidateType === 'host' && remoteCand.candidateType === 'host') {
          return 'direct_host';
        }
      }
    }

    return 'unknown';
  } catch {
    return 'unknown';
  }
}
