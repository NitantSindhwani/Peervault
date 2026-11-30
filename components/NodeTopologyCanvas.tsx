'use client';

import { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  progress: number;
  speed: number;
  size: number;
}

export function NodeTopologyCanvas({
  speedBytesPerSec = 0,
  rttMs = 0,
  active = true,
}: {
  speedBytesPerSec?: number;
  rttMs?: number;
  active?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const metricsRef = useRef({ speedBytesPerSec, rttMs, active });

  useEffect(() => {
    metricsRef.current = { speedBytesPerSec, rttMs, active };
  }, [speedBytesPerSec, rttMs, active]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;
    let logicalWidth = canvas.parentElement?.clientWidth || 800;
    const logicalHeight = 200;

    const setCanvasDimensions = () => {
      if (!canvas || !canvas.parentElement) return;
      logicalWidth = canvas.parentElement.clientWidth;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = logicalWidth * dpr;
      canvas.height = logicalHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    setCanvasDimensions();
    window.addEventListener('resize', setCanvasDimensions);

    const particleCount = 24;
    const particles: Particle[] = [];

    for (let i = 0; i < particleCount; i++) {
      particles.push({
        x: logicalWidth * 0.18,
        y: logicalHeight * 0.52,
        progress: Math.random(),
        speed: 0.005 + Math.random() * 0.007,
        size: 2 + Math.random() * 1.5,
      });
    }

    let pulse = 0;

    const render = () => {
      const { speedBytesPerSec: currentSpeed, rttMs: currentRtt, active: isCurrentlyActive } = metricsRef.current;
      ctx.clearRect(0, 0, logicalWidth, logicalHeight);
      pulse += 0.03;

      const sender = { x: logicalWidth * 0.16, y: logicalHeight * 0.56 };
      const receiver = { x: logicalWidth * 0.84, y: logicalHeight * 0.56 };
      const controlY = logicalHeight * 0.16;

      // Primary data arc
      ctx.beginPath();
      ctx.moveTo(sender.x, sender.y);
      ctx.quadraticCurveTo(logicalWidth * 0.5, controlY, receiver.x, receiver.y);
      ctx.strokeStyle = isCurrentlyActive ? 'rgba(255, 84, 36, 0.35)' : 'rgba(154, 152, 146, 0.18)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Secondary control channel line
      ctx.beginPath();
      ctx.moveTo(sender.x, sender.y + 14);
      ctx.lineTo(receiver.x, receiver.y + 14);
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Moving packet indicators
      particles.forEach((p) => {
        if (isCurrentlyActive) {
          p.progress += p.speed * (currentSpeed > 0 ? 1.5 : 0.35);
          if (p.progress >= 1) p.progress = 0;
        }

        const t = p.progress;
        p.x = (1 - t) * (1 - t) * sender.x + 2 * (1 - t) * t * (logicalWidth * 0.5) + t * t * receiver.x;
        p.y = (1 - t) * (1 - t) * sender.y + 2 * (1 - t) * t * controlY + t * t * receiver.y;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fillStyle = isCurrentlyActive ? 'rgba(255, 84, 36, 0.92)' : 'rgba(154, 152, 146, 0.3)';
        ctx.fill();
      });

      // Sender Node
      const senderPulseRadius = 18 + Math.sin(pulse) * 3;
      ctx.beginPath();
      ctx.arc(sender.x, sender.y, senderPulseRadius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 84, 36, 0.35)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sender.x, sender.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#FF5424';
      ctx.fill();

      ctx.font = '600 11px var(--font-mono, monospace)';
      ctx.fillStyle = '#F3F2EE';
      ctx.textAlign = 'center';
      ctx.fillText('LOCAL PEER', sender.x, sender.y + 34);

      // Receiver Node
      const receiverPulseRadius = 18 + Math.cos(pulse) * 3;
      ctx.beginPath();
      ctx.arc(receiver.x, receiver.y, receiverPulseRadius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(receiver.x, receiver.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#22C55E';
      ctx.fill();

      ctx.font = '600 11px var(--font-mono, monospace)';
      ctx.fillStyle = '#F3F2EE';
      ctx.fillText(`REMOTE (${Math.round(currentRtt)} ms)`, receiver.x, receiver.y + 34);

      // Center Throughput Readout Badge
      const midX = logicalWidth * 0.5;
      const midY = logicalHeight * 0.3;
      ctx.fillStyle = '#131316';
      ctx.strokeStyle = '#383842';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(midX - 68, midY - 13, 136, 26, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#F3F2EE';
      ctx.font = '600 11px var(--font-mono, monospace)';
      const mbps = (currentSpeed / (1024 * 1024)).toFixed(1);
      ctx.fillText(`${mbps} MB/s`, midX, midY + 4);

      animationFrameId = requestAnimationFrame(render);
    };

    render();

    return () => {
      window.removeEventListener('resize', setCanvasDimensions);
      cancelAnimationFrame(animationFrameId);
    };
  }, []);

  return (
    <div className="w-full relative bg-[var(--bg-inset)] border border-[var(--border-color)] rounded-lg p-3 overflow-hidden">
      <div className="flex items-center justify-between font-mono text-[11px] text-[var(--text-secondary)] mb-2 px-1">
        <span className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
          <span className="w-2 h-2 rounded-full bg-[var(--success)]" />
          WebRTC Link Topology
        </span>
        <span className="text-[var(--text-muted)]">Direct SCTP</span>
      </div>
      <canvas ref={canvasRef} className="w-full h-[200px] block rounded-md bg-[var(--bg-main)]" />
    </div>
  );
}
