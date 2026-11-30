/**
 * Hardened PeerVault Merkle Tree Engine (powered by BLAKE3)
 * 
 * Provides 10x faster streaming tree hashing, block verification,
 * and subtree resumption.
 */

import { blake3 } from '@noble/hashes/blake3.js';

export interface MerkleNode {
  hash: Uint8Array;
  left?: MerkleNode;
  right?: MerkleNode;
}

export interface MerkleProof {
  leafIndex: number;
  leafHash: string;
  siblings: { position: 'left' | 'right'; hash: string }[];
}

export class MerkleTree {
  private leaves: Uint8Array[] = [];
  private layers: Uint8Array[][] = [];
  private root: Uint8Array | null = null;

  /**
   * Hash a single 64KB chunk using BLAKE3
   */
  public static hashChunk(chunk: ArrayBuffer): Uint8Array {
    return blake3(new Uint8Array(chunk));
  }

  /**
   * Format hash bytes to hexadecimal string
   */
  public static toHex(bytes: Uint8Array): string {
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  /**
   * Add a leaf hash sequentially
   */
  public addLeaf(leafHash: Uint8Array): void {
    this.leaves.push(leafHash);
    this.root = null;
  }

  /**
   * Set a leaf hash at its exact chunk index (essential for unordered multi-channel DataChannels)
   */
  public setLeaf(index: number, leafHash: Uint8Array): void {
    if (index < 0) return;
    this.leaves[index] = leafHash;
    this.root = null;
  }

  /**
   * Build the complete Merkle Tree after all leaves are ingested
   */
  public buildTree(): string {
    if (this.leaves.length === 0) {
      this.root = new Uint8Array(32);
      return MerkleTree.toHex(this.root);
    }

    const zeroLeaf = new Uint8Array(32);
    const normalizedLeaves = Array.from({ length: this.leaves.length }, (_, i) => this.leaves[i] || zeroLeaf);
    this.leaves = normalizedLeaves;
    this.layers = [normalizedLeaves];

    while (this.layers[this.layers.length - 1].length > 1) {
      const currentLayer = this.layers[this.layers.length - 1];
      const nextLayer: Uint8Array[] = [];

      for (let i = 0; i < currentLayer.length; i += 2) {
        if (i + 1 < currentLayer.length) {
          const combined = new Uint8Array(currentLayer[i].length + currentLayer[i + 1].length);
          combined.set(currentLayer[i], 0);
          combined.set(currentLayer[i + 1], currentLayer[i].length);
          nextLayer.push(blake3(combined));
        } else {
          // Promote odd leaf directly
          nextLayer.push(currentLayer[i]);
        }
      }

      this.layers.push(nextLayer);
    }

    this.root = this.layers[this.layers.length - 1][0];
    return MerkleTree.toHex(this.root);
  }

  /**
   * Get the computed root hash hex string
   */
  public getRoot(): string {
    if (!this.root) {
      return this.buildTree();
    }
    return MerkleTree.toHex(this.root);
  }

  /**
   * Generate proof for a specific leaf index
   */
  public getProof(index: number): MerkleProof {
    if (index < 0 || index >= this.leaves.length) {
      throw new Error(`Leaf index ${index} out of bounds.`);
    }

    const siblings: { position: 'left' | 'right'; hash: string }[] = [];
    let currentIndex = index;

    for (let layerIndex = 0; layerIndex < this.layers.length - 1; layerIndex++) {
      const layer = this.layers[layerIndex];
      const isRight = currentIndex % 2 === 1;
      const siblingIndex = isRight ? currentIndex - 1 : currentIndex + 1;

      if (siblingIndex < layer.length) {
        siblings.push({
          position: isRight ? 'left' : 'right',
          hash: MerkleTree.toHex(layer[siblingIndex]),
        });
      }

      currentIndex = Math.floor(currentIndex / 2);
    }

    return {
      leafIndex: index,
      leafHash: MerkleTree.toHex(this.leaves[index]),
      siblings,
    };
  }

  /**
   * Verify a leaf against a root hash and proof
   */
  public static verifyProof(proof: MerkleProof, rootHex: string): boolean {
    let currentHash = MerkleTree.hexToBytes(proof.leafHash);

    for (const sibling of proof.siblings) {
      const siblingBytes = MerkleTree.hexToBytes(sibling.hash);
      const combined = new Uint8Array(currentHash.length + siblingBytes.length);

      if (sibling.position === 'left') {
        combined.set(siblingBytes, 0);
        combined.set(currentHash, siblingBytes.length);
      } else {
        combined.set(currentHash, 0);
        combined.set(siblingBytes, currentHash.length);
      }

      currentHash = blake3(combined);
    }

    return MerkleTree.toHex(currentHash) === rootHex;
  }

  /**
   * Find missing leaf indices for resume calculation
   */
  public static calculateMissingIndices(totalChunks: number, receivedIndices: Set<number>): number[] {
    const missing: number[] = [];
    for (let i = 0; i < totalChunks; i++) {
      if (!receivedIndices.has(i)) {
        missing.push(i);
      }
    }
    return missing;
  }

  private static hexToBytes(hex: string): Uint8Array {
    const clean = hex.trim();
    const bytes = new Uint8Array(Math.floor(clean.length / 2));
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }
}

export const PEERVAULT_DEFAULT_CHUNK_SIZE = 64 * 1024 - 128; // 65,408 bytes

export interface FileMerkleResult {
  merkleRoot: string;
  totalChunks: number;
  totalBytes: number;
  chunkSizeBytes: number;
}

/**
 * Computes the exact order-invariant BLAKE3 Merkle root for a Blob/File using
 * PeerVault's streaming chunk boundaries so any downloaded file can be audited
 * completely offline against a delivery certificate or telemetry root.
 */
export async function computeFileMerkleRoot(
  blob: Blob,
  chunkSizeBytes: number = PEERVAULT_DEFAULT_CHUNK_SIZE,
  onProgress?: (processedChunks: number, totalChunks: number) => void
): Promise<FileMerkleResult> {
  const safeChunkSize = Math.max(1024, Math.floor(chunkSizeBytes));
  const totalBytes = blob.size;
  const tree = new MerkleTree();

  if (totalBytes === 0) {
    return {
      merkleRoot: tree.getRoot(),
      totalChunks: 0,
      totalBytes: 0,
      chunkSizeBytes: safeChunkSize,
    };
  }

  const totalChunks = Math.ceil(totalBytes / safeChunkSize);
  let offset = 0;
  let index = 0;

  while (offset < totalBytes) {
    const slice = blob.slice(offset, offset + safeChunkSize);
    const buffer = await slice.arrayBuffer();
    tree.setLeaf(index, MerkleTree.hashChunk(buffer));
    offset += slice.size;
    index += 1;

    if (onProgress && (index % 16 === 0 || offset >= totalBytes)) {
      onProgress(index, totalChunks);
    }
    if (index % 64 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return {
    merkleRoot: tree.buildTree(),
    totalChunks,
    totalBytes,
    chunkSizeBytes: safeChunkSize,
  };
}
