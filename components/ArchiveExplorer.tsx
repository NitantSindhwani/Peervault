'use client';

import { useState, useEffect, useRef } from 'react';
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
} from '@phosphor-icons/react';
import { formatBytes } from '@/lib/utils/format';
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<{
    entry: ArchiveEntry;
    mime: string;
    url: string | null;
    text: string | null;
  } | null>(null);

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

  const closePreview = () => {
    if (activePreviewUrlRef.current) {
      try { URL.revokeObjectURL(activePreviewUrlRef.current); } catch {}
      activePreviewUrlRef.current = null;
    }
    setPreviewItem(null);
  };

  return (
    <div className="bg-[var(--bg-inset)] border border-[var(--border-color)] rounded-lg overflow-hidden space-y-0">
      <div className="px-4 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-color)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <FileZip className="w-4 h-4 text-[var(--accent)]" weight="bold" />
          <span className="truncate max-w-[260px]">Archive Contents · {fileName}</span>
        </div>
        <span className="font-mono text-[11px] text-[var(--text-secondary)]">
          {loading ? 'Indexing...' : `${entries.length} files`}
        </span>
      </div>

      {error ? (
        <div className="p-4 text-xs text-[var(--text-secondary)]">{error}</div>
      ) : loading ? (
        <div className="p-4 text-xs font-mono text-[var(--text-secondary)]">Reading ZIP index...</div>
      ) : entries.length === 0 ? (
        <div className="p-4 text-xs text-[var(--text-secondary)]">Archive contains 0 files.</div>
      ) : (
        <div className="divide-y divide-[var(--border-color)]/60 max-h-64 overflow-y-auto">
          {entries.map((entry) => {
            const mime = inferMime(entry.name);
            const isPreviewable =
              mime.startsWith('image/') ||
              mime.startsWith('video/') ||
              mime.startsWith('audio/') ||
              mime === 'text/plain' ||
              mime === 'application/pdf';

            return (
              <div
                key={entry.path}
                className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[var(--bg-surface)]/50 transition-colors text-xs"
              >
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
                  <span className="font-mono text-[11px] text-[var(--text-primary)] truncate">
                    {entry.path}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0 font-mono">
                  {entry.size > 0 && (
                    <span className="text-[10px] text-[var(--text-muted)] tabular-nums">
                      {formatBytes(entry.size)}
                    </span>
                  )}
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
