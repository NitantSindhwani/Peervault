import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MerkleTree, computeFileMerkleRoot } from '@/lib/crypto/merkle';
import { ForwardErrorCorrection } from '@/lib/crypto/fec';
import { AdaptiveChunkScaler } from '@/lib/webrtc/adaptive-chunk';

describe('MerkleTree & Offline Verifier Hashing', () => {
  it('produces identical roots regardless of chunk arrival order via setLeaf()', () => {
    const chunks = [
      new Uint8Array([1, 2, 3, 4]).buffer,
      new Uint8Array([5, 6, 7, 8]).buffer,
      new Uint8Array([9, 10, 11, 12]).buffer,
      new Uint8Array([13, 14, 15]).buffer,
    ];

    const seqTree = new MerkleTree();
    chunks.forEach((c) => seqTree.addLeaf(MerkleTree.hashChunk(c)));
    const seqRoot = seqTree.buildTree();

    const unorderedTree = new MerkleTree();
    [3, 1, 0, 2].forEach((idx) => {
      unorderedTree.setLeaf(idx, MerkleTree.hashChunk(chunks[idx]));
    });
    const unorderedRoot = unorderedTree.buildTree();

    assert.equal(seqRoot.length, 64);
    assert.equal(unorderedRoot, seqRoot);
  });

  it('generates and validates inclusion proofs and rejects tampered roots', () => {
    const tree = new MerkleTree();
    for (let i = 0; i < 5; i++) {
      tree.addLeaf(MerkleTree.hashChunk(new Uint8Array([i, i + 1, i + 2]).buffer));
    }
    const root = tree.buildTree();
    const proof = tree.getProof(2);

    assert.equal(MerkleTree.verifyProof(proof, root), true);
    const tamperedRoot = (root[0] === 'a' ? 'b' : 'a') + root.slice(1);
    assert.equal(MerkleTree.verifyProof(proof, tamperedRoot), false);
  });

  it('computeFileMerkleRoot matches chunked MerkleTree across chunk boundaries', async () => {
    const data = new Uint8Array(150_000);
    for (let i = 0; i < data.length; i++) data[i] = (i * 31) % 256;
    const blob = new Blob([data]);

    const result = await computeFileMerkleRoot(blob, 65408);
    assert.equal(result.totalBytes, 150_000);
    assert.equal(result.totalChunks, 3);
    assert.equal(result.merkleRoot.length, 64);

    // Flip 1 byte -> root must change
    const modified = data.slice();
    modified[80_000] ^= 0xff;
    const modifiedResult = await computeFileMerkleRoot(new Blob([modified]), 65408);
    assert.notEqual(modifiedResult.merkleRoot, result.merkleRoot);
  });
});

describe('ForwardErrorCorrection', () => {
  it('reconstructs a dropped data chunk from parity packet', () => {
    const fec = new ForwardErrorCorrection(4, 1);
    const chunks = [
      new Uint8Array([10, 20, 30, 40]),
      new Uint8Array([50, 60, 70, 80]),
      new Uint8Array([90, 100, 110, 120]),
      new Uint8Array([130, 140, 150, 160]),
    ];
    const encoded = fec.encodeBlock(7, chunks);
    const withOneLost = encoded.filter((p) => p.chunkIndex !== 2);
    const decoded = fec.decodeBlock(7, withOneLost, 4);

    assert.ok(decoded);
    assert.equal(decoded.length, 4);
    assert.deepEqual(Array.from(decoded[2]), Array.from(chunks[2]));
  });

  it('returns null when missing chunks exceed parity recovery budget', () => {
    const fec = new ForwardErrorCorrection(4, 1);
    const chunks = [
      new Uint8Array([1, 2]),
      new Uint8Array([3, 4]),
      new Uint8Array([5, 6]),
      new Uint8Array([7, 8]),
    ];
    const encoded = fec.encodeBlock(1, chunks);
    const twoLost = encoded.filter((p) => p.chunkIndex !== 0 && p.chunkIndex !== 1);
    assert.equal(fec.decodeBlock(1, twoLost, 4), null);
  });
});

describe('AdaptiveChunkScaler', () => {
  it('scales down on repeated losses and recovers on consecutive stable RTT samples', () => {
    const scaler = new AdaptiveChunkScaler();
    const initial = scaler.getChunkSize();
    assert.equal(initial, 65408);

    scaler.reportLossOrTimeout();
    scaler.reportLossOrTimeout();
    assert.equal(scaler.getChunkSize(), 32704);

    for (let i = 0; i < 5; i++) {
      scaler.reportSuccess(11, 10);
    }
    assert.equal(scaler.getChunkSize(), 65408);
  });
});
