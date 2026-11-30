'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  UploadSimple,
  ShieldCheck,
  Lightning,
  Copy,
  Check,
  Folder,
  Timer,
  ArrowsClockwise,
  CheckCircle,
  FileZip,
  Warning,
  X,
  FilmStrip,
  Trash,
  Eye,
  EyeSlash,
  LockKey,
  StopCircle,
  FileText,
  DownloadSimple,
} from '@phosphor-icons/react';
import { QRCodeViewer } from '@/components/QRCodeViewer';
import { TelemetryDashboard } from '@/components/TelemetryDashboard';
import { FolderTreeViewer } from '@/components/FolderTreeViewer';
import { PeerChatPanel } from '@/components/PeerChatPanel';
import { useTransfer } from '@/lib/hooks/useTransfer';
import { buildDirectoryTree, filterSelectedFiles, getAllDroppedFiles, FileTreeNode } from '@/lib/utils/folder-walker';
import { archiveFilesToZip } from '@/lib/zip/zip-archiver';
import { stripFileMetadata } from '@/lib/crypto/metadata';
import { checkFeatureAccess } from '@/lib/billing/entitlements';
import { sfx } from '@/lib/audio/sfx';
import { formatBytes, formatDuration, evaluatePassphraseStrength } from '@/lib/utils/format';

function inferMimeFromFileName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'mp4': return 'video/mp4';
    case 'webm': return 'video/webm';
    case 'mov': return 'video/quicktime';
    case 'mkv': return 'video/x-matroska';
    case 'm4v': return 'video/x-m4v';
    case 'avi': return 'video/x-msvideo';
    case '3gp': return 'video/3gpp';
    case 'ogv': return 'video/ogg';
    case 'mp3': return 'audio/mpeg';
    case 'wav': return 'audio/wav';
    case 'ogg': return 'audio/ogg';
    case 'm4a': return 'audio/x-m4a';
    case 'flac': return 'audio/flac';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'png': return 'image/png';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    case 'pdf': return 'application/pdf';
    case 'zip': return 'application/zip';
    default: return 'application/octet-stream';
  }
}

