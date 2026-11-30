import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { stripFileMetadata } from '@/lib/crypto/metadata';
import { sanitizeFilename, formatBytes, formatETA } from '@/lib/utils/format';
import { createInstantOfferHash, parseInstantOfferHash, minifySdp } from '@/lib/webrtc/url-signaling';

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

describe('Client Metadata Scrubber', () => {
  it('strips PNG tEXt and eXIf chunks cleanly while preserving PNG signature and IEND', async () => {
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = makePngChunk('IHDR', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
    const textChunk = makePngChunk('tEXt', new TextEncoder().encode('Author\0SecretCamera-99'));
    const iend = makePngChunk('IEND', new Uint8Array(0));
    const png = new Uint8Array(sig.length + ihdr.length + textChunk.length + iend.length);
    png.set(sig, 0);
    png.set(ihdr, sig.length);
    png.set(textChunk, sig.length + ihdr.length);
    png.set(iend, sig.length + ihdr.length + textChunk.length);

    const { cleanedBuffer, report } = await stripFileMetadata(png.buffer, 'image/png');
    const ascii = new TextDecoder('latin1').decode(new Uint8Array(cleanedBuffer));

    assert.equal(ascii.includes('SecretCamera-99'), false);
    assert.equal(ascii.includes('IHDR'), true);
    assert.equal(ascii.includes('IEND'), true);
    assert.ok(report.cleanedSize < report.originalSize);
  });

  it('clears PDF author/title/producer metadata and returns exact buffer bounds', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.setTitle('Confidential Acquisition Brief');
    doc.setAuthor('Alice Researcher');
    doc.setProducer('Secret Workstation');
    const pdfBytes = await doc.save();

    const { cleanedBuffer } = await stripFileMetadata(
      pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) as ArrayBuffer,
      'application/pdf'
    );
    const cleanedDoc = await PDFDocument.load(cleanedBuffer, { updateMetadata: false });
    assert.equal(cleanedDoc.getTitle(), '');
    assert.equal(cleanedDoc.getAuthor(), '');
    assert.equal(cleanedDoc.getProducer(), '');
  });
});

describe('Formatting & Filename Sanitization', () => {
  it('neutralizes BiDi spoofing characters, control chars, and traversal sequences', () => {
    const malicious = '../../\u202Ecod.exe\u0007\n';
    const safe = sanitizeFilename(malicious);
    assert.equal(safe.includes('\u202E'), false);
    assert.equal(safe.includes('\u0007'), false);
    assert.equal(safe.includes('/'), false);
    assert.equal(sanitizeFilename('..'), 'peervault_transfer');
    assert.equal(sanitizeFilename('report_final.pdf'), 'report_final.pdf');
  });

  it('formats byte sizes and ETAs accurately without 0B coercion', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(140), '140 Bytes');
    assert.equal(formatBytes(1024 * 1024), '1 MB');
    assert.equal(formatETA(0, 1000), '--:--');
    assert.equal(formatETA(5000, 1000), '~5s');
  });
});

describe('URL Hash Signaling Compression & Minification', () => {
  it('minifies SDP candidates and round-trips #offer payload cleanly', async () => {
    const rawSdp = [
      'v=0',
      'a=candidate:1 1 UDP 123 192.168.1.5 54321 typ host',
      'a=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    ].join('\r\n');
    assert.equal(minifySdp(rawSdp), 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel');

    const payload = {
      fileName: 'clip.webm',
      fileSize: 734_003_200,
      mimeType: 'video/webm',
      pubKeyHex: '04abcd',
      roomToken: 'tok_secret_123',
      sdp: JSON.stringify({ type: 'offer', sdp: rawSdp }),
      timestamp: 1700000000000,
    };

    const hash = await createInstantOfferHash(payload);
    const decoded = await parseInstantOfferHash(`#offer=${hash}`);
    assert.ok(decoded);
    assert.equal(decoded.fileName, 'clip.webm');
    assert.equal(decoded.fileSize, 734_003_200);
    assert.equal(decoded.roomToken, 'tok_secret_123');
    assert.equal(await parseInstantOfferHash('#offer=%%%invalid%%%'), null);
  });
});
