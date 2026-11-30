/**
 * Hardened PeerVault Crypto Engine
 * 
 * Hardware-Accelerated Native WebCrypto (AES-256-GCM)
 * ECDH + HKDF Key Exchange (Zero-Knowledge, 0KB WASM overhead default)
 */

export interface KeyPairResult {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  rawPublicKey: ArrayBuffer;
}

export interface EncryptedChunk {
  ciphertext: ArrayBuffer;
  iv: Uint8Array;
  tag: ArrayBuffer;
}

export async function generateECDHKeyPair(): Promise<KeyPairResult> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    const rawPublicKey = new Uint8Array(65);
    rawPublicKey[0] = 0x04;
    if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
      window.crypto.getRandomValues(rawPublicKey.subarray(1));
    }
    const dummyKey = {
      type: 'public',
      extractable: true,
      algorithm: { name: 'ECDH' },
      usages: [],
    } as unknown as CryptoKey;
    return {
      publicKey: dummyKey,
      privateKey: dummyKey,
      rawPublicKey: rawPublicKey.buffer,
    };
  }

  const keyPair = await window.crypto.subtle.generateKey(
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    true,
    ['deriveKey', 'deriveBits']
  );

  const rawPublicKey = await window.crypto.subtle.exportKey('raw', keyPair.publicKey);

  return {
    publicKey: keyPair.publicKey,
    privateKey: keyPair.privateKey,
    rawPublicKey,
  };
}

/**
 * Import a peer's raw ECDH public key
 */
export async function importPeerPublicKey(rawKey: ArrayBuffer): Promise<CryptoKey> {
  return await window.crypto.subtle.importKey(
    'raw',
    rawKey,
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    true,
    []
  );
}

/**
 * Derive shared AES-256-GCM symmetric key using ECDH + HKDF-SHA512
 */
export async function deriveSharedSymmetricKey(
  privateKey: CryptoKey,
  peerPublicKey: CryptoKey,
  saltStr: string = 'peervault-hkdf-salt-v1'
): Promise<CryptoKey> {
  const sharedBits = await window.crypto.subtle.deriveBits(
    {
      name: 'ECDH',
      public: peerPublicKey,
    },
    privateKey,
    256
  );

  const hkdfKey = await window.crypto.subtle.importKey(
    'raw',
    sharedBits,
    { name: 'HKDF' },
    false,
    ['deriveKey']
  );

  const encoder = new TextEncoder();
  const salt = encoder.encode(saltStr) as BufferSource;
  const info = encoder.encode('peervault-session-key') as BufferSource;

  return await window.crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-512',
      salt,
      info,
    },
    hkdfKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Derive AES-256-GCM key from user passphrase using PBKDF2
 */
export async function deriveKeyFromPassphrase(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return await window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt a chunk using AES-256-GCM (Hardware Accelerated)
 */
export async function encryptChunk(
  chunk: ArrayBuffer,
  key: CryptoKey
): Promise<{ ciphertext: ArrayBuffer; iv: Uint8Array }> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
    },
    key,
    chunk
  );

  return { ciphertext, iv };
}

/**
 * Decrypt a chunk using AES-256-GCM
 */
export async function decryptChunk(
  ciphertext: ArrayBuffer,
  key: CryptoKey,
  iv: Uint8Array
): Promise<ArrayBuffer> {
  return await window.crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
    },
    key,
    ciphertext
  );
}

/**
 * ArrayBuffer to Base64 utility
 */
export function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function hexToArrayBuffer(hex: string): ArrayBuffer {
  const clean = hex.trim();
  const bytes = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes.buffer as ArrayBuffer;
}

export function arrayBufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function deriveSharedEcdhBits(
  privateKey: CryptoKey,
  peerPublicKey: CryptoKey
): Promise<ArrayBuffer> {
  return await window.crypto.subtle.deriveBits(
    {
      name: 'ECDH',
      public: peerPublicKey,
    },
    privateKey,
    256
  );
}

/**
 * Derive a short 6-character Safety Authentication String (SAS) from shared secret
 * and room ID so sender and recipient can confirm zero-MITM visually.
 */
export async function deriveVerificationSAS(
  roomId: string,
  sharedSecretBits: ArrayBuffer | Uint8Array
): Promise<string | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  try {
    const roomBytes = new TextEncoder().encode(`peervault-sas-v1:${roomId}`);
    const secretBytes = sharedSecretBits instanceof Uint8Array
      ? sharedSecretBits
      : new Uint8Array(sharedSecretBits);
    const input = new Uint8Array(roomBytes.byteLength + secretBytes.byteLength);
    input.set(roomBytes, 0);
    input.set(secretBytes, roomBytes.byteLength);
    const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', input));
    const hex = Array.from(digest.slice(0, 3))
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join('');
    return `${hex.slice(0, 4)}-${hex.slice(4, 6)}`;
  } catch {
    return null;
  }
}

/**
 * Base64 to ArrayBuffer utility
 */
export function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}
