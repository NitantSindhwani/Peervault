'use client';

import Link from 'next/link';
import { Check, X, ArrowRight } from '@phosphor-icons/react';

export function PricingSection() {
  const comparisons = [
    { feature: 'Transfer Fee', peervault: '$0 Forever (Open Source)', cloud: '$12 to $20 / month subscriptions' },
    { feature: 'Maximum File Size', peervault: 'Unlimited Direct Stream', cloud: '2 GB to 10 GB upload caps' },
    { feature: 'Data Storage Exposure', peervault: 'Zero Server Retention', cloud: 'Cached on third-party disks' },
    { feature: 'Encryption Key Custody', peervault: 'Derived On-Device (E2EE)', cloud: 'Held or readable by provider' },
    { feature: 'Start-to-Transfer Wait', peervault: '0.0s Cloud Upload Wait', cloud: 'Full upload required before sharing' },
    { feature: 'Disconnect Recovery', peervault: 'IndexedDB Chunk Bitmaps', cloud: 'Full restart on timeout' },
  ];

  return (
    <section className="py-20 bg-[var(--bg-main)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        
        <div className="max-w-2xl space-y-3">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] font-display">
            Direct Peer-to-Peer vs. Cloud Storage
          </h2>
          <p className="text-base text-[var(--text-secondary)]">
            Removing intermediate storage servers eliminates upload queues, bandwidth paywalls, and third-party custody.
          </p>
        </div>

        {/* Clean Architectural Comparison Table */}
        <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[640px]">
            <thead>
              <tr className="border-b border-[var(--border-color)] bg-[var(--bg-inset)] font-mono text-xs uppercase tracking-wider">
                <th className="py-4 px-5 text-[var(--text-muted)] font-semibold">Capability</th>
                <th className="py-4 px-5 text-[var(--accent)] font-semibold">PeerVault Direct</th>
                <th className="py-4 px-5 text-[var(--text-secondary)] font-semibold">Traditional Cloud</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)] text-sm">
              {comparisons.map((row) => (
                <tr key={row.feature} className="hover:bg-[var(--bg-main)]/50 transition-colors">
                  <td className="py-4 px-5 font-medium text-[var(--text-primary)]">{row.feature}</td>
                  <td className="py-4 px-5 text-[var(--text-primary)]">
                    <span className="inline-flex items-center gap-2">
                      <Check className="w-4 h-4 text-[var(--success)] shrink-0" weight="bold" />
                      <span>{row.peervault}</span>
                    </span>
                  </td>
                  <td className="py-4 px-5 text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-2">
                      <X className="w-4 h-4 text-[var(--text-muted)] shrink-0" weight="bold" />
                      <span>{row.cloud}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="pt-2">
          <Link
            href="/send"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-sm font-semibold hover:opacity-90 active:scale-[0.98] transition-all"
          >
            <span>Send File</span>
            <ArrowRight className="w-4 h-4" weight="bold" />
          </Link>
        </div>

      </div>
    </section>
  );
}
