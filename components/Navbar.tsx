'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ShareNetwork,
  Copy,
  ChartLineUp,
  List,
  X,
  SpeakerHigh,
  SpeakerSimpleSlash,
  QrCode,
  ArrowUpRight,
  ShieldCheck,
} from '@phosphor-icons/react';
import { motion, AnimatePresence } from 'motion/react';
import { soundEngine } from '@/lib/audio/sound-engine';
import { QRScannerModal } from '@/components/QRScannerModal';

export function Navbar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  const isActive = (path: string) => pathname === path;

  const navLinks = [
    { href: '/send', label: 'Send', icon: <ShareNetwork className="w-3.5 h-3.5" weight="bold" /> },
    { href: '/clip', label: 'Clipboard', icon: <Copy className="w-3.5 h-3.5" weight="bold" /> },
    { href: '/verify', label: 'Verify', icon: <ShieldCheck className="w-3.5 h-3.5" weight="bold" /> },
    { href: '/dashboard', label: 'Dashboard', icon: <ChartLineUp className="w-3.5 h-3.5" weight="bold" /> },
  ];

  return (
    <>
      <header className="sticky top-0 z-50 bg-[var(--bg-main)]/85 backdrop-blur-xl border-b border-[var(--border-color)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          
          {/* Brand Logo — Clean Swiss Hardware Wordmark */}
          <Link href="/" className="flex items-center gap-2.5 group shrink-0">
            <span className="w-7 h-7 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] flex items-center justify-center group-hover:border-[var(--accent)] transition-colors">
              <span className="w-2.5 h-2.5 bg-[var(--accent)] rotate-45 block shadow-[0_0_12px_rgba(255,84,36,0.55)]" />
            </span>
            <span className="font-display text-base font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
              PeerVault
            </span>
            <span className="hidden sm:inline-block font-mono text-[10px] text-[var(--text-muted)] bg-[var(--bg-surface)] border border-[var(--border-color)] px-1.5 py-0.5 rounded uppercase">
              P2P
            </span>
          </Link>

          {/* Desktop Navigation — Floating Inset Pill Channel */}
          <nav
            aria-label="Main Navigation"
            className="hidden md:flex items-center gap-0.5 p-1 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)]"
          >
            {navLinks.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`relative z-10 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                    active
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="navActiveBar"
                      className="absolute inset-0 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)] -z-10"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    />
                  )}
                  <span className={active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}>
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right Action Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsMuted(soundEngine.toggleMute())}
              className="p-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
              title={isMuted ? 'Unmute UI Sound' : 'Mute UI Sound'}
              aria-label={isMuted ? 'Unmute audio feedback' : 'Mute audio feedback'}
            >
              {isMuted ? (
                <SpeakerSimpleSlash className="w-4 h-4 text-[var(--error)]" />
              ) : (
                <SpeakerHigh className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playHoverClick();
                setIsScannerOpen(true);
              }}
              className="px-3 py-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
              title="Scan PeerVault QR Code"
              aria-label="Scan PeerVault QR Code"
            >
              <QrCode className="w-4 h-4 text-[var(--accent)]" weight="bold" />
              <span className="hidden sm:inline">Scan QR</span>
            </button>

            <Link
              href="/send"
              className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--accent)] text-[#0B0B0D] text-xs font-semibold hover:opacity-95 active:scale-[0.98] shadow-[0_0_24px_rgba(255,84,36,0.22)] transition-all cursor-pointer whitespace-nowrap"
            >
              <span>Send File</span>
              <ArrowUpRight className="w-3.5 h-3.5" weight="bold" />
            </Link>

            <button
              type="button"
              onClick={() => {
                soundEngine.playHoverClick();
                setMobileOpen(!mobileOpen);
              }}
              className="md:hidden p-2 rounded-md border border-[var(--border-color)] bg-[var(--bg-surface)] text-[var(--text-primary)] cursor-pointer"
              aria-label="Toggle Navigation Menu"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <List className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        <AnimatePresence>
          {mobileOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="md:hidden border-t border-[var(--border-color)] bg-[var(--bg-surface)] overflow-hidden"
            >
              <div className="px-4 py-4 space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    soundEngine.playHoverClick();
                    setIsScannerOpen(true);
                  }}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-md border border-[var(--border-color)] bg-[var(--bg-inset)] text-[var(--text-primary)] text-sm font-medium cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2.5">
                    <QrCode className="w-4 h-4 text-[var(--accent)]" weight="bold" />
                    Scan PeerVault QR
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-secondary)] uppercase">Pair</span>
                </button>

                {navLinks.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-md border text-sm font-medium transition-colors ${
                      isActive(item.href)
                        ? 'bg-[var(--accent)] text-[#0B0B0D] font-semibold border-[var(--accent)]'
                        : 'bg-[var(--bg-inset)] border-[var(--border-color)] text-[var(--text-primary)]'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </Link>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <QRScannerModal isOpen={isScannerOpen} onClose={() => setIsScannerOpen(false)} />
    </>
  );
}
