'use client';

import {
  ChartLineUp,
  Cpu,
  ArrowsClockwise,
  Key,
  Lightning,
  HardDrive,
} from '@phosphor-icons/react';

export function BentoGrid() {
  return (
    <section id="capabilities" className="py-20 bg-[var(--bg-main)] border-b border-[var(--border-color)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        
        {/* Clean Header (Zero repetitive pill/eyebrow above) */}
        <div className="max-w-2xl space-y-3">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] font-display">
            Engineered for Direct Wire Speed
          </h2>
          <p className="text-base text-[var(--text-secondary)] leading-relaxed">
            Every transfer is chunked, hashed with BLAKE3, encrypted in WebCrypto, and streamed across parallel browser channels without touching cloud storage.
          </p>
        </div>

        {/* Asymmetric Architectural Bento Grid — Hardware Cutaway + Telemetry Spec + Minimal Pillars */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          
          {/* Featured Hardware + Multi-Lane Pipe Cell (7 cols) */}
          <div className="lg:col-span-7 hardware-deck rounded-xl overflow-hidden flex flex-col justify-between">
            <div className="relative h-56 sm:h-64 overflow-hidden bg-[var(--bg-inset)] border-b border-[var(--border-color)]">
              <img
                src="/images/mesh-node.jpg"
                alt="Machined carbon network appliance with parallel fiber channels"
                className="w-full h-full object-cover block"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[var(--bg-surface)] via-transparent to-transparent pointer-events-none" />
            </div>
            <div className="p-6 sm:p-7 space-y-3">
              <div className="flex items-center justify-between">
                <Lightning className="w-5 h-5 text-[var(--accent)]" weight="bold" />
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-secondary)]">
                  4 SCTP LANES · 65,408 B MTU
                </span>
              </div>
              <h3 className="text-xl font-bold text-[var(--text-primary)] font-display">
                Parallel Unordered Data Lanes
              </h3>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                Stripes 64 KB payloads simultaneously across parallel WebRTC channels with selective acknowledgment and aggregate queue pacing so mobile and desktop browsers stay saturated without SCTP overflow.
              </p>
            </div>
          </div>

          {/* Recessed Spec Readout Cell (5 cols) */}
          <div className="lg:col-span-5 hardware-inset rounded-xl p-6 sm:p-7 flex flex-col justify-between space-y-8">
            <div className="space-y-4">
              <ChartLineUp className="w-5 h-5 text-[var(--accent)]" weight="bold" />
              <h3 className="text-xl font-bold text-[var(--text-primary)] font-display">
                Dynamic BBR Pacing
              </h3>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                Measures round-trip latency continuously over control frames and bounds SCTP buffer depth so large 4K videos saturate LAN and WAN links cleanly without choking memory.
              </p>
            </div>

            <div className="border-t border-[var(--border-color)] pt-5 grid grid-cols-2 gap-4 font-mono text-xs">
              <div>
                <span className="text-[var(--text-muted)] block">Packet MTU</span>
                <span className="text-[var(--text-primary)] font-semibold tabular-nums">65,408 B</span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">Stream Cap</span>
                <span className="text-[var(--text-primary)] font-semibold tabular-nums">No Limit</span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">OPFS Threshold</span>
                <span className="text-[var(--text-primary)] font-semibold tabular-nums">&gt; 128 MB</span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">RAM Footprint</span>
                <span className="text-[var(--success)] font-semibold tabular-nums">&lt; 128 MB</span>
              </div>
            </div>
          </div>

          {/* Bottom Row: 4 Complementary Technical Pillars (3 cols each cleanly divided) */}
          <div className="lg:col-span-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[var(--border-color)] rounded-lg bg-[var(--bg-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-color)]">
            
            <div className="p-6 space-y-3">
              <Cpu className="w-5 h-5 text-[var(--accent)]" weight="bold" />
              <h3 className="text-base font-bold text-[var(--text-primary)] font-display">
                Native WebCrypto
              </h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Hardware-accelerated AES-256-GCM encryption runs per chunk before frames leave your browser.
              </p>
            </div>

            <div className="p-6 space-y-3">
              <ArrowsClockwise className="w-5 h-5 text-[var(--accent)]" weight="bold" />
              <h3 className="text-base font-bold text-[var(--text-primary)] font-display">
                Chunk Bitmap Resume
              </h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Tracks written indices locally in IndexedDB to fast-forward interrupted streams without restarting.
              </p>
            </div>

            <div className="p-6 space-y-3">
              <Key className="w-5 h-5 text-[var(--accent)]" weight="bold" />
              <h3 className="text-base font-bold text-[var(--text-primary)] font-display">
                Passphrase Vault Lock
              </h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Derives per-room PBKDF2-SHA256 symmetric keys locally so neither relay nor signaling can inspect bytes.
              </p>
            </div>

            <div className="p-6 space-y-3">
              <HardDrive className="w-5 h-5 text-[var(--accent)]" weight="bold" />
              <h3 className="text-base font-bold text-[var(--text-primary)] font-display">
                OPFS & Direct Disk I/O
              </h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Streams large video archives straight to Origin Private File System with instant inline browser playback.
              </p>
            </div>

          </div>

        </div>
      </div>
    </section>
  );
}
