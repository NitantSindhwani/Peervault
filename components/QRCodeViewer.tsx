'use client';

import { useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { DeviceMobile, Copy, Check } from '@phosphor-icons/react';

export interface QRCodeViewerProps {
  url: string;
  size?: number;
}

export function QRCodeViewer({ url, size = 220 }: QRCodeViewerProps) {
  const [lanOrigin, setLanOrigin] = useState<string | null>(null);
  const [copiedQr, setCopiedQr] = useState(false);

  useEffect(() => {
    let active = true;
    if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      fetch('/api/network-ip')
        .then((res) => res.json())
        .then((data) => {
          if (active && data.lanIp && data.lanIp !== '127.0.0.1') {
            const port = window.location.port ? `:${window.location.port}` : '';
            setLanOrigin(`${window.location.protocol}//${data.lanIp}${port}`);
          }
        })
        .catch(() => {});
    }
    return () => { active = false; };
  }, []);

  const resolvedUrl =
    lanOrigin && typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
      ? url.replace(window.location.origin, lanOrigin)
      : url;

  // Keep ?t=<roomToken> in QR URL so scanning devices immediately pass /api/signal capability checks
  const scannableUrl = resolvedUrl ? resolvedUrl.split('#')[0] : '';
  const receiveSuffix = scannableUrl.includes('/receive/') ? scannableUrl.split('/receive/')[1] : '';
  const roomDisplayId = receiveSuffix.split('?')[0];

  const copyQrLink = () => {
    if (!scannableUrl) return;
    navigator.clipboard.writeText(scannableUrl);
    setCopiedQr(true);
    setTimeout(() => setCopiedQr(false), 1800);
  };

  return (
    <div className="flex flex-col items-center space-y-3 font-mono">
      <div className="p-3.5 bg-white rounded-xl border border-[var(--border-strong)] shadow-md">
        <QRCodeSVG
          value={scannableUrl}
          size={size}
          level="M"
          includeMargin={true}
          marginSize={2}
          bgColor="#FFFFFF"
          fgColor="#0B0B0D"
        />
      </div>

      {roomDisplayId && (
        <div className="text-center space-y-1.5 w-full">
          <span className="text-[10px] text-[var(--text-muted)] uppercase tracking-wider block">
            Room ID
          </span>
          <div className="flex items-center justify-center gap-1.5">
            <div className="text-xs font-semibold text-[var(--text-primary)] bg-[var(--bg-inset)] px-3 py-1 rounded-md border border-[var(--border-color)] select-all">
              {roomDisplayId}
            </div>
            <button
              type="button"
              onClick={copyQrLink}
              title="Copy short QR pair link"
              className="p-1.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--accent)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              {copiedQr ? <Check className="w-3.5 h-3.5 text-[var(--success)]" weight="bold" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
        <DeviceMobile className="w-3.5 h-3.5 text-[var(--accent)]" weight="bold" />
        <span>Scan camera · Instant pairing</span>
      </div>
    </div>
  );
}
