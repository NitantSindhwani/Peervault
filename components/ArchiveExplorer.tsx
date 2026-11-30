'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import JSZip from 'jszip';
import {
  FileZip,
  File as FileIcon,
  DownloadSimple,
  Eye,
  X,
  Image as ImageIcon,
  FilmStrip,
  FileText,
  MusicNotes,
  MagnifyingGlass,
  ShieldCheck,
  Copy,
  Check,
} from '@phosphor-icons/react';
import { formatBytes } from '@/lib/utils/format';
import { computeFileMerkleRoot } from '@/lib/crypto/merkle';
import { MediaPlayer } from '@/components/MediaPlayer';

interface ArchiveEntry {
  path: string;
  name: string;
  size: number;
  zipObject: JSZip.JSZipObject;
}

interface ArchiveExplorerProps {
  blobUrl: string;
  fileName: string;
  fileSize: number;
}

const MAX_INSPECTABLE_ZIP_BYTES = 256 * 1024 * 1024;

function inferMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'mp4': return 'video/mp4';
    case 'webm': return 'video/webm';
    case 'mov': return 'video/quicktime';
    case 'mp3': return 'audio/mpeg';
    case 'wav': return 'audio/wav';
    case 'ogg': return 'audio/ogg';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'png': return 'image/png';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    case 'svg': return 'image/svg+xml';
    case 'txt':
    case 'md':
    case 'json':
    case 'ts':
    case 'js':
    case 'py':
    case 'css':
    case 'html':
    case 'csv':
    case 'log':
      return 'text/plain';
    case 'pdf': return 'application/pdf';
    default: return 'application/octet-stream';
  }
}

