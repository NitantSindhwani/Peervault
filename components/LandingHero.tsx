'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CheckCircle,
  FileVideo,
  FileArchive,
  ArrowsClockwise,
  Play,
} from '@phosphor-icons/react';
import { motion, useReducedMotion } from 'motion/react';
import { soundEngine } from '@/lib/audio/sound-engine';

export function LandingHero() {
  const reduce = useReducedMotion();
  const [transferState, setTransferState] = useState<'idle' | 'transferring' | 'completed'>('idle');
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState('');
  const [progress, setProgress] = useState(0);
  const [speedMbps, setSpeedMbps] = useState(0);

  const startSimulation = (name: string, size: string) => {
    if (transferState === 'transferring') return;
    soundEngine.playHoverClick();
    setFileName(name);
    setFileSize(size);
    setProgress(0);
    setSpeedMbps(0);
    setTransferState('transferring');
  };

  useEffect(() => {
    if (transferState !== 'transferring') return;
    const interval = setInterval(() => {
      setProgress((prev) => {
        const next = prev + Math.floor(Math.random() * 10) + 6;
        setSpeedMbps(Math.floor(840 + Math.sin(Date.now() / 180) * 120));
        if (next >= 100) {
          clearInterval(interval);
          setTransferState('completed');
          soundEngine.playCompletionChime();
          return 100;
        }
        return next;
      });
    }, 140);
    return () => clearInterval(interval);
  }, [transferState]);

  return (
    <section className="relative pt-10 pb-16 sm:pt-14 sm:pb-24 border-b border-[var(--border-color)] overflow-hidden studio-atmosphere bg-grid-pattern">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          
          {/* Left Column: Swiss Typography + Clean Specification Strip */}
          <motion.div
            initial={reduce ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-6 space-y-7"
          >
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--accent)] font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
              <span>Direct P2P Binary Engine</span>
            </div>

            <div className="space-y-4">
              <h1 className="text-4xl sm:text-5xl lg:text-[3.5rem] font-bold tracking-tight leading-[1.04] text-[var(--text-primary)] font-display">
                Send Any File.
                <br />
                <span className="text-[var(--text-secondary)]">Zero Cloud Servers.</span>
              </h1>

              <p className="text-base text-[var(--text-secondary)] leading-relaxed max-w-[44ch]">
                Encrypted on your device and streamed browser-to-browser over parallel WebRTC channels. No accounts, no limits, no server copies.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <Link
                href="/send"
                className="px-6 py-3.5 rounded-lg bg-[var(--accent)] text-[#0B0B0D] text-sm font-semibold hover:opacity-95 active:scale-[0.98] shadow-[0_0_28px_rgba(255,84,36,0.28)] transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>Start Transfer</span>
                <ArrowRight className="w-4 h-4" weight="bold" />
              </Link>

              <a
                href="#architecture"
                className="px-5 py-3.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] text-sm font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <span>Inspect Architecture</span>
              </a>
            </div>

            {/* Clean Architectural Metrics Strip */}
            <div className="grid grid-cols-3 gap-4 pt-4 border-t border-[var(--border-color)] font-mono text-xs max-w-md">
              <div>
                <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">Key Exchange</span>
                <span className="text-[var(--text-primary)] font-semibold">ECDH + ML-KEM</span>
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">Verification</span>
                <span className="text-[var(--text-primary)] font-semibold">BLAKE3 Merkle</span>
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">Stream Ceiling</span>
                <span className="text-[var(--success)] font-semibold">No Size Limit</span>
              </div>
            </div>
          </motion.div>

          {/* Right Column: Unified Hardware Studio Conduit Deck */}
          <motion.div
            initial={reduce ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-6"
          >
            <div className="hardware-deck rounded-xl overflow-hidden">
              {/* Optical Hardware Viewport Header */}
              <div className="relative h-56 sm:h-64 bg-[var(--bg-inset)] border-b border-[var(--border-color)] overflow-hidden">
                <img
                  src="/images/hero-signal.jpg"
                  alt="Anodized optical conduit channeling direct peer-to-peer data"
                  className="w-full h-full object-cover block opacity-90"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[var(--bg-surface)] via-[var(--bg-surface)]/25 to-transparent pointer-events-none" />
              </div>

              {/* Integrated Interactive Conduit Readout */}
              <div className="p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
                  <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--text-primary)] font-semibold">
                    <span className="w-2 h-2 rounded-full bg-[var(--success)]" />
                    <span>CONDUIT SIMULATOR</span>
                  </div>
                  <span className="font-mono text-[11px] text-[var(--accent)] tabular-nums font-semibold">
                    {transferState === 'idle'
                      ? 'READY · SELECT PAYLOAD'
                      : transferState === 'transferring'
                      ? `${speedMbps} Mbps`
                      : 'BLAKE3 VERIFIED'}
                  </span>
                </div>

                {transferState === 'idle' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => startSimulation('studio_master_4k.webm', '1.4 GB')}
                      className="interactive-dropzone p-3.5 rounded-lg flex items-center justify-between gap-3 text-left cursor-pointer group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <FileVideo className="w-5 h-5 text-[var(--accent)] shrink-0" weight="bold" />
                        <div className="min-w-0">
                          <span className="text-xs font-medium text-[var(--text-primary)] block truncate">
                            studio_master_4k.webm
                          </span>
                          <span className="font-mono text-[11px] text-[var(--text-secondary)]">1.4 GB</span>
                        </div>
                      </div>
                      <Play className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0" weight="fill" />
                    </button>

                    <button
                      type="button"
                      onClick={() => startSimulation('raw_project_bundle.zip', '18.2 GB')}
                      className="interactive-dropzone p-3.5 rounded-lg flex items-center justify-between gap-3 text-left cursor-pointer group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <FileArchive className="w-5 h-5 text-[var(--accent)] shrink-0" weight="bold" />
                        <div className="min-w-0">
                          <span className="text-xs font-medium text-[var(--text-primary)] block truncate">
                            raw_project_bundle.zip
                          </span>
                          <span className="font-mono text-[11px] text-[var(--text-secondary)]">18.2 GB</span>
                        </div>
                      </div>
                      <Play className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0" weight="fill" />
                    </button>
                  </div>
                )}

                {transferState === 'transferring' && (
                  <div className="space-y-3 py-1">
                    <div className="flex items-center justify-between font-mono text-xs">
                      <span className="text-[var(--text-primary)] truncate">{fileName}</span>
                      <span className="text-[var(--accent)] font-semibold tabular-nums">{progress}%</span>
                    </div>
                    <div className="w-full h-2 bg-[var(--bg-inset)] border border-[var(--border-color)] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[var(--accent)] transition-all duration-150"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <div className="flex justify-between font-mono text-[11px] text-[var(--text-secondary)]">
                      <span>AES-256-GCM · 4 SCTP Lanes</span>
                      <span>{fileSize}</span>
                    </div>
                  </div>
                )}

                {transferState === 'completed' && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-1">
                    <div className="flex items-center gap-2.5 text-xs">
                      <CheckCircle className="w-5 h-5 text-[var(--success)] shrink-0" weight="fill" />
                      <div>
                        <span className="text-[var(--text-primary)] font-semibold block">
                          {fileName} ({fileSize}) verified
                        </span>
                        <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                          BLAKE3 checksum matched · 0.0s cloud wait
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTransferState('idle')}
                      className="px-3 py-1.5 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <ArrowsClockwise className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </motion.div>

        </div>
      </div>
    </section>
  );
}
