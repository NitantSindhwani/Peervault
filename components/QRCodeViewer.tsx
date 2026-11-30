'use client';

import { useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { DeviceMobile } from '@phosphor-icons/react';

export interface QRCodeViewerProps {
  url: string;
  size?: number;
}

export function QRCodeViewer({ url, size = 220 }: QRCodeViewerProps) {
  const [lanOrigin, setLanOrigin] = useState<string | null>(null);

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

  const scannableUrl = resolvedUrl ? resolvedUrl.split('#')[0] : '';

  return (
    <div className="flex flex-col items-center space-y-3 font-mono">
      <div className="p-3 bg-white rounded-lg border border-[var(--border-strong)] shadow-sm">
        <QRCodeSVG
          value={scannableUrl}
          size={size}
          level="L"
          includeMargin={true}
          marginSize={2}
          bgColor="#FFFFFF"
          fgColor="#0B0B0D"
        />
      </div>

      {scannableUrl.includes('/receive/') && (
        <div className="text-center space-y-1">
          <span className="text-[10px] text-[var(--text-muted)] uppercase tracking-wider block">
            Room Code
          </span>
          <div className="text-xs font-semibold text-[var(--text-primary)] bg-[var(--bg-inset)] px-3 py-1 rounded-md border border-[var(--border-color)] select-all">
            {scannableUrl.split('/receive/')[1]}
          </div>
        </div>
      )}

      <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
        <DeviceMobile className="w-3.5 h-3.5 text-[var(--accent)]" weight="bold" />
        <span>Scan with phone camera</span>
      </div>
    </div>
  );
}
