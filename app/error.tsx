'use client';

import { useEffect } from 'react';
import { Warning, ArrowClockwise } from '@phosphor-icons/react';

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[PeerVault Error Boundary]', error);
  }, [error]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-lg p-8 text-center space-y-6">
        <div className="w-12 h-12 rounded-md bg-red-500/10 border border-red-500/30 flex items-center justify-center text-[var(--error)] mx-auto">
          <Warning className="w-6 h-6" weight="bold" />
        </div>

        <div className="space-y-2">
          <h2 className="text-xl font-bold text-[var(--text-primary)] font-display">
            Connection or Transport Failure
          </h2>
          <p className="text-xs font-mono text-[var(--text-secondary)]">
            {error.message || 'An unexpected error disrupted the P2P DataChannel connection.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => reset()}
          className="w-full py-3 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-xs font-semibold hover:opacity-90 transition-opacity flex items-center justify-center gap-2 cursor-pointer"
        >
          <ArrowClockwise className="w-4 h-4" weight="bold" />
          <span>Reconnect &amp; Retry</span>
        </button>
      </div>
    </div>
  );
}
