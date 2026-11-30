'use client';

import Link from 'next/link';
import { ShieldCheck } from '@phosphor-icons/react';

export function Footer() {
  return (
    <footer className="mt-20 border-t border-[var(--border-color)] bg-[var(--bg-inset)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 pb-10">
          
          <div className="md:col-span-5 space-y-3">
            <div className="flex items-center gap-2.5 font-display font-bold text-base text-[var(--text-primary)]">
              <span className="w-2.5 h-2.5 bg-[var(--accent)] rotate-45 inline-block" />
              <span>PeerVault</span>
            </div>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed max-w-[44ch]">
              Direct browser-to-browser binary streaming powered by WebRTC DataChannels, AES-256-GCM encryption, and local BLAKE3 verification.
            </p>
          </div>

          <div className="md:col-span-3 space-y-3">
            <h4 className="font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">Workspace</h4>
            <ul className="space-y-2 text-sm text-[var(--text-secondary)]">
              <li>
                <Link href="/send" className="hover:text-[var(--text-primary)] transition-colors">Send File or Folder</Link>
              </li>
              <li>
                <Link href="/clip" className="hover:text-[var(--text-primary)] transition-colors">ClipVault Sync</Link>
              </li>
              <li>
                <Link href="/verify" className="hover:text-[var(--text-primary)] transition-colors">BLAKE3 File Verifier</Link>
              </li>
              <li>
                <Link href="/dashboard" className="hover:text-[var(--text-primary)] transition-colors">Transfer History</Link>
              </li>
              <li>
                <Link href="/#architecture" className="hover:text-[var(--text-primary)] transition-colors">How It Works</Link>
              </li>
              <li>
                <Link href="/#pricing" className="hover:text-[var(--text-primary)] transition-colors">Editions &amp; Roadmap</Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-4 space-y-3">
            <h4 className="font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">Cryptographic Guarantees</h4>
            <ul className="space-y-2 text-sm text-[var(--text-secondary)]">
              <li className="flex items-center gap-2 text-[var(--success)] font-medium">
                <ShieldCheck className="w-4 h-4 shrink-0" weight="bold" />
                <span>End-to-End Encrypted Streams</span>
              </li>
              <li>Zero Cloud File Retention</li>
              <li>AES-256-GCM + ECDH Session Keys</li>
              <li>Chunked BLAKE3 Integrity Verification</li>
            </ul>
          </div>

        </div>

        <div className="pt-8 border-t border-[var(--border-color)] flex flex-col sm:flex-row items-center justify-between text-xs font-mono text-[var(--text-muted)] gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <span>© 2026 PeerVault. Direct P2P Binary Transfer Platform.</span>
            <Link
              href="/#architecture"
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--accent)] text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" />
              <span>Built on WebRTC + Nostr</span>
            </Link>
          </div>
          <div className="flex items-center gap-5">
            <Link href="/privacy" className="hover:text-[var(--text-primary)] transition-colors">
              Privacy Policy
            </Link>
            <Link href="/terms" className="hover:text-[var(--text-primary)] transition-colors">
              Terms of Service
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
