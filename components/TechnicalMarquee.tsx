'use client';

export function TechnicalMarquee() {
  const specs = [
    { label: 'Transport', value: 'WebRTC 4-Lane SCTP' },
    { label: 'Key Exchange', value: 'ECDH + ML-KEM-1024' },
    { label: 'Integrity', value: 'Chunked BLAKE3 Merkle' },
    { label: 'Disk Paging', value: 'OPFS & IndexedDB' },
  ];

  return (
    <section aria-label="Core Protocol Specifications" className="border-b border-[var(--border-color)] bg-[var(--bg-inset)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 lg:divide-x divide-[var(--border-color)]">
          {specs.map((spec) => (
            <div key={spec.label} className="py-5 sm:px-6 first:pl-0 last:pr-0 space-y-1">
              <div className="font-mono text-[11px] text-[var(--text-muted)] uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]/80" />
                <span>{spec.label}</span>
              </div>
              <div className="font-display text-sm sm:text-base font-semibold text-[var(--text-primary)]">
                {spec.value}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
