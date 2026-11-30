'use client';

import { useState, Suspense, type CSSProperties } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Copy,
  Check,
  Code,
  Lightning,
  ShieldCheck,
  QrCode,
  LinkSimple,
  ArrowsClockwise,
  WarningCircle,
  Eye,
  EyeSlash,
  Trash,
  DownloadSimple,
} from '@phosphor-icons/react';
import { QRCodeViewer } from '@/components/QRCodeViewer';
import { useClipVault } from '@/lib/hooks/useClipVault';
import { soundEngine } from '@/lib/audio/sound-engine';

function ClipVaultInner() {
  const searchParams = useSearchParams();
  const queryPair = searchParams.get('pair') || undefined;
  const [copiedContent, setCopiedContent] = useState(false);
  const [copiedPairUrl, setCopiedPairUrl] = useState(false);
  const [maskSecrets, setMaskSecrets] = useState(false);
  const [formatHint, setFormatHint] = useState<string | null>(null);

  const {
    pairId,
    content,
    status,
    securityCode,
    errorMsg,
    startPairing,
    sendContent,
    resetPairing,
  } = useClipVault(queryPair);

  const handleCopyContent = () => {
    if (!content) return;
    navigator.clipboard.writeText(content);
    soundEngine.playHoverClick();
    setCopiedContent(true);
    setTimeout(() => setCopiedContent(false), 2000);
  };

  const handleFormatJson = () => {
    if (!content.trim()) return;
    try {
      const parsed = JSON.parse(content);
      const formatted = JSON.stringify(parsed, null, 2);
      void sendContent(formatted);
      soundEngine.playHoverClick();
      setFormatHint('Formatted JSON');
      setTimeout(() => setFormatHint(null), 1800);
    } catch {
      setFormatHint('Not valid JSON');
      setTimeout(() => setFormatHint(null), 1800);
    }
  };

  const handleDownloadTxt = () => {
    if (!content) return;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `peervault_clip_${pairId || 'buffer'}.txt`;
    a.click();
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch {}
    }, 1000);
  };

  const currentPairUrl = typeof window !== 'undefined' && pairId
    ? `${window.location.origin}/clip?pair=${pairId}`
    : '';

  const handleCopyPairUrl = () => {
    if (!currentPairUrl) return;
    navigator.clipboard.writeText(currentPairUrl);
    soundEngine.playHoverClick();
    setCopiedPairUrl(true);
    setTimeout(() => setCopiedPairUrl(false), 2000);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-10">
      {/* Header */}
      <div className="space-y-2 border-b border-[var(--border-color)] pb-6">
        <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--accent)] font-semibold">
          ClipVault Direct Sync
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] font-display">
          Encrypted P2P Clipboard
        </h1>
        <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-[60ch]">
          Synchronize snippets, keys, and notes directly between paired browsers over ECDH + AES-256-GCM channels.
        </p>
      </div>

      {errorMsg && (
        <div className="rounded-lg bg-red-500/10 border border-red-500/30 p-4 flex items-center justify-between gap-4 text-xs text-[var(--error)]">
          <span className="flex items-center gap-2 font-medium">
            <WarningCircle className="w-4 h-4 shrink-0" weight="bold" />
            <span>{errorMsg}</span>
          </span>
          <button
            type="button"
            onClick={resetPairing}
            className="px-3 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--text-primary)] cursor-pointer"
          >
            Reset
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Main Editor Panel (8 cols) */}
        <div className="lg:col-span-8 bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 text-xs">
            <span className="text-[var(--text-primary)] font-semibold flex items-center gap-2 font-display text-sm">
              <Code className="w-4 h-4 text-[var(--accent)]" weight="bold" />
              Live Clipboard Buffer
            </span>
            <div className="flex flex-wrap items-center gap-2 font-mono">
              {securityCode && (
                <span className="px-2 py-1 rounded bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[10px] text-[var(--text-primary)] font-semibold">
                  SAS {securityCode}
                </span>
              )}
              <span
                className={`px-2.5 py-1 rounded text-[10px] uppercase font-semibold flex items-center gap-1.5 border ${
                  status === 'synced'
                    ? 'bg-emerald-500/10 text-[var(--success)] border-emerald-500/30'
                    : status === 'pairing'
                    ? 'bg-[var(--accent-muted)] text-[var(--accent)] border-[var(--accent)]/30'
                    : status === 'error'
                    ? 'bg-red-500/10 text-[var(--error)] border-red-500/30'
                    : 'bg-[var(--bg-inset)] text-[var(--text-secondary)] border-[var(--border-color)]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    status === 'synced'
                      ? 'bg-[var(--success)]'
                      : status === 'pairing'
                      ? 'bg-[var(--accent)]'
                      : status === 'error'
                      ? 'bg-[var(--error)]'
                      : 'bg-[var(--text-muted)]'
                  }`}
                />
                {status}
              </span>
              <button
                id="clip-mask-btn"
                type="button"
                onClick={() => setMaskSecrets((v) => !v)}
                className="px-2.5 py-1.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--border-strong)] text-[var(--text-primary)] text-[11px] flex items-center gap-1 cursor-pointer"
                title={maskSecrets ? 'Reveal clipboard text' : 'Mask sensitive clipboard text'}
              >
                {maskSecrets ? <Eye className="w-3.5 h-3.5 text-[var(--accent)]" /> : <EyeSlash className="w-3.5 h-3.5" />}
                <span>{maskSecrets ? 'Reveal' : 'Mask'}</span>
              </button>
              <button
                id="clip-format-json-btn"
                type="button"
                onClick={handleFormatJson}
                disabled={!content.trim()}
                className="px-2.5 py-1.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--border-strong)] text-[var(--text-primary)] text-[11px] disabled:opacity-40 cursor-pointer"
              >
                {formatHint || 'Format JSON'}
              </button>
              <button
                id="clip-download-btn"
                type="button"
                onClick={handleDownloadTxt}
                disabled={!content}
                className="px-2.5 py-1.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--border-strong)] text-[var(--text-primary)] text-[11px] disabled:opacity-40 flex items-center gap-1 cursor-pointer"
              >
                <DownloadSimple className="w-3.5 h-3.5" />
                <span>.txt</span>
              </button>
              <button
                id="clip-clear-btn"
                type="button"
                onClick={() => void sendContent('')}
                disabled={!content}
                className="px-2.5 py-1.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-red-500/40 text-[var(--text-secondary)] hover:text-[var(--error)] text-[11px] disabled:opacity-40 flex items-center gap-1 cursor-pointer"
              >
                <Trash className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
              <button
                type="button"
                onClick={handleCopyContent}
                disabled={!content}
                className="px-3 py-1.5 rounded-md bg-[var(--accent)] text-[#0B0B0D] font-sans text-xs font-semibold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer transition-opacity"
              >
                {copiedContent ? <Check className="w-3.5 h-3.5" weight="bold" /> : <Copy className="w-3.5 h-3.5" weight="bold" />}
                <span>{copiedContent ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <textarea
            value={content}
            aria-label="Encrypted P2P Clipboard Buffer"
            data-masked={maskSecrets ? 'true' : 'false'}
            style={maskSecrets ? ({ WebkitTextSecurity: 'disc' } as CSSProperties) : undefined}
            placeholder={
              status === 'synced'
                ? 'Type or paste content here to sync live across devices...'
                : 'Pair a second device using the QR code or pair link to begin real-time sync...'
            }
            onChange={(e) => {
              void sendContent(e.target.value);
            }}
            rows={12}
            className="w-full p-4 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] resize-y font-mono leading-relaxed placeholder:text-[var(--text-muted)]"
          />

          <div className="flex items-center justify-between font-mono text-[11px] text-[var(--text-secondary)] pt-1">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--success)]" weight="bold" />
              AES-256-GCM Encrypted
            </span>
            <span className="tabular-nums">{content.length} characters</span>
          </div>
        </div>

        {/* Device Pairing Panel (4 cols) */}
        <div className="lg:col-span-4 bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-lg p-6 space-y-6">
          <div className="space-y-1">
            <span className="font-mono text-[11px] text-[var(--accent)] uppercase tracking-wider font-semibold block">
              Device Pairing
            </span>
            <h2 className="text-lg font-bold text-[var(--text-primary)] font-display">Pair via QR or Link</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Scan from your mobile camera or open the pairing link in another browser.
            </p>
          </div>

          {pairId ? (
            <div className="space-y-4">
              <div className="flex justify-center">
                <QRCodeViewer url={currentPairUrl} size={160} />
              </div>

              <div className="space-y-2">
                <label htmlFor="clip-pair-url-input" className="sr-only">
                  Clipboard Pair URL
                </label>
                <input
                  id="clip-pair-url-input"
                  type="text"
                  readOnly
                  value={currentPairUrl}
                  className="w-full px-3 py-2 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-[11px] text-[var(--text-primary)]"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyPairUrl}
                    className="flex-1 py-2 px-3 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-xs font-semibold hover:opacity-90 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedPairUrl ? <Check className="w-3.5 h-3.5" weight="bold" /> : <LinkSimple className="w-3.5 h-3.5" weight="bold" />}
                    <span>{copiedPairUrl ? 'Copied Link' : 'Copy Pair Link'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetPairing}
                    className="py-2 px-3 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowsClockwise className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>New</span>
                  </button>
                </div>
              </div>

              <div className="bg-[var(--bg-inset)] p-3 rounded-md border border-[var(--border-color)] font-mono text-xs space-y-2 text-[var(--text-secondary)]">
                <div className="flex justify-between items-center text-[11px]">
                  <span>Room ID</span>
                  <span className="text-[var(--text-primary)] font-semibold">{pairId}</span>
                </div>
                <div className="flex justify-between items-center text-[11px]">
                  <span>Status</span>
                  <span className="text-[var(--success)] font-semibold uppercase">{status}</span>
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={startPairing}
              className="w-full py-3 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-xs font-semibold hover:opacity-90 transition-opacity flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lightning className="w-4 h-4" weight="fill" />
              <span>Generate Pairing Code</span>
            </button>
          )}

          <div className="pt-3 border-t border-[var(--border-color)] text-xs text-[var(--text-secondary)] space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <QrCode className="w-3.5 h-3.5 text-[var(--accent)]" weight="bold" />
              <span>Pairing Steps</span>
            </div>
            <p>1. Generate a pairing code on Device A.</p>
            <p>2. Scan the QR or open the URL on Device B.</p>
            <p>3. Typed or pasted text syncs directly.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ClipVaultPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-7xl mx-auto px-4 py-20 text-center font-mono text-sm text-[var(--text-secondary)]">
          Loading ClipVault session...
        </div>
      }
    >
      <ClipVaultInner />
    </Suspense>
  );
}
