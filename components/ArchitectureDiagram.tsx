'use client';

import { useState } from 'react';
import {
  FileArrowUp,
  ShareNetwork,
  DownloadSimple,
  CheckCircle,
} from '@phosphor-icons/react';

export function ArchitectureDiagram() {
  const [activeStep, setActiveStep] = useState<number>(1);

  const steps = [
    {
      step: 1,
      icon: <FileArrowUp className="w-5 h-5 text-[var(--accent)]" weight="bold" />,
      title: 'Select Files or Directories',
      subtitle: 'Stage Locally Without Upload',
      desc: 'Choose single 4K videos, loose files, or entire folder hierarchies. PeerVault compresses signaling state straight into an encrypted hash link while keeping every byte on your disk.',
      codeLabel: 'SIGNAL HASH',
      codeLine: 'offerPayload -> gzip(SDP + metadata + pubKey) -> URL#offer=...',
      tips: [
        'Instant local video preview & byte size check before sending',
        'Multi-file zero-wait STORE packaging or DEFLATE archive',
        'Optional room expiration (1h to 72h) and download cap',
      ],
    },
    {
      step: 2,
      icon: <ShareNetwork className="w-5 h-5 text-[var(--accent)]" weight="bold" />,
      title: 'Exchange Link or Pair via QR',
      subtitle: 'Serverless Multi-Relay Handshake',
      desc: 'Send the generated link or let your peer scan the high-contrast QR code. BroadcastChannel, Nostr relays, and fallback signaling negotiate ICE candidates in parallel.',
      codeLabel: 'HANDSHAKE',
      codeLine: 'DTLS 1.3 + SCTP association -> control + data_0..data_11 open',
      tips: [
        'Same-LAN discovery detects local IP automatically on localhost',
        'Works across iOS, Android, macOS, Windows, and Linux browsers',
        'Zero user accounts, zero tracking pixels, zero file indexing',
      ],
    },
    {
      step: 3,
      icon: <DownloadSimple className="w-5 h-5 text-[var(--success)]" weight="bold" />,
      title: 'Stream, Verify & Play Inline',
      subtitle: 'Ordered Disk Reconstruction',
      desc: 'Encrypted chunks stream directly peer-to-peer into OPFS or IndexedDB, assemble in strict chunk index order with MIME preservation, and verify against the computed BLAKE3 root.',
      codeLabel: 'VERIFICATION',
      codeLine: 'writtenChunkSet.size === totalChunks -> DiskWriter.close() -> URL.createObjectURL',
      tips: [
        'Inline Cinema player for MP4, WebM, MOV, MKV, and audio',
        'Supports optional hardware passkey WebAuthn delivery proof',
        'One-click export of verified local copy to device storage',
      ],
    },
  ];

  const current = steps.find((s) => s.step === activeStep) || steps[0];

  return (
    <section id="architecture" className="py-20 bg-[var(--bg-inset)] border-b border-[var(--border-color)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        
        <div className="space-y-3 max-w-2xl">
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--accent)] font-semibold">
            Protocol Workflow
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] font-display">
            How Direct Streaming Works
          </h2>
          <p className="text-base text-[var(--text-secondary)]">
            Three deterministic stages from disk selection to verified browser playback.
          </p>
        </div>

        {/* Interactive Sequence Console (Left tabs + Right Stage Readout) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          
          {/* Stage Tabs */}
          <div className="lg:col-span-5 flex flex-col gap-3">
            {steps.map((item) => {
              const active = activeStep === item.step;
              return (
                <button
                  key={item.step}
                  type="button"
                  onClick={() => setActiveStep(item.step)}
                  className={`text-left p-5 rounded-lg border transition-colors cursor-pointer flex items-start gap-4 ${
                    active
                      ? 'bg-[var(--bg-surface)] border-[var(--accent)]'
                      : 'bg-[var(--bg-main)] border-[var(--border-color)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <span className={`font-mono text-xs font-semibold pt-0.5 ${active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}>
                    0{item.step}
                  </span>
                  <div className="space-y-1">
                    <div className="text-base font-semibold text-[var(--text-primary)] font-display">
                      {item.title}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {item.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Stage Inspector Panel */}
          <div className="lg:col-span-7 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] p-6 sm:p-8 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] flex items-center justify-center">
                  {current.icon}
                </div>
                <div>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)] block">
                    Stage 0{current.step}
                  </span>
                  <h3 className="text-xl font-bold text-[var(--text-primary)] font-display">
                    {current.title}
                  </h3>
                </div>
              </div>

              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                {current.desc}
              </p>

              <div className="p-3.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs overflow-x-auto">
                <span className="text-[10px] text-[var(--accent)] uppercase tracking-wider block mb-1">
                  {current.codeLabel}
                </span>
                <code className="text-[var(--text-primary)]">{current.codeLine}</code>
              </div>
            </div>

            <div className="border-t border-[var(--border-color)] pt-5 space-y-2.5">
              {current.tips.map((tip) => (
                <div key={tip} className="flex items-center gap-2.5 text-sm text-[var(--text-primary)]">
                  <CheckCircle className="w-4 h-4 text-[var(--success)] shrink-0" weight="fill" />
                  <span>{tip}</span>
                </div>
              ))}
            </div>
          </div>

        </div>
      </div>
    </section>
  );
}
