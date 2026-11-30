'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ShieldCheck,
  ShieldWarning,
  UploadSimple,
  FileText,
  CheckCircle,
  WarningCircle,
  Fingerprint,
  Copy,
  Check,
  Cpu,
} from '@phosphor-icons/react';
import {
  computeFileMerkleRoot,
  PEERVAULT_DEFAULT_CHUNK_SIZE,
} from '@/lib/crypto/merkle';
import { formatBytes } from '@/lib/utils/format';

interface ParsedDeliveryCertificate {
  file_name?: string;
  file_size_bytes?: number;
  chunk_size_bytes?: number;
  merkle_root_blake3?: string;
  encryption_mode?: string;
  sas_code?: string | null;
  completed_at?: string;
  webauthn_biometric_attestation?: {
    credential_id?: string;
    signature_es256?: string;
    authenticator_data?: string;
    verified?: boolean;
  } | null;
}

function VerifyPageInner() {
  const searchParams = useSearchParams();
  const initialRoot = searchParams.get('root') || '';

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [expectedRoot, setExpectedRoot] = useState(initialRoot);
  const [chunkSizeBytes, setChunkSizeBytes] = useState(PEERVAULT_DEFAULT_CHUNK_SIZE);
  const [certificate, setCertificate] = useState<ParsedDeliveryCertificate | null>(null);
  const [certError, setCertError] = useState<string | null>(null);

  const [isComputing, setIsComputing] = useState(false);
  const [progress, setProgress] = useState({ processed: 0, total: 0 });
  const [computedResult, setComputedResult] = useState<{
    merkleRoot: string;
    totalChunks: number;
    totalBytes: number;
    durationMs: number;
  } | null>(null);
  const [copiedRoot, setCopiedRoot] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const certInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialRoot) {
      queueMicrotask(() => setExpectedRoot(initialRoot));
    }
  }, [initialRoot]);

  const handleFileChange = (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setSelectedFile(file);
    setComputedResult(null);
  };

  const handleCertificateUpload = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setCertError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ParsedDeliveryCertificate;
      if (!parsed || typeof parsed !== 'object' || !parsed.merkle_root_blake3) {
        setCertError('Selected JSON does not appear to be a valid PeerVault delivery certificate.');
        return;
      }
      setCertificate(parsed);
      setExpectedRoot(parsed.merkle_root_blake3);
      if (typeof parsed.chunk_size_bytes === 'number' && parsed.chunk_size_bytes >= 1024) {
        setChunkSizeBytes(parsed.chunk_size_bytes);
      }
      setComputedResult(null);
    } catch {
      setCertError('Could not parse delivery certificate JSON.');
    }
  };

  const runVerification = async () => {
    if (!selectedFile) return;
    setIsComputing(true);
    setComputedResult(null);
    setProgress({ processed: 0, total: Math.ceil(selectedFile.size / chunkSizeBytes) });

    const start = performance.now();
    try {
      const result = await computeFileMerkleRoot(selectedFile, chunkSizeBytes, (done, total) => {
        setProgress({ processed: done, total });
      });
      setComputedResult({
        merkleRoot: result.merkleRoot,
        totalChunks: result.totalChunks,
        totalBytes: result.totalBytes,
        durationMs: Math.max(1, Math.round(performance.now() - start)),
      });
    } finally {
      setIsComputing(false);
    }
  };

  const normalizedExpected = expectedRoot.trim().toLowerCase();
  const hasExpectedRoot = /^[a-f0-9]{64}$/.test(normalizedExpected);
  const verificationStatus: 'idle' | 'computed_only' | 'match' | 'mismatch' = !computedResult
    ? 'idle'
    : !hasExpectedRoot
    ? 'computed_only'
    : computedResult.merkleRoot.toLowerCase() === normalizedExpected
    ? 'match'
    : 'mismatch';

  const progressPct = progress.total > 0 ? Math.min(100, Math.round((progress.processed / progress.total) * 100)) : 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-10">
      {/* Header */}
      <div className="space-y-2 border-b border-[var(--border-color)] pb-6">
        <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--accent)] font-semibold">
          Zero-Server Integrity Audit
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] font-display">
          Offline BLAKE3 Merkle Verifier
        </h1>
        <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-[65ch]">
          Recompute any received file&apos;s cryptographic BLAKE3 Merkle Root locally in your browser and audit delivery certificates without uploading bytes anywhere.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Target File & Certificate Inputs */}
        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-lg p-6 space-y-6">
          {/* File Drop / Select */}
          <div className="space-y-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-secondary)] font-semibold block">
              1. Local File to Inspect
            </span>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFileChange(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className="border border-dashed border-[var(--border-strong)] hover:border-[var(--accent)] bg-[var(--bg-inset)] rounded-lg p-6 text-center cursor-pointer transition-colors space-y-2"
            >
              <input
                id="verify-file-input"
                ref={fileInputRef}
                type="file"
                className="sr-only"
                onChange={(e) => handleFileChange(e.target.files)}
              />
              <UploadSimple className="w-7 h-7 text-[var(--accent)] mx-auto" weight="bold" />
              {selectedFile ? (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-[var(--text-primary)] break-all">{selectedFile.name}</p>
                  <p className="font-mono text-xs text-[var(--success)] font-semibold tabular-nums">
                    {formatBytes(selectedFile.size)} ({selectedFile.size.toLocaleString()} bytes)
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    Drop downloaded file here or click to browse
                  </p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Evaluated locally in memory using WebAssembly / JS BLAKE3 chunks.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Expected Root + Certificate */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="verify-expected-root"
                className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-secondary)] font-semibold"
              >
                2. Expected BLAKE3 Merkle Root or Delivery Receipt
              </label>
              <button
                type="button"
                onClick={() => certInputRef.current?.click()}
                className="px-3 py-1.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--accent)] text-xs font-mono text-[var(--text-primary)] cursor-pointer flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5 text-[var(--accent)]" weight="bold" />
                <span>Load Receipt JSON</span>
              </button>
              <input
                id="verify-receipt-input"
                ref={certInputRef}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={(e) => void handleCertificateUpload(e.target.files)}
              />
            </div>

            <input
              id="verify-expected-root"
              type="text"
              value={expectedRoot}
              onChange={(e) => {
                setExpectedRoot(e.target.value);
                setComputedResult(null);
              }}
              placeholder="Paste 64-character hex BLAKE3 root (optional — leave blank to compute fingerprint only)"
              className="w-full px-3.5 py-2.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
            />

            {certError && (
              <div className="p-2.5 rounded-md bg-red-500/10 border border-red-500/30 text-xs text-[var(--error)] flex items-center gap-2">
                <WarningCircle className="w-4 h-4 shrink-0" weight="bold" />
                <span>{certError}</span>
              </div>
            )}
          </div>

          {/* Chunk Size selector */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-1 border-t border-[var(--border-color)]">
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] font-mono">
              <Cpu className="w-4 h-4 text-[var(--accent)]" />
              <span>Chunk Boundary:</span>
            </div>
            <select
              aria-label="Chunk Boundary Size"
              value={chunkSizeBytes}
              onChange={(e) => {
                setChunkSizeBytes(Number(e.target.value));
                setComputedResult(null);
              }}
              className="px-3 py-1.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            >
              <option value={65408}>65,408 B (PeerVault Default MTU)</option>
              <option value={131072}>131,072 B (128 KiB High-Throughput)</option>
              <option value={262144}>262,144 B (256 KiB Turbo)</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => void runVerification()}
            disabled={!selectedFile || isComputing}
            className="w-full py-3 px-4 rounded-md bg-[var(--accent)] text-[#0B0B0D] font-semibold text-sm hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-opacity flex items-center justify-center gap-2"
          >
            <ShieldCheck className="w-5 h-5" weight="bold" />
            <span>
              {isComputing
                ? `Hashing Leaves... ${progressPct}%`
                : 'Compute & Verify BLAKE3 Merkle Root'}
            </span>
          </button>
        </div>

        {/* Right: Cryptographic Audit Verdict */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-color)] rounded-lg p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
              <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-secondary)] font-semibold">
                Cryptographic Verdict
              </span>
              {verificationStatus === 'match' && (
                <span className="font-mono text-xs font-semibold text-[var(--success)] flex items-center gap-1">
                  <CheckCircle className="w-4 h-4" weight="fill" />
                  <span>CRYPTOGRAPHIC MATCH</span>
                </span>
              )}
              {verificationStatus === 'mismatch' && (
                <span className="font-mono text-xs font-semibold text-[var(--error)] flex items-center gap-1">
                  <ShieldWarning className="w-4 h-4" weight="fill" />
                  <span>HASH MISMATCH</span>
                </span>
              )}
              {verificationStatus === 'computed_only' && (
                <span className="font-mono text-xs font-semibold text-[var(--accent)]">
                  ROOT COMPUTED
                </span>
              )}
            </div>

            {verificationStatus === 'idle' ? (
              <div className="p-6 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-center space-y-2">
                <ShieldCheck className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
                <p className="text-sm font-semibold text-[var(--text-primary)]">Awaiting File Inspection</p>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Select a local file and optionally paste the sender&apos;s BLAKE3 Merkle Root or delivery receipt JSON to confirm integrity.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {verificationStatus === 'match' && (
                  <div className="p-3.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-xs text-[var(--success)] font-medium leading-relaxed">
                    Computed BLAKE3 Merkle Root matches the expected root bit-for-bit across all {computedResult?.totalChunks.toLocaleString()} leaves in {computedResult?.durationMs} ms.
                  </div>
                )}
                {verificationStatus === 'mismatch' && (
                  <div className="p-3.5 rounded-md bg-red-500/10 border border-red-500/30 text-xs text-[var(--error)] font-medium leading-relaxed">
                    Computed BLAKE3 Merkle Root does not match the expected hash. The file was modified, truncated, or checked against the wrong chunk boundary.
                  </div>
                )}

                <div className="space-y-1.5 font-mono text-xs">
                  <div className="flex items-center justify-between text-[var(--text-secondary)] text-[11px]">
                    <span>Computed BLAKE3 Merkle Root</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!computedResult) return;
                        navigator.clipboard.writeText(computedResult.merkleRoot);
                        setCopiedRoot(true);
                        setTimeout(() => setCopiedRoot(false), 1800);
                      }}
                      className="text-[var(--accent)] hover:underline cursor-pointer flex items-center gap-1"
                    >
                      {copiedRoot ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedRoot ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <code
                    data-testid="verify-computed-root"
                    className="block p-3 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-primary)] text-[11px] break-all"
                  >
                    {computedResult?.merkleRoot}
                  </code>
                </div>

                <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                  <div className="p-3 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)]">
                    <span className="text-[10px] text-[var(--text-muted)] uppercase block">Verified Leaves</span>
                    <span className="text-sm font-bold text-[var(--text-primary)] tabular-nums">
                      {computedResult?.totalChunks.toLocaleString()}
                    </span>
                  </div>
                  <div className="p-3 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)]">
                    <span className="text-[10px] text-[var(--text-muted)] uppercase block">Audit Latency</span>
                    <span className="text-sm font-bold text-[var(--text-primary)] tabular-nums">
                      {computedResult?.durationMs} ms
                    </span>
                  </div>
                </div>
              </div>
            )}

            {certificate && (
              <div className="pt-4 border-t border-[var(--border-color)] space-y-2 font-mono text-xs">
                <div className="text-[11px] uppercase tracking-wider text-[var(--accent)] font-semibold">
                  Loaded Delivery Certificate
                </div>
                <div className="p-3 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] space-y-1.5 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--text-muted)]">File</span>
                    <span className="text-[var(--text-primary)] truncate">{certificate.file_name || 'Unknown'}</span>
                  </div>
                  {typeof certificate.file_size_bytes === 'number' && (
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--text-muted)]">Expected Size</span>
                      <span className="text-[var(--text-primary)] tabular-nums">{formatBytes(certificate.file_size_bytes)}</span>
                    </div>
                  )}
                  {certificate.encryption_mode && (
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--text-muted)]">Cipher Suite</span>
                      <span className="text-[var(--text-primary)]">{certificate.encryption_mode}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 items-center pt-1 border-t border-[var(--border-color)]">
                    <span className="text-[var(--text-muted)] flex items-center gap-1">
                      <Fingerprint className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>WebAuthn Proof</span>
                    </span>
                    <span className={certificate.webauthn_biometric_attestation?.verified ? 'text-[var(--success)] font-semibold' : 'text-[var(--text-secondary)]'}>
                      {certificate.webauthn_biometric_attestation?.verified ? 'SIGNED' : 'NOT ATTACHED'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[60dvh] flex items-center justify-center font-mono text-xs text-[var(--text-secondary)]">
          Loading BLAKE3 Verifier...
        </div>
      }
    >
      <VerifyPageInner />
    </Suspense>
  );
}
