/**
 * Hardened PeerVault Application-Level Sliding-Window Backpressure Control
 * 
 * Manages speed mismatches between high-speed network throughput and slower disk I/O
 * write operations to prevent browser memory crashes during 10GB+ transfers.
 */

export interface WindowMetrics {
  windowSize: number;
  unacknowledgedCount: number;
  bufferedAmount: number;
  isPaused: boolean;
}

export class BackpressureController {
  private windowSize: number = 2048; // Large window — ACK-based throttling was the #1 speed bottleneck
  private unacknowledged: Set<number> = new Set();
  private bufferedAmountLowThreshold: number = 2 * 1024 * 1024; // 2MB per channel
  private maxBufferedAmount: number = 8 * 1024 * 1024;  // 8MB per channel (safe across 12 lanes under Chromium SCTP queue cap)
  private minBufferedAmount: number = 2 * 1024 * 1024;   // 2MB

  private isPaused: boolean = false;
  private onPauseStateChange?: (isPaused: boolean) => void;

  constructor(onPauseStateChange?: (isPaused: boolean) => void) {
    this.onPauseStateChange = onPauseStateChange;
  }

  /**
   * Bind data channel bufferedAmountLowThreshold watcher
   */
  public bindDataChannel(dataChannel: RTCDataChannel): void {
    dataChannel.bufferedAmountLowThreshold = this.bufferedAmountLowThreshold;

    dataChannel.onbufferedamountlow = () => {
      if (dataChannel.bufferedAmount <= this.minBufferedAmount) {
        this.setPaused(false);
      }
    };
  }

  /**
   * Check whether sender is allowed to transmit next chunk
   */
  public canSend(dataChannel: RTCDataChannel): boolean {
    if (dataChannel.bufferedAmount >= this.maxBufferedAmount) {
      if (!this.isPaused) this.setPaused(true);
      return false;
    }
    // Application-level window: stop sender from overwhelming slow receiver disk I/O
    if (this.unacknowledged.size >= this.windowSize) {
      if (!this.isPaused) this.setPaused(true);
      return false;
    }

    if (dataChannel.bufferedAmount <= this.minBufferedAmount && this.isPaused && this.unacknowledged.size < this.windowSize) {
      this.setPaused(false);
    }

    return true;
  }

  /**
   * Record a chunk transmission
   */
  public registerSentChunk(chunkIndex: number): void {
    this.unacknowledged.add(chunkIndex);
  }

  /**
   * Process receiver ACK token (supports contiguous watermark + selective out-of-order chunk list)
   */
  public handleAck(contiguousIndex: number, selectiveChunks?: number[]): void {
    if (contiguousIndex >= 0) {
      for (const id of this.unacknowledged) {
        if (id <= contiguousIndex) {
          this.unacknowledged.delete(id);
        }
      }
    }
    if (Array.isArray(selectiveChunks)) {
      for (const idx of selectiveChunks) {
        this.unacknowledged.delete(idx);
      }
    }
    if (this.isPaused && this.unacknowledged.size < this.windowSize / 2) {
      this.setPaused(false);
    }
  }

  /**
   * Dynamic window adjustment based on disk write speeds
   */
  public adjustWindowSize(newSize: number): void {
    this.windowSize = Math.max(256, Math.min(65536, newSize));
  }

  private setPaused(paused: boolean): void {
    if (this.isPaused !== paused) {
      this.isPaused = paused;
      if (this.onPauseStateChange) {
        this.onPauseStateChange(paused);
      }
    }
  }

  public getMetrics(dataChannel?: RTCDataChannel): WindowMetrics {
    return {
      windowSize: this.windowSize,
      unacknowledgedCount: this.unacknowledged.size,
      bufferedAmount: dataChannel ? dataChannel.bufferedAmount : 0,
      isPaused: this.isPaused,
    };
  }
}
