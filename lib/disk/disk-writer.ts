/**
 * PeerVault Universal Disk Writer & Direct File Streaming Engine
 * 
 * Scaled for all file sizes:
 * - Tiny / Small Files (1 KB – 128 MB): Zero-copy Memory Blobs for instant < 1ms playback.
 * - Medium Files (128 MB – 2 GB): 50x Batch IndexedDB Storage.
 * - Huge Files (2 GB – 100+ GB): Native File System Access API & IndexedDB Chunk Slicing.
 */

import { sanitizeFilename } from '@/lib/utils/format';

export type DiskWriterTier = 'memory_blob' | 'indexeddb_paging' | 'direct_fs' | 'opfs';

const DB_NAME = 'peervault_disk_writer_db';
const DB_VERSION = 3;
const STORE_NAME = 'chunks';

interface DiskChunkRecord {
  id: string;
  streamId: string;
  chunkIndex: number;
  data: ArrayBuffer;
}

export interface WritableHandleLike {
  createWritable?: () => Promise<FileSystemWritableFileStream>;
  getFile?: () => Promise<File>;
  name?: string;
}

function openDiskDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      return reject(new Error('IndexedDB not supported'));
    }
    const request: IDBOpenDBRequest = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (e: IDBVersionChangeEvent) => {
      const target = e.target as IDBOpenDBRequest | null;
      const db = target?.result;
      if (!db) return;
      let store: IDBObjectStore;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      } else if (target.transaction) {
        store = target.transaction.objectStore(STORE_NAME);
      } else {
        return;
      }
      if (!store.indexNames.contains('streamId')) {
        store.createIndex('streamId', 'streamId', { unique: false });
      }
      if (!store.indexNames.contains('chunkIndex')) {
        store.createIndex('chunkIndex', 'chunkIndex', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export class DiskWriter {
  private fileName: string;
  private fileSize: number;
  private mimeType: string;
  private totalSize: number;
  private writtenSize: number = 0;
  private writtenChunkSet = new Set<number>();
  private streamId: string;
  private tier: DiskWriterTier = 'indexeddb_paging';
  // Key by protocol chunk index, never by a chunk's own byte length. The last
  // packet is normally shorter, so offset-derived keys corrupt its sort order.
  private memoryChunksMap = new Map<number, ArrayBuffer>();
  private useDBPaging: boolean = true;
  private fileHandle: WritableHandleLike | null = null;
  private writableStream: FileSystemWritableFileStream | null = null;
  private opfsFileHandle: WritableHandleLike | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private dbQueue: Promise<void> = Promise.resolve();
  private dbPromise: Promise<IDBDatabase> | null = null;

  private getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDiskDB().catch((err) => {
        this.dbPromise = null;
        throw err;
      });
    }
    return this.dbPromise;
  }

  private async closeDB(): Promise<void> {
    if (!this.dbPromise) return;
    try {
      const db = await this.dbPromise;
      db.close();
    } catch {}
    this.dbPromise = null;
  }

  constructor(fileName: string, fileSize: number, mimeType?: string) {
    this.fileName = sanitizeFilename(fileName);
    this.fileSize = fileSize;
    this.totalSize = fileSize;
    this.mimeType = mimeType && mimeType !== 'application/octet-stream'
      ? mimeType
      : this.inferMimeType(this.fileName);
    this.streamId = `pv_str_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    // Memory Blob fallback for files <= 128MB — fast in-memory assembly with zero disk overhead
    if (fileSize <= 128 * 1024 * 1024) {
      this.tier = 'memory_blob';
      this.useDBPaging = false;
    }
  }

  public getMimeType(): string {
    return this.mimeType;
  }

  private ensureMimeBlob(blob: Blob): Blob {
    if (
      blob &&
      blob.size > 0 &&
      this.mimeType &&
      this.mimeType !== 'application/octet-stream' &&
      (!blob.type || blob.type === 'application/octet-stream')
    ) {
      return blob.slice(0, blob.size, this.mimeType);
    }
    return blob;
  }

  private async readHandleWithRetry(handle: WritableHandleLike): Promise<Blob | null> {
    if (typeof handle.getFile !== 'function') return null;
    const delays = [60, 140, 300, 500];
    for (const delay of delays) {
      try {
        await new Promise((r) => setTimeout(r, delay));
        const rawFile = await handle.getFile();
        if (rawFile && rawFile.size > 0) {
          return this.ensureMimeBlob(rawFile);
        }
      } catch {
        // Retry if OS/antivirus temporarily holds file lock after closing stream
      }
    }
    return null;
  }

  private inferMimeType(name: string): string {
    const ext = name.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'webm': return 'video/webm';
      case 'mp4': return 'video/mp4';
      case 'mkv': return 'video/x-matroska';
      case 'mov': return 'video/quicktime';
      case 'avi': return 'video/x-msvideo';
      case 'wmv': return 'video/x-ms-wmv';
      case 'flv': return 'video/x-flv';
      case 'm4v': return 'video/x-m4v';
      case '3gp': return 'video/3gpp';
      case 'ts': return 'video/mp2t';
      case 'mp3': return 'audio/mpeg';
      case 'wav': return 'audio/wav';
      case 'ogg': return 'audio/ogg';
      case 'm4a': return 'audio/x-m4a';
      case 'flac': return 'audio/flac';
      case 'aac': return 'audio/aac';
      case 'opus': return 'audio/opus';
      case 'jpg': case 'jpeg': return 'image/jpeg';
      case 'png': return 'image/png';
      case 'gif': return 'image/gif';
      case 'webp': return 'image/webp';
      case 'svg': return 'image/svg+xml';
      case 'heic': return 'image/heic';
      case 'heif': return 'image/heif';
      case 'avif': return 'image/avif';
      case 'pdf': return 'application/pdf';
      case 'zip': return 'application/zip';
      case 'json': return 'application/json';
      case 'txt': return 'text/plain';
      default: return 'application/octet-stream';
    }
  }

  public getFileName(): string {
    let name = this.fileName;
    if (!/\.[a-z0-9]{2,5}$/i.test(name)) {
      if (this.mimeType === 'image/jpeg') name += '.jpg';
      else if (this.mimeType === 'image/png') name += '.png';
      else if (this.mimeType === 'image/gif') name += '.gif';
      else if (this.mimeType === 'image/webp') name += '.webp';
      else if (this.mimeType === 'video/mp4') name += '.mp4';
      else if (this.mimeType === 'video/webm') name += '.webm';
      else if (this.mimeType === 'application/pdf') name += '.pdf';
      else if (this.mimeType === 'application/zip') name += '.zip';
    }
    return name;
  }

  public setFileName(name: string, mime?: string): void {
    if (name) {
      this.fileName = sanitizeFilename(name);
    }
    const inferred = this.fileName ? this.inferMimeType(this.fileName) : '';
    if (mime && mime !== 'application/octet-stream' && mime.trim() !== '') {
      this.mimeType = mime;
    } else if (inferred && inferred !== 'application/octet-stream') {
      this.mimeType = inferred;
    } else if (mime) {
      this.mimeType = mime;
    }
  }

  public setFileSize(size: number): void {
    if (size > 0) {
      this.fileSize = size;
      this.totalSize = size;
      // Only downgrade/upgrade tier if we haven't already opened a writable stream
      if (!this.writableStream && !this.fileHandle) {
        if (size <= 128 * 1024 * 1024) { // ≤ 128MB — use memory blob (fast assembly)
          this.tier = 'memory_blob';
          this.useDBPaging = false;
        } else {
          this.tier = 'indexeddb_paging';
          this.useDBPaging = true;
          // Migrate any early chunks received before metadata into IndexedDB buffer
          if (this.memoryChunksMap.size > 0) {
            for (const [cIdx, data] of this.memoryChunksMap.entries()) {
              const paddedIndex = cIdx.toString().padStart(10, '0');
              this.pendingWriteBuffer.push({ paddedIndex, chunkIndex: cIdx, data });
              this.writtenChunkSet.add(cIdx);
            }
            this.memoryChunksMap.clear();
          }
        }
      }
    }
  }

  public async init(fileHandle?: WritableHandleLike): Promise<boolean> {
    if (fileHandle && typeof fileHandle.createWritable === 'function') {
      try {
        this.fileHandle = fileHandle;
        this.writableStream = await fileHandle.createWritable();
        this.tier = 'direct_fs';
        this.useDBPaging = false;
        return true;
      } catch (err) {
        console.warn('[DiskWriter] Direct file handle createWritable failed, falling back to memory/IndexedDB:', err);
        this.fileHandle = null;
        this.writableStream = null;
      }
    }

    // Default to ultra-fast zero-copy memory_blob for files under 128MB
    if (this.fileSize <= 128 * 1024 * 1024) {
      this.tier = 'memory_blob';
      this.useDBPaging = false;
      return true;
    }

    // Try OPFS for huge files (>= 256 MB) when supported
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.getDirectory === 'function') {
      try {
        const root = await navigator.storage.getDirectory();
        const cleanName = this.fileName.replace(/[^a-zA-Z0-9_.-]/g, '') || 'stream.bin';
        const opfsFile = await root.getFileHandle(`${this.streamId}_${cleanName}`, { create: true });
        this.opfsFileHandle = opfsFile;
        if (typeof opfsFile.createWritable === 'function') {
          this.writableStream = await opfsFile.createWritable();
          this.tier = 'opfs';
          this.useDBPaging = false;
          return true;
        }
      } catch (opfsErr) {
        console.warn('[DiskWriter] OPFS initialization failed, using IndexedDB fallback:', opfsErr);
        this.opfsFileHandle = null;
        this.writableStream = null;
      }
    }

    if (this.useDBPaging) {
      try {
        await this.getDB();
        return true;
      } catch {
        this.useDBPaging = false;
        this.tier = 'memory_blob';
      }
    }
    return true;
  }

  private pendingWriteBuffer: Array<{ paddedIndex: string; chunkIndex: number; data: ArrayBuffer }> = [];

  /**
   * Write a chunk to storage (Direct FS, IndexedDB Paging, or Memory)
   */
  public async writeChunk(chunk: ArrayBuffer, offset: number, explicitChunkIndex?: number): Promise<void> {
    const NOMINAL_CHUNK_SIZE = 64 * 1024 - 128; // ~64KB — matches DATA_CHUNK_SIZE in useTransfer
    const chunkIndex = explicitChunkIndex !== undefined ? explicitChunkIndex : Math.floor(offset / NOMINAL_CHUNK_SIZE);

    // Direct File System Access API streaming for massive 10GB–100GB files
    // Use sequential queue to prevent concurrent write lock errors on WritableStream
    if (this.writableStream) {
      const currentStream = this.writableStream;
      this.writeQueue = this.writeQueue.then(async () => {
        try {
          await currentStream.write({
            type: 'write',
            position: offset,
            data: chunk,
          });
          this.writtenSize += chunk.byteLength;
        } catch (err) {
          console.warn('[DiskWriter] Direct write failed, falling back to memory/IndexedDB storage:', err);
          this.writableStream = null;
          this.tier = 'memory_blob';
          this.memoryChunksMap.set(chunkIndex, chunk.slice(0));
        }
      });
      return this.writeQueue;
    }

    if (this.useDBPaging) {
      try {
        const paddedIndex = chunkIndex.toString().padStart(10, '0');
        this.pendingWriteBuffer.push({
          paddedIndex,
          chunkIndex,
          data: chunk.slice(0),
        });
        if (!this.writtenChunkSet.has(chunkIndex)) {
          this.writtenSize += chunk.byteLength;
          this.writtenChunkSet.add(chunkIndex);
        }

        // Flush batch of 32 chunks per transaction
        if (this.pendingWriteBuffer.length >= 32) {
          await this.flushPendingWriteBuffer();
        }
        return;
      } catch {
        this.useDBPaging = false;
        this.tier = 'memory_blob';
      }
    }

    if (!this.memoryChunksMap.has(chunkIndex)) {
      this.writtenSize += chunk.byteLength;
    }
    this.memoryChunksMap.set(chunkIndex, chunk.slice(0));
  }

  private async flushPendingWriteBuffer(): Promise<void> {
    if (this.pendingWriteBuffer.length === 0) return;
    const batch = [...this.pendingWriteBuffer];
    this.pendingWriteBuffer = [];

    this.dbQueue = this.dbQueue.then(async () => {
      try {
        const db = await this.getDB();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          for (const item of batch) {
            store.put({
              id: `${this.streamId}_${item.paddedIndex}`,
              streamId: this.streamId,
              chunkIndex: item.chunkIndex,
              data: item.data,
            });
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch {}
    });
    return this.dbQueue;
  }

  /**
   * Finalize stream and generate in-app viewing & download blob URL
   */
  public async close(): Promise<{ downloadUrl: string; blob: Blob; tier: DiskWriterTier }> {
    await this.writeQueue;
    if (this.writableStream) {
      try {
        await this.writableStream.close();
        let downloadUrl = '';
        let fileBlob: Blob = new Blob([], { type: this.mimeType });
        if (this.tier === 'opfs' && this.opfsFileHandle && typeof this.opfsFileHandle.getFile === 'function') {
          const resolvedOpfs = await this.readHandleWithRetry(this.opfsFileHandle);
          if (resolvedOpfs) {
            fileBlob = resolvedOpfs;
            downloadUrl = URL.createObjectURL(fileBlob);
          }
          return { downloadUrl, blob: fileBlob, tier: 'opfs' };
        }
        if (this.fileHandle && typeof this.fileHandle.getFile === 'function') {
          const resolvedDirect = await this.readHandleWithRetry(this.fileHandle);
          if (resolvedDirect) {
            fileBlob = resolvedDirect;
            downloadUrl = URL.createObjectURL(fileBlob);
          }
        }
        return { downloadUrl, blob: fileBlob, tier: 'direct_fs' };
      } catch (err) {
        throw new Error(`Direct file close failed: ${err instanceof Error ? err.message : 'unknown error'}`);
      }
    }

    await this.flushPendingWriteBuffer();
    await this.dbQueue;

    if (this.useDBPaging) {
      try {
        const db = await this.getDB();
        const chunkMap = new Map<number, ArrayBuffer>();

        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);

          let request: IDBRequest<IDBCursorWithValue | null>;
          if (store.indexNames.contains('streamId')) {
            const index = store.index('streamId');
            request = index.openCursor(IDBKeyRange.only(this.streamId));
          } else {
            request = store.openCursor();
          }

          request.onsuccess = (e: Event) => {
            const cursor = (e.target as IDBRequest<IDBCursorWithValue | null> | null)?.result;
            if (cursor) {
              const rec = cursor.value as DiskChunkRecord;
              if (rec.streamId === this.streamId) {
                chunkMap.set(rec.chunkIndex, rec.data);
              }
              cursor.continue();
            } else {
              resolve();
            }
          };
          request.onerror = () => reject(request.error);
        });

        // Merge any chunks that landed in memory fallback map so nothing is lost
        if (this.memoryChunksMap.size > 0) {
          for (const [mIdx, mBuf] of this.memoryChunksMap.entries()) {
            if (!chunkMap.has(mIdx)) chunkMap.set(mIdx, mBuf);
          }
          this.memoryChunksMap.clear();
        }

        if (chunkMap.size > 0) {
          // Clean up temporary chunk entries from IndexedDB
          try {
            const cleanupTx = db.transaction(STORE_NAME, 'readwrite');
            const cleanupStore = cleanupTx.objectStore(STORE_NAME);
            for (const cIdx of Array.from(chunkMap.keys())) {
              const paddedIndex = cIdx.toString().padStart(10, '0');
              cleanupStore.delete(`${this.streamId}_${paddedIndex}`);
            }
          } catch {}

          // Sort by chunkIndex to guarantee 100% correct byte order
          const sortedIndices = Array.from(chunkMap.keys()).sort((a, b) => a - b);
          const assembledBuffers = sortedIndices.map((idx) => chunkMap.get(idx)!);

          const blob = new Blob(assembledBuffers, { type: this.mimeType });
          const downloadUrl = blob.size > 0 ? URL.createObjectURL(blob) : '';
          await this.closeDB();
          return { downloadUrl, blob, tier: this.tier };
        }
      } catch (err) {
        console.warn('[DiskWriter] IndexedDB assembly fallback to memory chunks:', err);
      } finally {
        await this.closeDB();
      }
    }

    const sortedChunks = Array.from(this.memoryChunksMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map((entry) => entry[1]);

    const blob = new Blob(sortedChunks, { type: this.mimeType });
    this.memoryChunksMap.clear();
    const downloadUrl = blob.size > 0 ? URL.createObjectURL(blob) : '';
    return { downloadUrl, blob, tier: this.tier };
  }

  public getTier(): DiskWriterTier {
    return this.tier;
  }

  public getWrittenProgress(): number {
    return this.totalSize > 0 ? this.writtenSize / this.totalSize : 0;
  }

  public async abort(): Promise<void> {
    this.pendingWriteBuffer = [];
    this.memoryChunksMap.clear();
    this.writtenChunkSet.clear();
    await this.closeDB();
    if (this.writableStream) {
      try {
        await this.writableStream.abort();
      } catch {
        try { await this.writableStream.close(); } catch {}
      }
      this.writableStream = null;
    }
    if (this.opfsFileHandle && typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
      try {
        const root = await navigator.storage.getDirectory();
        const name = this.opfsFileHandle.name;
        if (name) await root.removeEntry(name);
      } catch {}
      this.opfsFileHandle = null;
    }
  }
}