export function ArchiveExplorer({ blobUrl, fileName, fileSize }: ArchiveExplorerProps) {
  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [entryHashes, setEntryHashes] = useState<Record<string, string>>({});
  const [hashingPath, setHashingPath] = useState<string | null>(null);
  const [copiedHashPath, setCopiedHashPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<{
    entry: ArchiveEntry;
    mime: string;
    url: string | null;
    text: string | null;
  } | null>(null);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => entry.path.toLowerCase().includes(q));
  }, [entries, searchQuery]);

  const activePreviewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadArchive() {
      if (fileSize > MAX_INSPECTABLE_ZIP_BYTES) {
        if (active) {
          setError('Archive exceeds 256 MB browser preview cap. Save the ZIP to extract locally.');
          setLoading(false);
        }
        return;
      }

      try {
        const res = await fetch(blobUrl);
        const buf = await res.arrayBuffer();
        const zip = await JSZip.loadAsync(buf);
        const list: ArchiveEntry[] = [];

        zip.forEach((relativePath, zipEntry) => {
          if (zipEntry.dir) return;
          const uncompressedSize =
            (zipEntry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
          list.push({
            path: relativePath,
            name: relativePath.split('/').pop() || relativePath,
            size: uncompressedSize,
            zipObject: zipEntry,
          });
        });

        list.sort((a, b) => a.path.localeCompare(b.path));
        if (active) {
          setEntries(list);
          setLoading(false);
        }
      } catch {
        if (active) {
          setError('Could not index archive entries in browser.');
          setLoading(false);
        }
      }
    }

    void loadArchive();

    return () => {
      active = false;
      if (activePreviewUrlRef.current) {
        try { URL.revokeObjectURL(activePreviewUrlRef.current); } catch {}
        activePreviewUrlRef.current = null;
      }
    };
  }, [blobUrl, fileSize]);

  const openEntryPreview = async (entry: ArchiveEntry) => {
    if (activePreviewUrlRef.current) {
      try { URL.revokeObjectURL(activePreviewUrlRef.current); } catch {}
      activePreviewUrlRef.current = null;
    }

    const mime = inferMime(entry.name);
    if (mime === 'text/plain') {
      const text = await entry.zipObject.async('string');
      setPreviewItem({ entry, mime, url: null, text: text.slice(0, 100_000) });
      return;
    }

    const rawBlob = await entry.zipObject.async('blob');
    const typedBlob = rawBlob.type ? rawBlob : rawBlob.slice(0, rawBlob.size, mime);
    const url = URL.createObjectURL(typedBlob);
    activePreviewUrlRef.current = url;
    setPreviewItem({ entry, mime, url, text: null });
  };

  const downloadEntry = async (entry: ArchiveEntry) => {
    const mime = inferMime(entry.name);
    const rawBlob = await entry.zipObject.async('blob');
    const typedBlob = rawBlob.type ? rawBlob : rawBlob.slice(0, rawBlob.size, mime);
    const url = URL.createObjectURL(typedBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = entry.name;
    a.click();
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch {}
    }, 1000);
  };

  const computeEntryHash = async (entry: ArchiveEntry) => {
    setHashingPath(entry.path);
    try {
      const buf = await entry.zipObject.async('arraybuffer');
      const result = await computeFileMerkleRoot(new Blob([buf]));
      setEntryHashes((prev) => ({ ...prev, [entry.path]: result.merkleRoot }));
    } finally {
      setHashingPath(null);
    }
  };

  const copyEntryHash = (path: string, hash: string) => {
    navigator.clipboard.writeText(hash);
    setCopiedHashPath(path);
    setTimeout(() => setCopiedHashPath(null), 1500);
  };

  const closePreview = () => {
    if (activePreviewUrlRef.current) {
      try { URL.revokeObjectURL(activePreviewUrlRef.current); } catch {}
      activePreviewUrlRef.current = null;
    }
    setPreviewItem(null);
  };

  return (
    <div className="bg-[var(--bg-inset)] border border-[var(--border-color)] rounded-lg overflow-hidden space-y-0">
      <div className="px-4 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)] min-w-0">
          <FileZip className="w-4 h-4 text-[var(--accent)] shrink-0" weight="bold" />
          <span className="truncate max-w-[260px]">Archive Contents · {fileName}</span>
        </div>
        <div className="flex items-center gap-2.5">
          {entries.length > 0 && (
            <div className="relative">
              <MagnifyingGlass className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="archive-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter entries..."
                aria-label="Filter archive entries"
                className="pl-7 pr-2.5 py-1 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] w-40 sm:w-48"
              />
            </div>
          )}
          <span className="font-mono text-[11px] text-[var(--text-secondary)] shrink-0 tabular-nums">
            {loading
              ? 'Indexing...'
              : searchQuery.trim()
              ? `${filteredEntries.length}/${entries.length} files`
              : `${entries.length} files`}
          </span>
        </div>
      </div>

      {error ? (
        <div className="p-4 text-xs text-[var(--text-secondary)]">{error}</div>
      ) : loading ? (
        <div className="p-4 text-xs font-mono text-[var(--text-secondary)]">Reading ZIP index...</div>
      ) : entries.length === 0 ? (
        <div className="p-4 text-xs text-[var(--text-secondary)]">Archive contains 0 files.</div>
      ) : filteredEntries.length === 0 ? (
        <div className="p-4 text-xs font-mono text-[var(--text-secondary)]">No archive entries match &ldquo;{searchQuery.trim()}&rdquo;.</div>
      ) : (
        <div className="divide-y divide-[var(--border-color)]/60 max-h-72 overflow-y-auto">
          {filteredEntries.map((entry) => {
            const mime = inferMime(entry.name);
            const isPreviewable =
              mime.startsWith('image/') ||
              mime.startsWith('video/') ||
              mime.startsWith('audio/') ||
              mime === 'text/plain' ||
              mime === 'application/pdf';
            const slashIndex = entry.path.lastIndexOf('/');
            const folderPrefix = slashIndex > 0 ? entry.path.slice(0, slashIndex + 1) : '';
            const computedHash = entryHashes[entry.path];

            return (
              <div
                key={entry.path}
                data-testid="archive-entry-row"
                className="px-4 py-2.5 hover:bg-[var(--bg-surface)]/50 transition-colors text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {mime.startsWith('video/') ? (
                      <FilmStrip className="w-4 h-4 text-[var(--accent)] shrink-0" weight="bold" />
                    ) : mime.startsWith('image/') ? (
                      <ImageIcon className="w-4 h-4 text-[var(--success)] shrink-0" weight="bold" />
                    ) : mime.startsWith('audio/') ? (
                      <MusicNotes className="w-4 h-4 text-[var(--accent)] shrink-0" weight="bold" />
                    ) : mime === 'text/plain' ? (
                      <FileText className="w-4 h-4 text-[var(--text-primary)] shrink-0" weight="bold" />
                    ) : (
                      <FileIcon className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    )}
                    <div className="min-w-0 flex items-center gap-1.5 font-mono text-[11px] truncate">
                      {folderPrefix && (
                        <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-color)] text-[10px] text-[var(--text-muted)] shrink-0">
                          {folderPrefix}
                        </span>
                      )}
                      <span className="text-[var(--text-primary)] truncate">{entry.name}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 font-mono">
                    {entry.size > 0 && (
                      <span className="text-[10px] text-[var(--text-muted)] tabular-nums mr-1">
                        {formatBytes(entry.size)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void computeEntryHash(entry)}
                      disabled={hashingPath === entry.path}
                      className="px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--success)] text-[10px] text-[var(--text-primary)] flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      title="Compute BLAKE3 Merkle Root for this entry"
                    >
                      <ShieldCheck className="w-3 h-3 text-[var(--success)]" />
                      <span>{hashingPath === entry.path ? '...' : 'BLAKE3'}</span>
                    </button>
                    {isPreviewable && (
                      <button
                        type="button"
                        onClick={() => void openEntryPreview(entry)}
                        className="px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--accent)] text-[10px] text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3 h-3 text-[var(--accent)]" />
                        <span>Preview</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void downloadEntry(entry)}
                      className="px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--border-strong)] text-[10px] text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
                    >
                      <DownloadSimple className="w-3 h-3" />
                      <span>Extract</span>
                    </button>
                  </div>
                </div>

                {computedHash && (
                  <div
                    data-testid="archive-entry-hash"
                    className="ml-6 px-2.5 py-1.5 rounded bg-[var(--bg-surface)] border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]"
                  >
                    <span className="text-[var(--success)] break-all">BLAKE3: {computedHash}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyEntryHash(entry.path, computedHash)}
                        className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
                      >
                        {copiedHashPath === entry.path ? (
                          <Check className="w-3 h-3 text-[var(--success)]" weight="bold" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedHashPath === entry.path ? 'Copied' : 'Copy'}</span>
                      </button>
                      <Link
                        href={`/verify?root=${encodeURIComponent(computedHash)}`}
                        className="text-[var(--accent)] hover:underline"
                      >
                        Verify
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {previewItem && (
        <div className="border-t border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-mono text-[11px] font-semibold text-[var(--accent)] truncate">
              {previewItem.entry.path}
            </span>
            <button
              type="button"
              onClick={closePreview}
              aria-label="Close entry preview"
              className="p-1 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {previewItem.mime.startsWith('image/') && previewItem.url && (
            <div className="flex justify-center bg-black/60 rounded-md p-2">
              <img src={previewItem.url} alt={previewItem.entry.name} className="max-h-[340px] object-contain rounded" />
            </div>
          )}

          {(previewItem.mime.startsWith('video/') || previewItem.mime.startsWith('audio/')) && previewItem.url && (
            <MediaPlayer
              key={previewItem.url}
              src={previewItem.url}
              fileName={previewItem.entry.name}
              fileSize={previewItem.entry.size}
              mimeType={previewItem.mime}
              type={previewItem.mime.startsWith('video/') ? 'video' : 'audio'}
            />
          )}

          {previewItem.mime === 'application/pdf' && previewItem.url && (
            <iframe
              src={previewItem.url}
              title={previewItem.entry.name}
              className="w-full h-[380px] rounded border border-[var(--border-color)] bg-white"
            />
          )}

          {previewItem.text !== null && (
            <pre className="p-3 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-[11px] text-[var(--text-primary)] max-h-64 overflow-auto whitespace-pre-wrap break-words">
              {previewItem.text}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
