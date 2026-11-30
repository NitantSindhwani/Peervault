'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  BellRinging,
  ToggleLeft,
  ToggleRight,
  UsersThree,
  PaperPlaneTilt,
  CheckCircle,
  WarningCircle,
  Clock,
  ArrowUpRight,
  ArrowDownLeft,
  MagnifyingGlass,
  DownloadSimple,
  Trash,
  Copy,
  Check,
} from '@phosphor-icons/react';
import { sendTestWebhook } from '@/lib/notifications/webhook';
import {
  getFileReceipts,
  clearFileReceipts,
  removeFileReceipt,
  exportReceiptsAuditJson,
  type FileReceipt,
} from '@/lib/notifications/receipts';
import { formatBytes } from '@/lib/utils/format';
import { PLAN_CATALOG, isBillingEnforced, checkFeatureAccess } from '@/lib/billing/entitlements';

export default function DashboardPage() {
  const [meshNodeEnabled, setMeshNodeEnabled] = useState(false);
  const [relayedDataMb, setRelayedDataMb] = useState(0);
  const [activeRelayPeers, setActiveRelayPeers] = useState(0);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [savedWebhook, setSavedWebhook] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [webhookTestFeedback, setWebhookTestFeedback] = useState<{ success: boolean; msg: string } | null>(null);
  const [receipts, setReceipts] = useState<FileReceipt[]>([]);
  const [receiptQuery, setReceiptQuery] = useState('');
  const [receiptFilter, setReceiptFilter] = useState<'all' | 'sent' | 'received'>('all');
  const [copiedReceiptId, setCopiedReceiptId] = useState<string | null>(null);

  const filteredReceipts = useMemo(() => {
    const q = receiptQuery.trim().toLowerCase();
    return receipts.filter((rcpt) => {
      if (receiptFilter !== 'all' && rcpt.type !== receiptFilter) return false;
      if (!q) return true;
      return (
        rcpt.fileName.toLowerCase().includes(q) ||
        rcpt.merkleRoot.toLowerCase().includes(q)
      );
    });
  }, [receipts, receiptQuery, receiptFilter]);

  const handleExportAuditJson = () => {
    if (receipts.length === 0) return;
    const jsonStr = exportReceiptsAuditJson(receipts);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `peervault_audit_ledger_${Date.now()}.json`;
    a.click();
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch {}
    }, 1000);
  };

  const handleClearReceipts = () => {
    clearFileReceipts();
    setReceipts([]);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    queueMicrotask(() => {
      const enabled = localStorage.getItem('peervault_relay_enabled') === 'true';
      const bytes = parseFloat(localStorage.getItem('peervault_relay_bytes') || '0');
      const peers = parseInt(localStorage.getItem('peervault_relay_peers') || '0', 10);
      const savedUrl = localStorage.getItem('peervault_webhook_url') || '';

      setMeshNodeEnabled(enabled);
      setRelayedDataMb(parseFloat((bytes / (1024 * 1024)).toFixed(1)));
      setActiveRelayPeers(peers);
      setWebhookUrl(savedUrl);
      setReceipts(getFileReceipts());
    });
  }, []);

  const toggleMeshNode = () => {
    const nextState = !meshNodeEnabled;
    setMeshNodeEnabled(nextState);
    if (typeof window !== 'undefined') {
      localStorage.setItem('peervault_relay_enabled', String(nextState));
    }
  };

  const handleSaveWebhook = () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('peervault_webhook_url', webhookUrl);
      setSavedWebhook(true);
      setTimeout(() => setSavedWebhook(false), 2000);
    }
  };

  const handleTestWebhook = async () => {
    if (!webhookUrl.trim()) {
      setWebhookTestFeedback({ success: false, msg: 'Enter a webhook URL first.' });
      return;
    }
    setTestingWebhook(true);
    setWebhookTestFeedback(null);
    const result = await sendTestWebhook(webhookUrl.trim());
    setTestingWebhook(false);
    if (result.success) {
      setWebhookTestFeedback({ success: true, msg: 'Test notification delivered to webhook endpoint.' });
    } else {
      setWebhookTestFeedback({ success: false, msg: result.error || 'Failed to deliver test notification.' });
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-10">
      
      {/* Header */}
      <div className="space-y-2 border-b border-[var(--border-color)] pb-6">
        <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--accent)] font-semibold">
          Local Node &amp; Audit History
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] font-display">
          Transfer Dashboard
        </h1>
        <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-[60ch]">
          Manage local browser relay preferences, configure Discord or Slack transfer webhooks, and inspect verified receipts.
        </p>
      </div>

      {/* Modular Plan & Commercial License Status Banner */}
      <div
        id="plans"
        className="bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase tracking-wider">
            <span className="text-[var(--success)] font-semibold">
              {isBillingEnforced() ? 'Licensed Workspace' : 'Early Access Preview · All Pro & Team Features Unlocked ($0)'}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
            Running <strong className="text-[var(--text-primary)]">{PLAN_CATALOG.pro.name}</strong> &amp;{' '}
            <strong className="text-[var(--text-primary)]">{PLAN_CATALOG.enterprise.name}</strong> tools free via{' '}
            <code className="font-mono text-[11px] text-[var(--accent)]">lib/billing/entitlements.ts</code> until commercial billing is enabled.
          </p>
        </div>
        <Link
          href="/#pricing"
          className="px-4 py-2 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--accent)] text-xs font-medium text-[var(--text-primary)] shrink-0 text-center transition-colors"
        >
          View Planned Editions
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        
        {/* Left: Helper Node Controls */}
        <div className="lg:col-span-6 bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-lg p-6 space-y-6">
          <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-4 gap-4">
            <div className="space-y-1">
              <span className="font-mono text-[11px] text-[var(--accent)] font-semibold uppercase tracking-wider flex items-center gap-1.5">
                <UsersThree className="w-3.5 h-3.5" />
                Peer Relay Option
              </span>
              <h2 className="text-lg font-bold text-[var(--text-primary)] font-display">
                Assist Peers Behind Strict Firewalls
              </h2>
            </div>
            <button
              type="button"
              onClick={toggleMeshNode}
              aria-label="Toggle Helper Relay Mode"
              className="text-[var(--accent)] hover:opacity-80 transition-opacity cursor-pointer shrink-0"
            >
              {meshNodeEnabled ? (
                <ToggleRight className="w-10 h-10 text-[var(--accent)]" weight="fill" />
              ) : (
                <ToggleLeft className="w-10 h-10 text-[var(--text-muted)]" />
              )}
            </button>
          </div>

          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            Corporate or campus Wi-Fi networks sometimes block direct P2P traversal. Enabling this allows your open tab to assist relaying encrypted streams cleanly.
          </p>

          <div className="bg-[var(--bg-inset)] p-4 rounded-md border border-[var(--border-color)] space-y-3 font-mono text-xs">
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2.5">
              <span className="text-[var(--text-secondary)]">Relay Status</span>
              <span className={`font-semibold flex items-center gap-1.5 ${meshNodeEnabled ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'}`}>
                <span className={`w-2 h-2 rounded-full ${meshNodeEnabled ? 'bg-[var(--success)]' : 'bg-[var(--text-muted)]'}`} />
                {meshNodeEnabled ? 'Active' : 'Inactive'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-1">
              <div className="space-y-1">
                <span className="text-[10px] text-[var(--text-muted)] uppercase block">Relayed Volume</span>
                <div className="text-xl font-bold text-[var(--text-primary)] tabular-nums">
                  {relayedDataMb} <span className="text-xs text-[var(--accent)] font-normal">MB</span>
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-[10px] text-[var(--text-muted)] uppercase block">Peers Assisted</span>
                <div className="text-xl font-bold text-[var(--success)] tabular-nums">
                  {activeRelayPeers} <span className="text-xs text-[var(--text-secondary)] font-normal">Sessions</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Webhooks & Verified Transfer Receipts */}
        <div className="lg:col-span-6 space-y-6">
          
          <div className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-color)] pb-3">
              <div className="flex items-center gap-2">
                <BellRinging className="w-5 h-5 text-[var(--accent)]" weight="bold" />
                <h2 className="font-bold text-base text-[var(--text-primary)] font-display">
                  Completion Webhooks (Discord / Slack)
                </h2>
              </div>
              <span className="font-mono text-[10px] text-[var(--accent)] font-semibold uppercase">
                {checkFeatureAccess('webhook_audit_logs').badgeText}
              </span>
            </div>

            <div className="space-y-3">
              <label htmlFor="webhook-url-input" className="block text-xs text-[var(--text-secondary)]">
                Post transfer completion notifications directly to your channel.
              </label>
              <input
                id="webhook-url-input"
                type="url"
                value={webhookUrl}
                onChange={(e) => {
                  setWebhookUrl(e.target.value);
                  setWebhookTestFeedback(null);
                }}
                placeholder="https://discord.com/api/webhooks/... or https://hooks.slack.com/..."
                className="w-full px-3 py-2.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
              />

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSaveWebhook}
                  className="px-4 py-2 rounded-md bg-[var(--accent)] text-[#0B0B0D] font-semibold hover:opacity-90 cursor-pointer text-xs transition-opacity"
                >
                  {savedWebhook ? 'Saved Webhook' : 'Save Webhook'}
                </button>

                <button
                  type="button"
                  onClick={handleTestWebhook}
                  disabled={testingWebhook}
                  className="px-4 py-2 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--border-strong)] font-medium cursor-pointer text-xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
                >
                  <PaperPlaneTilt className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>{testingWebhook ? 'Sending...' : 'Send Test Ping'}</span>
                </button>
              </div>

              {webhookTestFeedback && (
                <div
                  className={`p-2.5 rounded-md border text-xs font-medium flex items-center gap-2 ${
                    webhookTestFeedback.success
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-[var(--success)]'
                      : 'bg-red-500/10 border-red-500/30 text-[var(--error)]'
                  }`}
                >
                  {webhookTestFeedback.success ? (
                    <CheckCircle className="w-4 h-4 shrink-0" weight="fill" />
                  ) : (
                    <WarningCircle className="w-4 h-4 shrink-0" weight="bold" />
                  )}
                  <span>{webhookTestFeedback.msg}</span>
                </div>
              )}
            </div>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-color)] pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[var(--success)]" weight="bold" />
                <h2 className="font-bold text-base text-[var(--text-primary)] font-display">
                  Cryptographic Transfer Receipts
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {receipts.length > 0 && (
                  <>
                    <button
                      id="export-receipts-btn"
                      type="button"
                      onClick={handleExportAuditJson}
                      className="px-2.5 py-1 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--accent)] font-mono text-[10px] text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
                    >
                      <DownloadSimple className="w-3 h-3 text-[var(--accent)]" />
                      <span>Export JSON</span>
                    </button>
                    <button
                      id="clear-receipts-btn"
                      type="button"
                      onClick={handleClearReceipts}
                      className="px-2.5 py-1 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-red-500/40 font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--error)] flex items-center gap-1 cursor-pointer"
                    >
                      <Trash className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  </>
                )}
                <span className="font-mono text-[10px] text-[var(--success)] font-semibold uppercase">BLAKE3 Audited</span>
              </div>
            </div>

            {receipts.length > 0 && (
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <MagnifyingGlass className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="receipt-search-input"
                    type="text"
                    value={receiptQuery}
                    onChange={(e) => setReceiptQuery(e.target.value)}
                    placeholder="Filter by filename or Merkle root..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="flex items-center gap-1 font-mono text-[11px]">
                  {(['all', 'sent', 'received'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setReceiptFilter(tab)}
                      className={`px-2.5 py-1.5 rounded-md border capitalize cursor-pointer transition-colors ${
                        receiptFilter === tab
                          ? 'bg-[var(--accent)] text-[#0B0B0D] border-[var(--accent)] font-semibold'
                          : 'bg-[var(--bg-inset)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {filteredReceipts.length > 0 ? (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1 font-mono text-xs">
                {filteredReceipts.map((rcpt) => (
                  <div key={rcpt.id} className="bg-[var(--bg-inset)] p-3 rounded-md border border-[var(--border-color)] space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--text-primary)] font-semibold truncate max-w-[200px]">
                        {rcpt.fileName}
                      </span>
                      <span className="text-[var(--success)] font-semibold flex items-center gap-1">
                        {rcpt.type === 'sent' ? (
                          <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent)]" weight="bold" />
                        ) : (
                          <ArrowDownLeft className="w-3.5 h-3.5 text-[var(--success)]" weight="bold" />
                        )}
                        <span>{rcpt.type === 'sent' ? 'Sent' : 'Received'}</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[var(--text-secondary)]">
                      <span>{formatBytes(rcpt.fileSize)} · {new Date(rcpt.timestamp).toLocaleDateString()}</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(rcpt.merkleRoot);
                            setCopiedReceiptId(rcpt.id);
                            setTimeout(() => setCopiedReceiptId(null), 1500);
                          }}
                          className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
                        >
                          {copiedReceiptId === rcpt.id ? <Check className="w-3 h-3 text-[var(--success)]" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedReceiptId === rcpt.id ? 'Copied' : 'Hash'}</span>
                        </button>
                        <Link
                          href={`/verify?root=${encodeURIComponent(rcpt.merkleRoot)}`}
                          className="text-[var(--accent)] hover:underline"
                        >
                          Verify
                        </Link>
                        <button
                          type="button"
                          onClick={() => setReceipts(removeFileReceipt(rcpt.id))}
                          aria-label={`Remove receipt ${rcpt.fileName}`}
                          className="text-[var(--text-muted)] hover:text-[var(--error)] cursor-pointer p-0.5"
                          title="Remove receipt"
                        >
                          <Trash className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">
                      Root: {rcpt.merkleRoot}
                    </div>
                  </div>
                ))}
              </div>
            ) : receipts.length > 0 ? (
              <div className="bg-[var(--bg-inset)] p-5 rounded-md border border-[var(--border-color)] text-center text-xs text-[var(--text-secondary)]">
                No receipts match the active search or direction filter.
              </div>
            ) : (
              <div className="bg-[var(--bg-inset)] p-6 rounded-md border border-[var(--border-color)] space-y-2.5 text-center">
                <Clock className="w-6 h-6 text-[var(--text-muted)] mx-auto" />
                <p className="text-sm font-semibold text-[var(--text-primary)]">No Transfer Receipts Recorded</p>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed max-w-sm mx-auto">
                  Completed P2P transfers store local BLAKE3 verification receipts on this device.
                </p>
                <div className="pt-1">
                  <Link
                    href="/send"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[var(--accent)] text-[#0B0B0D] font-semibold text-xs hover:opacity-90 transition-opacity"
                  >
                    <span>Send File</span>
                  </Link>
                </div>
              </div>
            )}
          </div>

        </div>

      </div>
    </div>
  );
}
