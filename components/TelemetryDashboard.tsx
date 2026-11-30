'use client';

import { useState, useEffect, useMemo } from 'react';
import { Gauge, GitFork } from '@phosphor-icons/react';
import { SpeedGraph } from './SpeedGraph';
import { NodeTopologyCanvas } from './NodeTopologyCanvas';
import { getHardwareCapabilities } from '@/lib/hardware/hardware-detector';

export interface TelemetryData {
  transferSpeedMb: number;
  speedBytesPerSec?: number;
  rttMs: number;
  bbrState: string;
  chunkIndex: number;
  totalChunks: number;
  progressPercent: number;
  connectionType: string;
  merkleVerifiedCount: number;
  memoryUsedMb: number;
  totalBytes?: number;
  chunkSizeBytes?: number;
  merkleRoot?: string | null;
}

export interface TelemetryDashboardProps {
  mock?: boolean;
  liveData?: Partial<TelemetryData>;
}

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize?: number;
  };
}

export function TelemetryDashboard({ mock = true, liveData }: TelemetryDashboardProps) {
  const hw = useMemo(() => getHardwareCapabilities(), []);
  const getRealMemoryMb = () => {
    if (typeof window !== 'undefined') {
      const perf = window.performance as PerformanceWithMemory;
      if (perf?.memory?.usedJSHeapSize) {
        return parseFloat((perf.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1));
      }
    }
    return 24.8;
  };

  const [telemetry, setTelemetry] = useState<TelemetryData>({
    transferSpeedMb: 0,
    rttMs: 0,
    bbrState: 'STARTUP',
    chunkIndex: 0,
    totalChunks: 0,
    progressPercent: 0,
    connectionType: 'direct_host',
    merkleVerifiedCount: 0,
    memoryUsedMb: getRealMemoryMb(),
    chunkSizeBytes: 65408,
  });

  const [speedHistory, setSpeedHistory] = useState<number[]>([]);

  useEffect(() => {
    if (!mock) {
      if (liveData) {
        queueMicrotask(() => {
          setTelemetry((prev) => {
            const rawBytesSec = liveData.speedBytesPerSec;
            const speedMb =
              typeof rawBytesSec === 'number'
                ? parseFloat((rawBytesSec / (1024 * 1024)).toFixed(1))
                : typeof liveData.transferSpeedMb === 'number'
                ? liveData.transferSpeedMb
                : 0;

            const chunkIdx = liveData.chunkIndex ?? prev.chunkIndex;
            const totalChks = liveData.totalChunks ?? prev.totalChunks;
            const verified =
              typeof liveData.merkleVerifiedCount === 'number'
                ? liveData.merkleVerifiedCount
                : liveData.chunkIndex || prev.chunkIndex || 0;
            const currentMemory = getRealMemoryMb();

            return {
              ...prev,
              ...liveData,
              transferSpeedMb: speedMb,
              chunkIndex: chunkIdx,
              totalChunks: totalChks,
              merkleVerifiedCount: verified,
              memoryUsedMb: currentMemory,
            };
          });

          const rawBytesSec = liveData.speedBytesPerSec;
          if (typeof rawBytesSec === 'number') {
            const speedMb = parseFloat((rawBytesSec / (1024 * 1024)).toFixed(1));
            setSpeedHistory((prev) => [...prev.slice(-20), speedMb]);
          }
        });
      }
      return;
    }

    const interval = setInterval(() => {
      setTelemetry((prev) => {
        const nextChunk = Math.min(prev.totalChunks || 1000, prev.chunkIndex + 45);
        const nextProgress = Math.min(100, Math.round((nextChunk / (prev.totalChunks || 1000)) * 100));
        const speedVar = parseFloat((100 + Math.sin(Date.now() / 1000) * 20).toFixed(1));
        const rttVar = parseFloat(Math.max(1, 2.0 + Math.cos(Date.now() / 800) * 0.8).toFixed(1));

        setSpeedHistory((h) => [...h.slice(-20), speedVar]);

        return {
          ...prev,
          transferSpeedMb: speedVar,
          rttMs: rttVar,
          chunkIndex: nextChunk,
          totalChunks: prev.totalChunks || 1000,
          progressPercent: nextProgress,
          merkleVerifiedCount: nextChunk,
          memoryUsedMb: parseFloat((45 + Math.sin(Date.now() / 2000) * 5).toFixed(1)),
        };
      });
    }, 500);

    return () => clearInterval(interval);
  }, [mock, liveData]);

  return (
    <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-color)] p-6 space-y-5 shadow-md">
      
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-color)] pb-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] flex items-center justify-center text-[var(--accent)]">
            <Gauge className="w-5 h-5" weight="bold" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)] font-display">
              Live Transfer Telemetry
            </h3>
            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
              WebRTC DataChannel · {hw.cpuCores} Threads · {hw.ramGB} GB RAM
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px]">
          <span className="px-2.5 py-1 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-secondary)]">
            {telemetry.bbrState}
          </span>
          <span className="px-2.5 py-1 rounded bg-[var(--success)]/10 text-[var(--success)] border border-[var(--success)]/30 font-semibold">
            {telemetry.connectionType}
          </span>
        </div>
      </div>

      {/* Topology Canvas */}
      <NodeTopologyCanvas
        speedBytesPerSec={telemetry.transferSpeedMb * 1024 * 1024}
        rttMs={telemetry.rttMs}
      />

      {/* Key Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[var(--bg-inset)] p-4 rounded-md border border-[var(--border-color)] space-y-2">
          <span className="text-[11px] font-mono text-[var(--text-muted)] uppercase tracking-wider block">
            Throughput
          </span>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
              {telemetry.transferSpeedMb}
            </span>
            <span className="text-xs text-[var(--accent)] font-semibold">MB/s</span>
            <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
              ({(telemetry.transferSpeedMb * 8).toFixed(0)} Mbps)
            </span>
          </div>
          <SpeedGraph data={speedHistory} height={30} />
        </div>

        <div className="bg-[var(--bg-inset)] p-4 rounded-md border border-[var(--border-color)] space-y-1">
          <span className="text-[11px] font-mono text-[var(--text-muted)] uppercase tracking-wider block">
            Round Trip Time
          </span>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
              {telemetry.rttMs}
            </span>
            <span className="text-xs text-[var(--success)]">ms</span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] pt-3">Control channel RTT</p>
        </div>

        <div className="bg-[var(--bg-inset)] p-4 rounded-md border border-[var(--border-color)] space-y-1">
          <span className="text-[11px] font-mono text-[var(--text-muted)] uppercase tracking-wider block">
            JS Heap Memory
          </span>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
              {telemetry.memoryUsedMb}
            </span>
            <span className="text-xs text-[var(--text-secondary)]">MB</span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] pt-3">Paged disk streaming</p>
        </div>
      </div>

      {/* Merkle Integrity Progress */}
      <div className="bg-[var(--bg-inset)] p-4 rounded-md border border-[var(--border-color)] space-y-3 font-mono text-xs">
        <div className="flex justify-between items-center">
          <span className="text-[var(--text-primary)] font-semibold flex items-center gap-2">
            <GitFork className="w-4 h-4 text-[var(--accent)]" weight="bold" />
            BLAKE3 Merkle Integrity
          </span>
          <span className="text-[var(--accent)] font-semibold tabular-nums">
            {(Math.round(telemetry.progressPercent * 10) / 10).toFixed(1)}% Complete
          </span>
        </div>

        <div className="w-full bg-[var(--bg-surface)] border border-[var(--border-color)] h-2.5 rounded-full overflow-hidden">
          <div
            className="bg-[var(--accent)] h-full transition-all duration-200"
            style={{ width: `${telemetry.progressPercent}%` }}
          />
        </div>

        <div className="flex justify-between text-[11px] text-[var(--text-secondary)] tabular-nums">
          <span>
            Verified Leaves: {telemetry.merkleVerifiedCount.toLocaleString()} / {telemetry.totalChunks.toLocaleString()}
          </span>
          <span>Chunk: {Math.round((telemetry.chunkSizeBytes ?? 65408) / 1024)} KB</span>
        </div>

        {liveData?.merkleRoot && (
          <div className="pt-2 border-t border-[var(--border-color)] flex items-center justify-between gap-3 text-[11px]">
            <span className="text-[var(--text-muted)] shrink-0">BLAKE3 Root</span>
            <code data-testid="sender-merkle-root" className="text-[var(--success)] truncate">
              {liveData.merkleRoot}
            </code>
          </div>
        )}
      </div>

    </div>
  );
}