export default function SendPage() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [resolvedSize, setResolvedSize] = useState<number>(0);
  const [isInspectingFile, setIsInspectingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const [workbenchMode, setWorkbenchMode] = useState<'files' | 'note'>('files');
  const [noteTitle, setNoteTitle] = useState('secret-note.txt');
  const [noteBody, setNoteBody] = useState('');

  const [mediaMeta, setMediaMeta] = useState<{ width?: number; height?: number; durationSec?: number; unplayable?: boolean }>({});

  const [isDragOver, setIsDragOver] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [usePostQuantum, setUsePostQuantum] = useState(false);
  const [scrubMetadata, setScrubMetadata] = useState(false);
  const [scrubbedFields, setScrubbedFields] = useState<string[] | null>(null);
  const [ttlHours, setTtlHours] = useState(24);
  const [maxDownloads, setMaxDownloads] = useState(1);

  // Batch & Zip Archive state
  const [isZipEnabled, setIsZipEnabled] = useState(false);
  const [showZipModal, setShowZipModal] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [zipProgress, setZipProgress] = useState(0);
  const [zipStatusText, setZipStatusText] = useState('');

  // Folder Slicer state
  const [directoryNodes, setDirectoryNodes] = useState<FileTreeNode[] | null>(null);
  const [rawFiles, setRawFiles] = useState<File[]>([]);
  const [copied, setCopied] = useState(false);

  const {
    state,
    errorMsg,
    roomId,
    shareUrl,
    telemetry,
    securityCode,
    encryptionMode,
    chatMessages,
    resumedChunks,
    peerPresence,
    startSender,
    abortTransfer,
    resetTransfer,
    sendChatMessage,
    buildDiagnosticsJson,
  } = useTransfer({
    role: 'sender',
    file: selectedFile,
    passphrase,
    useOpaque: true,
    usePostQuantum,
    enableStaging: true,
    ttlHours,
    maxDownloads,
  });

  const isTransferring = state !== 'idle';

  // Derive local ObjectURL for inline media verification and revoke on cleanup
  const previewUrl = useMemo(() => {
    if (
      typeof window === 'undefined' ||
      !selectedFile ||
      rawFiles.length > 1 ||
      directoryNodes !== null ||
      selectedFile.size === 0
    ) {
      return null;
    }
    const name = selectedFile.name;
    const type = selectedFile.type || inferMimeFromFileName(name);
    const isPreviewable =
      type.startsWith('video/') ||
      type.startsWith('image/') ||
      type.startsWith('audio/') ||
      /\.(mp4|webm|mov|mkv|m4v|ogv|3gp|avi|jpg|jpeg|png|webp|gif|svg|mp3|wav|ogg|m4a|flac|opus)$/i.test(name);
    return isPreviewable ? URL.createObjectURL(selectedFile) : null;
  }, [selectedFile, rawFiles.length, directoryNodes]);

  useEffect(() => {
    if (!previewUrl) return;
    return () => {
      try {
        URL.revokeObjectURL(previewUrl);
      } catch {}
    };
  }, [previewUrl]);

  const noteBytes = useMemo(() => new TextEncoder().encode(noteBody).byteLength, [noteBody]);
  const passphraseStrength = useMemo(() => evaluatePassphraseStrength(passphrase), [passphrase]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (state === 'streaming' || state === 'connected') {
      document.title = `Streaming ${Math.round(telemetry.progressPercent)}% · PeerVault`;
    } else if (state === 'complete') {
      document.title = 'Transfer Complete · PeerVault';
    } else if (state === 'waiting_peer') {
      document.title = peerPresence.peerDetected
        ? 'Recipient Paired · PeerVault'
        : 'Waiting for Recipient · PeerVault';
    } else if (state === 'negotiating') {
      document.title = 'Connecting Peer · PeerVault';
    } else {
      document.title = 'Send File · PeerVault';
    }
    return () => {
      document.title = 'PeerVault — Zero-Knowledge Direct P2P Transfers';
    };
  }, [state, telemetry.progressPercent, peerPresence.peerDetected]);

  const downloadSenderDiagnostics = () => {
    const jsonText = buildDiagnosticsJson();
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `peervault-diagnostics-sender-${roomId || 'session'}.json`;
    a.click();
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch {}
    }, 1000);
  };

  const handleSendAnotherFile = () => {
    resetTransfer();
    setSelectedFile(null);
    setResolvedSize(0);
    setIsInspectingFile(false);
    setFileError(null);
    setRawFiles([]);
    setDirectoryNodes(null);
    setMediaMeta({});
    setScrubbedFields(null);
    setNoteBody('');
  };

  /**
   * File & Folder Selection Handler with Async Size Recovery
   */
  const handleBatchFileSelect = useCallback(async (files: FileList | File[]) => {
    const filesArray = Array.from(files);
    if (filesArray.length === 0) return;

    resetTransfer();
    setFileError(null);
    setMediaMeta({});
    setScrubbedFields(null);

    const isSingleRootFile = filesArray.length === 1 && !filesArray[0].webkitRelativePath?.includes('/');

    if (isSingleRootFile) {
      const f = filesArray[0];
      setDirectoryNodes(null);
      setIsZipEnabled(false);
      setShowZipModal(false);

      if (f.size > 0) {
        // Preserve native OS/mobile File handle without copying/wrapping bytes
        setSelectedFile(f);
        setRawFiles([f]);
        setResolvedSize(f.size);
        setIsInspectingFile(false);
      } else {
        // Recover true byte size from OS/mobile/cloud-backed File handles that report size === 0
        setSelectedFile(f);
        setRawFiles([f]);
        setResolvedSize(0);
        setIsInspectingFile(true);
        try {
          const buf = await f.arrayBuffer();
          if (buf.byteLength > 0) {
            const recoveredFile = new File([buf], f.name, {
              type: f.type || inferMimeFromFileName(f.name),
              lastModified: f.lastModified,
            });
            setSelectedFile(recoveredFile);
            setRawFiles([recoveredFile]);
            setResolvedSize(recoveredFile.size);
          } else {
            setFileError('This file is 0 bytes on disk and contains no data to transfer.');
          }
        } catch {
          setFileError('Unable to read file bytes from disk. Check file permissions or download it locally first.');
        } finally {
          setIsInspectingFile(false);
        }
      }
    } else {
      // Multi-file or folder batch
      setRawFiles(filesArray);
      setIsZipEnabled(false); // Default: 0s Store Mode (fast container packing without DEFLATE CPU stall)
      setShowZipModal(false);
      setIsInspectingFile(false);

      const tree = buildDirectoryTree(filesArray);
      setDirectoryNodes(tree);

      const totalBatchSize = filesArray.reduce((acc, f) => acc + f.size, 0);
      const relativePath = filesArray[0]?.webkitRelativePath;
      let batchName = '';

      if (relativePath && relativePath.includes('/')) {
        batchName = `${relativePath.split('/')[0]}.zip`;
      } else {
        const firstName = filesArray[0].name.replace(/\.[^/.]+$/, '');
        batchName = filesArray.length === 2
          ? `${firstName}_and_1_other_file.zip`
          : `${firstName}_and_${filesArray.length - 1}_other_files.zip`;
      }

      const displayMetaFile = new File([], batchName, { type: 'application/zip' });
      Object.defineProperty(displayMetaFile, 'size', { value: totalBatchSize, configurable: true, writable: true });
      setSelectedFile(displayMetaFile);
      setResolvedSize(totalBatchSize);
    }
  }, [resetTransfer]);

  // PWA File Handling Launch Consumer
  useEffect(() => {
    interface LaunchQueueWindow {
      launchQueue?: {
        setConsumer: (cb: (params: { files?: Array<{ getFile: () => Promise<File> }> }) => Promise<void> | void) => void;
      };
    }
    const win = typeof window !== 'undefined' ? (window as unknown as LaunchQueueWindow) : null;
    if (win?.launchQueue) {
      win.launchQueue.setConsumer(async (launchParams) => {
        if (launchParams.files && launchParams.files.length > 0) {
          const handle = launchParams.files[0];
          const file = await handle.getFile();
          void handleBatchFileSelect([file]);
        }
      });
    }
  }, [handleBatchFileSelect]);

  // Clipboard Ctrl+V / Cmd+V file & screenshot paste support on workbench
  useEffect(() => {
    if (workbenchMode !== 'files' || isTransferring) return;
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const items = e.clipboardData?.files;
      if (items && items.length > 0) {
        e.preventDefault();
        void handleBatchFileSelect(items);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [workbenchMode, isTransferring, handleBatchFileSelect]);

  const handleFolderSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleBatchFileSelect(e.target.files);
    }
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    try {
      const droppedFiles = await getAllDroppedFiles(e.dataTransfer);
      if (droppedFiles.length > 0) {
        void handleBatchFileSelect(droppedFiles);
      }
    } catch {
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        void handleBatchFileSelect(e.dataTransfer.files);
      }
    }
  };

  const handleStartTransfer = async () => {
    if (workbenchMode === 'note') {
      if (!noteBody.trim() && noteBytes === 0) return;
      const safeName = noteTitle.trim() || 'secret-note.txt';
      const noteMime = inferMimeFromFileName(safeName);
      const effectiveMime = noteMime === 'application/octet-stream' ? 'text/plain' : noteMime;
      const noteFile = new File([noteBody], safeName, {
        type: effectiveMime,
        lastModified: Date.now(),
      });
      setSelectedFile(noteFile);
      setRawFiles([noteFile]);
      setDirectoryNodes(null);
      setResolvedSize(noteFile.size);
      sfx.playSuccess();
      void startSender(noteFile);
      return;
    }

    if (!selectedFile && rawFiles.length === 0) return;
    if (isInspectingFile || fileError) return;

    const isMultiFileOrDir =
      rawFiles.length > 1 ||
      (rawFiles.length === 1 && Boolean(rawFiles[0].webkitRelativePath?.includes('/')));

    if (!isMultiFileOrDir) {
      let directFile = rawFiles[0] || selectedFile;
      if (directFile && directFile.size > 0) {
        const mime = directFile.type || inferMimeFromFileName(directFile.name);
        const supportsScrub =
          directFile.size <= 50 * 1024 * 1024 &&
          (mime.includes('jpeg') || mime.includes('jpg') || mime.includes('png') || mime.includes('pdf'));
        if (scrubMetadata && supportsScrub) {
          try {
            const rawBuf = await directFile.arrayBuffer();
            const { cleanedBuffer, report } = await stripFileMetadata(rawBuf, mime);
            directFile = new File([cleanedBuffer], directFile.name, {
              type: mime,
              lastModified: directFile.lastModified,
            });
            setSelectedFile(directFile);
            setResolvedSize(directFile.size);
            setScrubbedFields(report.removedFields);
          } catch {
            setScrubbedFields(null);
          }
        }
        sfx.playSuccess();
        void startSender(directFile);
      }
      return;
    }

    // Batch or directory upload: filter active tree selection
    const activeFiles = directoryNodes
      ? filterSelectedFiles(directoryNodes, rawFiles)
      : rawFiles;

    if (activeFiles.length === 0) {
      setFileError('Select at least one file in the folder tree to stream.');
      return;
    }

    // If only 1 file remains selected inside a folder and compression is off, stream it directly
    if (activeFiles.length === 1 && !isZipEnabled) {
      sfx.playSuccess();
      setSelectedFile(activeFiles[0]);
      setResolvedSize(activeFiles[0].size);
      void startSender(activeFiles[0]);
      return;
    }

    // Package batch into a valid ZIP container (STORE = 0s CPU wait when compression is off, DEFLATE when enabled)
    setIsZipping(true);
    setZipProgress(0);
    setZipStatusText(isZipEnabled ? 'Compressing lossless ZIP archive...' : 'Packaging files with 0s instant container...');

    try {
      const packagedFile = await archiveFilesToZip(
        activeFiles,
        (percent, text) => {
          setZipProgress(percent);
          setZipStatusText(text);
        },
        selectedFile?.name,
        isZipEnabled
      );

      setSelectedFile(packagedFile);
      setResolvedSize(packagedFile.size);
      setIsZipping(false);
      sfx.playSuccess();
      void startSender(packagedFile);
    } catch (err: unknown) {
      console.error('Packaging failure:', err);
      setIsZipping(false);
      setFileError(err instanceof Error ? err.message : 'Failed to package batch files.');
    }
  };

  const [lanIp, setLanIp] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      fetch('/api/network-ip')
        .then((res) => res.json())
        .then((data) => {
          if (data.lanIp && data.lanIp !== '127.0.0.1') setLanIp(data.lanIp);
        })
        .catch(() => {});
    }
  }, []);

  const getPrimaryShareUrl = () => {
    return shareUrl || (roomId ? `${typeof window !== 'undefined' ? window.location.origin : ''}/receive/${roomId}` : '');
  };

  const getQrShareUrl = () => {
    let base = getPrimaryShareUrl();
    if (lanIp && typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      const port = window.location.port ? `:${window.location.port}` : '';
      const lanOrigin = `${window.location.protocol}//${lanIp}${port}`;
      base = base.replace(window.location.origin, lanOrigin);
    }
    return base;
  };

  const copyShareUrl = () => {
    const targetUrl = getPrimaryShareUrl();
    if (!targetUrl) return;
    navigator.clipboard.writeText(targetUrl);
    sfx.playCopy();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const selectedFileName = selectedFile?.name || '';
  const selectedMime = selectedFile?.type || inferMimeFromFileName(selectedFileName);
  const isVideoSelected =
    Boolean(selectedFile) &&
    rawFiles.length === 1 &&
    !directoryNodes &&
    (selectedMime.startsWith('video/') || /\.(mp4|webm|mov|mkv|m4v|ogv|3gp|avi)$/i.test(selectedFileName));
  const isImageSelected =
    Boolean(selectedFile) &&
    rawFiles.length === 1 &&
    !directoryNodes &&
    (selectedMime.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(selectedFileName));
  const isAudioSelected =
    Boolean(selectedFile) &&
    rawFiles.length === 1 &&
    !directoryNodes &&
    (selectedMime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac|opus)$/i.test(selectedFileName));

  const sizeDisplay = isInspectingFile
    ? 'Reading file size...'
    : resolvedSize > 0
    ? formatBytes(resolvedSize)
    : fileError
    ? '0 B (Empty)'
    : '0 B';

  const stageStep = !isTransferring ? 1 : state === 'waiting_peer' || state === 'negotiating' ? 2 : 3;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 space-y-8">
      
      {/* Studio Header + Live Stage Rail */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-[var(--border-color)] pb-6">
        <div className="space-y-2">
          <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--accent)] font-semibold">
            Direct Transfer Workbench
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] font-display">
            Instant Direct P2P Sharing
          </h1>
          <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-[58ch]">
            Select videos, archives, or folders below. Zero bytes touch intermediate servers.
          </p>
        </div>

        {/* 3-Step Studio Pipeline Readout */}
        <div className="inline-flex items-center gap-1 p-1.5 rounded-xl bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-[11px] self-start lg:self-auto shrink-0 max-w-full overflow-x-auto">
          {[
            { id: 1, label: '01 Stage' },
            { id: 2, label: '02 Pair' },
            { id: 3, label: '03 Stream' },
          ].map((step) => {
            const active = stageStep === step.id;
            const passed = stageStep > step.id || state === 'complete';
            return (
              <div
                key={step.id}
                className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)] font-semibold'
                    : passed
                    ? 'text-[var(--success)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    passed
                      ? 'bg-[var(--success)]'
                      : active
                      ? 'bg-[var(--accent)] animate-pulse'
                      : 'bg-[var(--border-strong)]'
                  }`}
                />
                <span>{step.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {!isTransferring ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
          
          {/* Left Column: Mode Switcher + Tactile Drop Bay / Encrypted Note Editor (7 cols) */}
          <div className="lg:col-span-7 hardware-deck rounded-xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setWorkbenchMode('files')}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                    workbenchMode === 'files'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <UploadSimple className="w-3.5 h-3.5 text-[var(--accent)]" weight="bold" />
                  <span>Files &amp; Folders</span>
                </button>
                <button
                  type="button"
                  onClick={() => setWorkbenchMode('note')}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                    workbenchMode === 'note'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 text-[var(--accent)]" weight="bold" />
                  <span>Encrypted Note / Code</span>
                </button>
              </div>
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Drag · Click · Paste Ctrl+V
              </span>
            </div>

            {workbenchMode === 'note' ? (
              <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-inset)] p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex-1 space-y-1">
                    <label htmlFor="note-filename-input" className="block text-[11px] font-mono text-[var(--text-secondary)] uppercase tracking-wider">
                      Note File Name
                    </label>
                    <input
                      id="note-filename-input"
                      type="text"
                      value={noteTitle}
                      onChange={(e) => setNoteTitle(e.target.value)}
                      placeholder="secret-note.txt"
                      className="w-full px-3 py-2 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <div className="flex items-end gap-1.5 pt-4 sm:pt-5">
                    {['secret.txt', 'config.json', 'notes.md'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setNoteTitle(preset)}
                        className="px-2.5 py-1.5 rounded bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--accent)] font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="note-content-input" className="sr-only">Encrypted Note Content</label>
                  <textarea
                    id="note-content-input"
                    rows={10}
                    value={noteBody}
                    onChange={(e) => setNoteBody(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && noteBytes > 0) {
                        e.preventDefault();
                        void handleStartTransfer();
                      }
                    }}
                    placeholder="Paste secrets, keys, JSON configs, or code snippets to stream directly peer-to-peer..."
                    className="w-full p-4 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] resize-y leading-relaxed"
                  />
                  <div className="flex items-center justify-between font-mono text-[11px] text-[var(--text-secondary)]">
                    <span>Delivered directly with inline preview on recipient browser</span>
                    <span className="text-[var(--accent)] tabular-nums">
                      {formatBytes(noteBytes)} · {noteBody ? noteBody.split('\n').length : 0} lines
                    </span>
                  </div>
                </div>
              </div>
            ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDrop}
              className={`relative rounded-lg border transition-colors min-h-[320px] flex flex-col items-center justify-center p-8 text-center ${
                isDragOver
                  ? 'border-[var(--accent)] bg-[var(--accent)]/[0.04]'
                  : 'border-[var(--border-color)] bg-[var(--bg-surface)]'
              }`}
            >
              {/* Subtle Corner Alignment Marks */}
              <span className="absolute top-3 left-3 w-3 h-3 border-t border-l border-[var(--border-strong)] pointer-events-none" />
              <span className="absolute top-3 right-3 w-3 h-3 border-t border-r border-[var(--border-strong)] pointer-events-none" />
              <span className="absolute bottom-3 left-3 w-3 h-3 border-b border-l border-[var(--border-strong)] pointer-events-none" />
              <span className="absolute bottom-3 right-3 w-3 h-3 border-b border-r border-[var(--border-strong)] pointer-events-none" />

              <input
                type="file"
                multiple
                className="hidden"
                id="file-input"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void handleBatchFileSelect(e.target.files);
                  }
                  e.target.value = '';
                }}
              />
              <input
                type="file"
                // @ts-ignore
                webkitdirectory=""
                directory=""
                multiple
                className="hidden"
                id="folder-input"
                onChange={handleFolderSelect}
              />

              {selectedFile ? (
                <div className="w-full space-y-5 text-left">
                  {/* Selected File Summary Row */}
                  <div className="flex flex-wrap items-center justify-between gap-4 bg-[var(--bg-inset)] border border-[var(--border-color)] rounded-md p-4">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-10 h-10 rounded-md bg-[var(--bg-surface)] border border-[var(--border-strong)] flex items-center justify-center text-[var(--accent)] shrink-0">
                        {isVideoSelected ? (
                          <FilmStrip className="w-5 h-5" weight="bold" />
                        ) : (
                          <UploadSimple className="w-5 h-5" weight="bold" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                          {selectedFile.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                          <span className={resolvedSize > 0 ? 'text-[var(--success)] font-semibold' : 'text-[var(--warning)]'}>
                            {sizeDisplay}
                          </span>
                          <span>·</span>
                          <span>{selectedMime.split('/')[1]?.toUpperCase() || 'FILE'}</span>
                          {mediaMeta.width && mediaMeta.height ? (
                            <>
                              <span>·</span>
                              <span>{mediaMeta.width}×{mediaMeta.height}</span>
                            </>
                          ) : null}
                          {mediaMeta.durationSec && mediaMeta.durationSec > 0 ? (
                            <>
                              <span>·</span>
                              <span>{formatDuration(mediaMeta.durationSec * 1000)}</span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <label
                        htmlFor="file-input"
                        className="px-3 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-color)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
                      >
                        Change
                      </label>
                      <button
                        type="button"
                        onClick={handleSendAnotherFile}
                        aria-label="Clear selected file"
                        className="p-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--error)] hover:border-[var(--error)]/40 cursor-pointer transition-colors"
                      >
                        <Trash className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Inline Pre-Send Media Preview (Verifies Video Readability Immediately) */}
                  {previewUrl && isVideoSelected && !mediaMeta.unplayable && (
                    <div className="rounded-md overflow-hidden border border-[var(--border-color)] bg-black">
                      <video
                        src={previewUrl}
                        controls
                        playsInline
                        preload="metadata"
                        onLoadedMetadata={(e) => {
                          const v = e.currentTarget;
                          setMediaMeta({
                            width: v.videoWidth || undefined,
                            height: v.videoHeight || undefined,
                            durationSec: isFinite(v.duration) ? v.duration : undefined,
                          });
                        }}
                        onError={() => setMediaMeta((prev) => ({ ...prev, unplayable: true }))}
                        className="w-full max-h-[260px] object-contain mx-auto"
                      />
                    </div>
                  )}

                  {previewUrl && isVideoSelected && mediaMeta.unplayable && (
                    <div className="p-3 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
                      Local browser cannot preview this codec container, but peer-to-peer streaming of all {sizeDisplay} is ready.
                    </div>
                  )}

                  {previewUrl && isImageSelected && (
                    <div className="rounded-md overflow-hidden border border-[var(--border-color)] bg-[var(--bg-inset)] p-2 flex justify-center">
                      <img src={previewUrl} alt={selectedFile.name} className="max-h-[240px] object-contain rounded" />
                    </div>
                  )}

                  {previewUrl && isAudioSelected && (
                    <div className="rounded-md border border-[var(--border-color)] bg-[var(--bg-inset)] p-3">
                      <audio src={previewUrl} controls preload="metadata" className="w-full" />
                    </div>
                  )}

                  {fileError && (
                    <div className="p-3 rounded-md bg-red-500/10 border border-red-500/30 text-xs text-[var(--error)] flex items-center gap-2">
                      <Warning className="w-4 h-4 shrink-0" weight="bold" />
                      <span>{fileError}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-5 flex flex-col items-center">
                  <div className="w-14 h-14 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] flex items-center justify-center text-[var(--accent)]">
                    <UploadSimple className="w-7 h-7" weight="bold" />
                  </div>
                  <div className="space-y-1.5">
                    <h2 className="text-lg font-semibold text-[var(--text-primary)] font-display">
                      {isDragOver ? 'Drop payload to stage transfer' : 'Drop files, videos, or a folder here'}
                    </h2>
                    <p className="text-sm text-[var(--text-secondary)] max-w-[42ch]">
                      Single media files, batch selections, or full directory trees stream encrypted directly to your recipient. Drop here or paste via Ctrl+V.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <label
                      htmlFor="file-input"
                      className="px-5 py-2.5 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-xs font-semibold hover:opacity-90 active:scale-[0.98] cursor-pointer transition-all"
                    >
                      Select File(s)
                    </label>
                    <label
                      htmlFor="folder-input"
                      className="px-5 py-2.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] cursor-pointer flex items-center gap-2 transition-colors"
                    >
                      <Folder className="w-4 h-4 text-[var(--accent)]" weight="fill" />
                      <span>Select Folder</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
            )}

            {workbenchMode === 'files' && directoryNodes && (
              <FolderTreeViewer
                key={directoryNodes.map((n) => n.id).join(',')}
                nodes={directoryNodes}
                onSelectionChange={(updatedNodes) => {
                  setDirectoryNodes(updatedNodes);
                  const selectedFiles = filterSelectedFiles(updatedNodes, rawFiles);
                  const activeSize = selectedFiles.reduce((acc, f) => acc + f.size, 0);
                  if (selectedFile) {
                    const updatedFile = new File([], selectedFile.name, { type: selectedFile.type || 'application/zip' });
                    Object.defineProperty(updatedFile, 'size', { value: activeSize, configurable: true, writable: true });
                    setSelectedFile(updatedFile);
                    setResolvedSize(activeSize);
                  }
                }}
              />
            )}
          </div>

          {/* Right Column: Configuration Console (5 cols) */}
          <div className="lg:col-span-5 hardware-deck rounded-xl p-5 sm:p-6 space-y-5">
            <div className="border-b border-[var(--border-color)] pb-4 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[var(--text-primary)] font-display">Security &amp; Room Policy</h3>
                <p className="text-xs text-[var(--text-secondary)]">Local encryption lock and room expiration</p>
              </div>
              <LockKey className="w-5 h-5 text-[var(--accent)] shrink-0" weight="bold" />
            </div>

            {/* Passphrase with show/hide toggle */}
            <div className="space-y-2">
              <label htmlFor="passphrase-input" className="block text-xs font-medium text-[var(--text-primary)]">
                Optional Password Lock
              </label>
              <div className="relative">
                <input
                  id="passphrase-input"
                  name="passphrase"
                  type={showPassphrase ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Leave blank for open room key"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  className="w-full pl-3 pr-9 py-2.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassphrase(!showPassphrase)}
                  aria-label={showPassphrase ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showPassphrase ? <EyeSlash className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {passphrase.length > 0 && (
                <div data-testid="passphrase-strength-meter" className="space-y-1.5 pt-1">
                  <div className="grid grid-cols-4 gap-1.5">
                    {[1, 2, 3, 4].map((bar) => {
                      const active = passphraseStrength.score >= bar;
                      const barColor =
                        passphraseStrength.score >= 4
                          ? 'bg-[var(--success)]'
                          : passphraseStrength.score === 3
                          ? 'bg-[var(--accent)]'
                          : passphraseStrength.score === 2
                          ? 'bg-[var(--warning)]'
                          : 'bg-[var(--error)]';
                      return (
                        <span
                          key={bar}
                          className={`h-1 rounded-full transition-colors ${active ? barColor : 'bg-[var(--border-color)]'}`}
                        />
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span
                      className={
                        passphraseStrength.score >= 4
                          ? 'text-[var(--success)] font-semibold'
                          : passphraseStrength.score === 3
                          ? 'text-[var(--accent)] font-semibold'
                          : passphraseStrength.score === 2
                          ? 'text-[var(--warning)] font-semibold'
                          : 'text-[var(--error)] font-semibold'
                      }
                    >
                      {passphraseStrength.label} Passphrase
                    </span>
                    <span className="text-[var(--text-muted)] tabular-nums">
                      ~{passphraseStrength.entropyBits} bits entropy
                    </span>
                  </div>
                </div>
              )}
              <p className="text-[11px] text-[var(--text-muted)]">
                Keys are derived locally via PBKDF2-SHA256 before WebRTC handshake.
              </p>
            </div>

            {/* Batch Archive Mode Toggle */}
            {(rawFiles.length > 1 || directoryNodes !== null) && (
              <div className="bg-[var(--bg-inset)] border border-[var(--border-color)] rounded-md p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-primary)] font-medium flex items-center gap-2">
                    <FileZip className="w-4 h-4 text-[var(--accent)]" />
                    <span>Compress ZIP Archive (DEFLATE)</span>
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      if (!isZipEnabled) {
                        setShowZipModal(true);
                      } else {
                        setIsZipEnabled(false);
                      }
                    }}
                    aria-label="Toggle ZIP DEFLATE Compression"
                    className={`w-10 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer ${
                      isZipEnabled ? 'bg-[var(--accent)] justify-end' : 'bg-[var(--border-strong)] justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-[#0B0B0D] transition-all block" />
                  </button>
                </div>

                <p className="text-[11px] text-[var(--text-secondary)]">
                  {isZipEnabled
                    ? 'DEFLATE compression active (reduces size, uses extra CPU time).'
                    : 'Zero-delay STORE packaging active (instant container, no CPU wait).'}
                </p>
              </div>
            )}

            {/* Expiry & Download Limit Selectors */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="space-y-1.5">
                <label htmlFor="ttl-select" className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5 font-medium">
                  <Timer className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>Auto-Expire Room</span>
                </label>
                <select
                  id="ttl-select"
                  value={ttlHours}
                  onChange={(e) => setTtlHours(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
                >
                  <option value={1}>1 Hour</option>
                  <option value={6}>6 Hours</option>
                  <option value={24}>24 Hours</option>
                  <option value={72}>72 Hours</option>
                  <option value={168}>7 Days (Pro Preview)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="limit-select" className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5 font-medium">
                  <ArrowsClockwise className="w-3.5 h-3.5 text-[var(--success)]" />
                  <span>Download Limit</span>
                </label>
                <select
                  id="limit-select"
                  value={maxDownloads}
                  onChange={(e) => setMaxDownloads(Number(e.target.value))}
                  className="w-full px-2.5 py-2 rounded-md bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
                >
                  <option value={1}>Self-Destruct (1 Use)</option>
                  <option value={3}>3 Downloads</option>
                  <option value={10}>10 Downloads</option>
                  <option value={0}>Unlimited</option>
                </select>
              </div>
            </div>

            {/* Post-Quantum & Metadata Hardening Toggles */}
            <div className="space-y-3">
              {!passphrase && (
                <div className="bg-[var(--bg-inset)] border border-[var(--border-color)] rounded-md p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-primary)] font-medium flex flex-wrap items-center gap-2">
                      <LockKey className="w-4 h-4 text-[var(--accent)]" weight="bold" />
                      <span>Post-Quantum Key Lock (ML-KEM-1024)</span>
                      <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--accent)]">
                        {checkFeatureAccess('post_quantum_ml_kem').badgeText}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setUsePostQuantum(!usePostQuantum)}
                      aria-label="Toggle Post-Quantum ML-KEM-1024 Key Exchange"
                      className={`w-10 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer ${
                        usePostQuantum ? 'bg-[var(--accent)] justify-end' : 'bg-[var(--border-strong)] justify-start'
                      }`}
                    >
                      <span className="w-4 h-4 rounded-full bg-[#0B0B0D] transition-all block" />
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {usePostQuantum
                      ? 'Hybrid NIST FIPS 203 ML-KEM-1024 + ECDH P-256 key agreement active.'
                      : 'Upgrade ephemeral room handshake with NIST ML-KEM-1024 post-quantum encapsulation.'}
                  </p>
                </div>
              )}

              {selectedFile &&
                rawFiles.length === 1 &&
                !directoryNodes &&
                resolvedSize > 0 &&
                resolvedSize <= 50 * 1024 * 1024 &&
                (selectedMime.includes('jpeg') ||
                  selectedMime.includes('jpg') ||
                  selectedMime.includes('png') ||
                  selectedMime.includes('pdf')) && (
                  <div className="bg-[var(--bg-inset)] border border-[var(--border-color)] rounded-md p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-primary)] font-medium flex flex-wrap items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[var(--success)]" weight="bold" />
                        <span>Strip EXIF &amp; Document Metadata</span>
                        <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--success)]">
                          {checkFeatureAccess('metadata_scrubbing').badgeText}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setScrubMetadata(!scrubMetadata)}
                        aria-label="Toggle EXIF and PDF Metadata Stripping"
                        className={`w-10 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer ${
                          scrubMetadata ? 'bg-[var(--success)] justify-end' : 'bg-[var(--border-strong)] justify-start'
                        }`}
                      >
                        <span className="w-4 h-4 rounded-full bg-[#0B0B0D] transition-all block" />
                      </button>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Removes GPS coordinates, camera serial numbers, and author tags locally before encryption.
                    </p>
                  </div>
                )}
            </div>

            {/* Protections Summary */}
            <div className="bg-[var(--bg-inset)] border border-[var(--border-color)] rounded-md p-4 space-y-2 text-xs text-[var(--text-secondary)]">
              <div className="flex items-center gap-2 text-[var(--success)] font-semibold">
                <ShieldCheck className="w-4 h-4" weight="bold" />
                <span>Verified Security Pipeline</span>
              </div>
              <ul className="space-y-1 text-[11px] pt-1 font-mono">
                <li>
                  ·{' '}
                  {passphrase
                    ? 'PBKDF2-SHA256 + AES-256-GCM Locked'
                    : usePostQuantum
                    ? 'ML-KEM-1024 + ECDH P-256 + AES-256-GCM'
                    : 'Auto Per-Room ECDH P-256 + AES-256-GCM'}
                </li>
                <li>· Zero Cloud Server Retention</li>
                <li>· Chunked BLAKE3 Integrity Verification</li>
                <li>· Auto-Resume on Network Drop</li>
              </ul>
            </div>

            {/* Packaging Progress */}
            {isZipping && (
              <div className="space-y-1.5 font-mono text-xs animate-fade-in">
                <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>{zipStatusText}</span>
                  <span className="text-[var(--accent)] font-semibold tabular-nums">{zipProgress}%</span>
                </div>
                <div className="w-full h-2 bg-[var(--bg-inset)] rounded-full overflow-hidden border border-[var(--border-color)]">
                  <div
                    className="h-full bg-[var(--accent)] transition-all duration-200"
                    style={{ width: `${zipProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Primary CTA */}
            <button
              type="button"
              disabled={
                workbenchMode === 'note'
                  ? noteBytes === 0
                  : !selectedFile || isZipping || isInspectingFile || Boolean(fileError) || resolvedSize === 0
              }
              onClick={handleStartTransfer}
              className="w-full py-3.5 px-4 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-sm font-semibold hover:opacity-90 active:scale-[0.99] transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Lightning className="w-4 h-4" weight="fill" />
              <span>
                {isZipping
                  ? `Packaging (${zipProgress}%)...`
                  : workbenchMode === 'note'
                  ? 'Encrypt & Generate Note Link'
                  : 'Generate Instant Sharing Link'}
              </span>
            </button>
          </div>

        </div>
      ) : (
        /* Active Sender Console */
        <div className="space-y-6">
          
          <div className="hardware-deck rounded-xl overflow-hidden">
            {/* Live Two-Device Link Status Bar */}
            <div className="px-5 py-3 bg-[var(--bg-inset)] border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-3 font-mono text-[11px]">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)] font-semibold">
                  <span className="w-2 h-2 rounded-full bg-[var(--success)]" />
                  <span>Sender (This Device)</span>
                </span>
                <span className={peerPresence.peerDetected ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'}>
                  ──────
                </span>
                <span
                  data-testid="sender-peer-status"
                  className={`inline-flex items-center gap-1.5 font-semibold ${
                    state === 'complete' || state === 'streaming' || state === 'connected'
                      ? 'text-[var(--success)]'
                      : peerPresence.peerDetected
                      ? 'text-[var(--success)]'
                      : 'text-[var(--warning)]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      peerPresence.peerDetected || state === 'streaming' || state === 'complete'
                        ? 'bg-[var(--success)] animate-pulse'
                        : 'bg-[var(--warning)] animate-pulse'
                    }`}
                  />
                  <span>
                    {state === 'complete'
                      ? 'Recipient Verified Delivery'
                      : state === 'streaming' || state === 'connected'
                      ? '2 Devices Connected · Direct Tunnel'
                      : peerPresence.answerReceived
                      ? `2 Devices Paired · WebRTC ICE ${peerPresence.iceState}`
                      : peerPresence.peerDetected
                      ? '2nd Device Online · Awaiting Recipient Accept'
                      : 'Awaiting 2nd Device (Scan QR or Open Link)'}
                  </span>
                </span>
              </div>
              <span className="text-[var(--text-muted)] uppercase">
                {peerPresence.via ? `Via ${peerPresence.via.replace('_', ' ')}` : 'Multi-Relay Active'}
              </span>
            </div>

            <div className="p-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
              <div className="md:col-span-7 space-y-4">
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-2 font-mono text-xs text-[var(--success)] font-semibold">
                    <CheckCircle className="w-4 h-4" weight="fill" />
                    <span>Link Ready for Recipient</span>
                  </div>
                  <h2 className="text-2xl font-bold text-[var(--text-primary)] font-display">
                    {state === 'waiting_peer'
                      ? peerPresence.peerDetected
                        ? 'Recipient Opened Room — Ready on Tap'
                        : 'Waiting for Recipient'
                      : state === 'negotiating'
                      ? 'Connecting to Recipient Device...'
                      : state === 'connected' || state === 'streaming'
                      ? `Streaming File to Recipient (${Math.round(telemetry.progressPercent)}%)`
                      : state === 'complete'
                      ? 'File Stream Complete'
                      : `Status: ${state.toUpperCase()}`}
                  </h2>
                  {selectedFile && (
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--text-secondary)]">
                      <span className="text-[var(--text-primary)] font-semibold truncate max-w-[300px]">{selectedFile.name}</span>
                      <span>·</span>
                      <span className="text-[var(--accent)] font-semibold tabular-nums">{sizeDisplay}</span>
                      <span>·</span>
                      <span className="text-[var(--success)]">{encryptionMode}</span>
                      {securityCode && (
                        <>
                          <span>·</span>
                          <span className="px-2 py-0.5 rounded bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[var(--text-primary)] font-semibold">
                            SAS {securityCode}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                  {scrubbedFields && scrubbedFields.length > 0 && (
                    <div className="text-[11px] font-mono text-[var(--success)]">
                      Metadata stripped locally: {scrubbedFields.join(', ')}
                    </div>
                  )}
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    Keep this tab open while streaming. Your file transfers directly from local storage without intermediate upload servers.
                  </p>
                </div>

                {roomId && (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                      <label htmlFor="share-link-url-input" className="sr-only">Share Link</label>
                      <input
                        id="share-link-url-input"
                        name="shareLinkUrl"
                        type="text"
                        readOnly
                        value={getPrimaryShareUrl()}
                        className="flex-1 px-3.5 py-2.5 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] selection:bg-[var(--accent)]"
                      />
                      <button
                        type="button"
                        onClick={copyShareUrl}
                        className="px-4 py-2.5 rounded-lg bg-[var(--accent)] text-[#0B0B0D] text-xs font-semibold hover:opacity-90 flex items-center justify-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
                      >
                        {copied ? <Check className="w-4 h-4" weight="bold" /> : <Copy className="w-4 h-4" weight="bold" />}
                        <span>{copied ? 'Copied Link' : 'Copy Link'}</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(state === 'waiting_peer' || state === 'negotiating' || state === 'connected' || state === 'streaming') && (
                        <button
                          type="button"
                          onClick={abortTransfer}
                          className="px-3.5 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-[var(--error)] hover:bg-red-500/20 text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
                        >
                          <StopCircle className="w-4 h-4" weight="bold" />
                          <span>Abort</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={downloadSenderDiagnostics}
                        data-testid="export-diagnostics-btn"
                        className="px-3.5 py-2 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
                        title="Export redacted WebRTC diagnostics JSON"
                      >
                        <DownloadSimple className="w-4 h-4 text-[var(--accent)]" />
                        <span>Diagnostics</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleSendAnotherFile}
                        className="px-3.5 py-2 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--border-strong)] text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
                      >
                        <ArrowsClockwise className="w-4 h-4 text-[var(--accent)]" />
                        <span>New Transfer</span>
                      </button>
                    </div>
                  </div>
                )}
                {resumedChunks > 0 && (
                  <div className="font-mono text-[11px] text-[var(--success)]">
                    Auto-Resume Fast Forward: {resumedChunks} chunks skipped from recipient checkpoint
                  </div>
                )}
              </div>

              {roomId && (
                <div className="md:col-span-5 hardware-inset rounded-xl p-5 flex flex-col items-center gap-2">
                  <QRCodeViewer url={getQrShareUrl()} size={185} />
                  {lanIp && (
                    <span className="font-mono text-[10px] text-[var(--text-muted)] text-center">
                      QR binds LAN {lanIp} for phone scan
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {state === 'error' || state === 'aborted' ? (
            <div className="hardware-deck rounded-xl border-red-500/40 p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-lg bg-red-500/10 text-[var(--error)] flex items-center justify-center mx-auto border border-red-500/30">
                <Warning className="w-6 h-6" weight="bold" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-[var(--text-primary)] font-display">
                  {state === 'aborted' ? 'Transfer Aborted' : 'Transfer Connection Error'}
                </h3>
                <p className="text-xs text-[var(--error)] max-w-md mx-auto">
                  {errorMsg || 'Connection timed out or failed to reach recipient. Please try again.'}
                </p>
                <button
                  type="button"
                  onClick={handleSendAnotherFile}
                  className="mt-3 px-4 py-2 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-color)] text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer inline-flex items-center gap-1.5"
                >
                  <ArrowsClockwise className="w-3.5 h-3.5" />
                  <span>{state === 'aborted' ? 'Start New Transfer' : 'Try Again'}</span>
                </button>
              </div>
            </div>
          ) : state === 'waiting_peer' ? (
            <div className="hardware-deck rounded-xl p-7 text-center space-y-3">
              <div className="w-11 h-11 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[var(--accent)] flex items-center justify-center mx-auto">
                <Lightning className="w-5 h-5" weight="fill" />
              </div>
              <h3 className="text-base font-semibold text-[var(--text-primary)] font-display">
                {peerPresence.peerDetected
                  ? '2nd Device Detected — Waiting for Accept Tap'
                  : 'Waiting for Recipient to Open Link or Scan QR'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
                {peerPresence.peerDetected
                  ? 'Your recipient loaded the room. Direct encrypted streaming starts automatically once they tap Accept & Receive File.'
                  : 'Keep this window open. As soon as your recipient opens the share link or scans the QR code above, both devices pair automatically.'}
              </p>
            </div>
          ) : state === 'negotiating' ? (
            <div className="hardware-deck rounded-xl p-8 text-center space-y-3">
              <div className="w-11 h-11 rounded-md bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[var(--accent)] flex items-center justify-center mx-auto animate-spin">
                <ArrowsClockwise className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-[var(--text-primary)] font-display">
                Establishing Direct DataChannels
              </h3>
              <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                Negotiating peer-to-peer DTLS keys and multi-lane channels...
              </p>
            </div>
          ) : (
            <TelemetryDashboard mock={false} liveData={telemetry} />
          )}

          <PeerChatPanel
            messages={chatMessages}
            onSendMessage={sendChatMessage}
            localRole="sender"
            encryptionMode={encryptionMode}
            disabled={state === 'waiting_peer' || state === 'negotiating' || state === 'error' || state === 'aborted'}
          />

        </div>
      )}

      {/* Optional ZIP Compression Notice Modal */}
      {showZipModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-lg max-w-md w-full p-6 space-y-5 shadow-2xl animate-fade-in relative">
            <button
              type="button"
              onClick={() => setShowZipModal(false)}
              aria-label="Close modal"
              className="absolute top-4 right-4 text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 rounded-md hover:bg-[var(--bg-inset)] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-start gap-3 pt-1">
              <div className="w-10 h-10 rounded-md bg-[var(--bg-inset)] border border-[var(--border-strong)] flex items-center justify-center text-[var(--accent)] shrink-0">
                <FileZip className="w-5 h-5" weight="bold" />
              </div>
              <div className="space-y-0.5 pr-6">
                <h3 className="text-base font-bold text-[var(--text-primary)] font-display">
                  Enable DEFLATE Zip Compression?
                </h3>
                <span className="font-mono text-[11px] text-[var(--accent)] uppercase tracking-wider block">
                  Zero-Wait STORE Container Active
                </span>
              </div>
            </div>

            <div className="space-y-2.5 text-xs text-[var(--text-secondary)] leading-relaxed border-t border-[var(--border-color)] pt-4">
              <p>
                By default, PeerVault packs multi-file selections into an uncompressed ZIP container with zero CPU delay.
              </p>
              <p>
                Enabling DEFLATE compression reduces transfer size for documents and code, but requires extra CPU time on large videos or archives before streaming begins.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  setIsZipEnabled(true);
                  setShowZipModal(false);
                }}
                className="w-full py-2.5 rounded-md bg-[var(--bg-inset)] border border-[var(--border-strong)] text-[var(--text-primary)] text-xs font-semibold hover:border-[var(--accent)] transition-colors cursor-pointer text-center"
              >
                Enable Compression
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsZipEnabled(false);
                  setShowZipModal(false);
                }}
                className="w-full py-2.5 rounded-md bg-[var(--accent)] text-[#0B0B0D] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer text-center"
              >
                Keep 0s Instant Mode
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
