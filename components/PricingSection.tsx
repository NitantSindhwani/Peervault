'use client';

import Link from 'next/link';
import { Check, X, ArrowRight, Sparkle } from '@phosphor-icons/react';
import { PLAN_CATALOG, isBillingEnforced } from '@/lib/billing/entitlements';

export function PricingSection() {
  const comparisons = [
    { feature: 'Core Entry Plan', peervault: 'Free Direct P2P Core (Pro Preview Included)', cloud: '$12 to $20 / month before big uploads' },
    { feature: 'Maximum File Size', peervault: 'Unlimited Direct Stream', cloud: '2 GB to 10 GB upload caps' },
    { feature: 'Data Storage Exposure', peervault: 'Zero Server Retention', cloud: 'Cached on third-party disks' },
    { feature: 'Encryption Key Custody', peervault: 'Derived On-Device (ECDH / ML-KEM-1024)', cloud: 'Held or readable by provider' },
    { feature: 'Start-to-Transfer Wait', peervault: '0.0s Cloud Upload Wait', cloud: 'Full upload required before sharing' },
    { feature: 'Disconnect Recovery', peervault: 'IndexedDB Chunk Bitmaps', cloud: 'Full restart on timeout' },
  ];

  const billingLive = isBillingEnforced();
  const plans = [PLAN_CATALOG.core, PLAN_CATALOG.pro, PLAN_CATALOG.enterprise];

  return (
    <section id="pricing" className="py-20 bg-[var(--bg-main)] scroll-mt-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-14">

        {/* Architectural Comparison Header */}
        <div className="space-y-8">
          <div className="max-w-2xl space-y-3">
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] font-display">
              Direct Peer-to-Peer vs. Cloud Storage
            </h2>
            <p className="text-base text-[var(--text-secondary)]">
              Removing intermediate storage servers eliminates upload queues, bandwidth markups, and third-party custody.
            </p>
          </div>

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
        </div>

        {/* Modular Editions & Future Commercial Tiers */}
        <div className="space-y-8 border-t border-[var(--border-color)] pt-12">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="max-w-2xl space-y-2.5">
              <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--accent)] font-semibold">
                {billingLive ? 'Editions & Licensing' : 'Early Access · Pro Capabilities Unlocked Free'}
              </div>
              <h3 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)] font-display">
                Free Core Protocol. Commercial-Ready Upgrades.
              </h3>
              <p className="text-sm text-[var(--text-secondary)]">
                Every core peer-to-peer tool works free with no paywall today. Pro firewall relay, post-quantum locking, and team compliance tiers are structured for commercial launch.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {plans.map((plan) => {
              const isPro = plan.id === 'pro';
              const isEnterprise = plan.id === 'enterprise';
              return (
                <div
                  key={plan.id}
                  className={`rounded-lg p-6 flex flex-col justify-between space-y-6 border ${
                    isPro
                      ? 'bg-[var(--bg-surface)] border-[var(--border-strong)] ring-1 ring-[var(--accent)]/30'
                      : 'bg-[var(--bg-surface)] border-[var(--border-color)]'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display font-bold text-lg text-[var(--text-primary)]">
                        {plan.name}
                      </span>
                      <span
                        className={`font-mono text-[10px] font-semibold uppercase px-2 py-0.5 rounded border ${
                          isPro
                            ? 'text-[var(--accent)] bg-[var(--bg-inset)] border-[var(--accent)]/40'
                            : isEnterprise
                            ? 'text-[var(--text-secondary)] bg-[var(--bg-inset)] border-[var(--border-strong)]'
                            : 'text-[var(--success)] bg-emerald-500/10 border-emerald-500/30'
                        }`}
                      >
                        {plan.currentStatusLabel}
                      </span>
                    </div>

                    <div className="space-y-1 border-b border-[var(--border-color)] pb-4">
                      <div className="font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">
                        {plan.plannedPriceLabel}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {plan.tagline}
                      </p>
                    </div>

                    <ul className="space-y-2.5 text-xs text-[var(--text-secondary)]">
                      {plan.highlights.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          {isPro ? (
                            <Sparkle className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 mt-0.5" weight="fill" />
                          ) : (
                            <Check className="w-3.5 h-3.5 text-[var(--success)] shrink-0 mt-0.5" weight="bold" />
                          )}
                          <span className="leading-relaxed">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Link
                    href={isEnterprise ? '/dashboard' : '/send'}
                    className={`w-full py-2.5 px-4 rounded-md text-xs font-semibold flex items-center justify-center gap-2 transition-all ${
                      isPro
                        ? 'bg-[var(--accent)] text-[#0B0B0D] hover:opacity-90'
                        : 'bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                    }`}
                  >
                    <span>
                      {isEnterprise
                        ? 'Configure Team Webhooks'
                        : isPro
                        ? 'Try Pro Tools Free'
                        : 'Start Free Transfer'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" weight="bold" />
                  </Link>
                </div>
              );
            })}
          </div>
        </div>

      </div>
    </section>
  );
}
