/**
 * Hardened PeerVault Formatting Utilities
 */

export function formatBytes(bytes: number, decimals: number = 2): string {
  if (!bytes || bytes <= 0 || !isFinite(bytes)) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '0.0 MB/s';
  const mbps = bytesPerSec / (1024 * 1024);
  if (mbps >= 1) {
    return `${mbps.toFixed(1)} MB/s`;
  }
  const kbps = bytesPerSec / 1024;
  return `${kbps.toFixed(0)} KB/s`;
}

export function formatETA(remainingBytes: number, speedBytesPerSec: number): string {
  if (!speedBytesPerSec || speedBytesPerSec <= 0 || !isFinite(speedBytesPerSec) || !isFinite(remainingBytes) || remainingBytes <= 0) {
    return '--:--';
  }
  const seconds = Math.ceil(remainingBytes / speedBytesPerSec);
  if (seconds < 60) {
    return `~${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remSec = seconds % 60;
  if (minutes < 60) {
    return `~${minutes}m ${remSec}s`;
  }
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return `~${hours}h ${remMin}m`;
}

export function formatHash(hex: string | null | undefined): string {
  if (!hex) return '----------------';
  if (hex.length <= 16) return hex;
  return `${hex.substring(0, 8)}...${hex.substring(hex.length - 8)}`;
}

export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const remSec = seconds % 60;
  return `${mins}m ${remSec}s`;
}

/**
 * Removes control characters, BiDi/RTL override spoofing characters (e.g. U+202E),
 * and path traversal sequences while preserving readable Unicode filenames.
 */
export function sanitizeFilename(rawName: string | null | undefined, fallback = 'peervault_transfer'): string {
  if (!rawName || typeof rawName !== 'string') return fallback;
  const normalized = rawName
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[/\\]/g, '_')
    .trim();

  const segmentsCleared = normalized.replace(/^\.+$/, '');
  if (!segmentsCleared || segmentsCleared === '..' || segmentsCleared === '.') {
    return fallback;
  }
  return segmentsCleared.slice(0, 240);
}

export interface PassphraseStrengthResult {
  score: 1 | 2 | 3 | 4;
  label: 'Weak' | 'Fair' | 'Strong' | 'Vault-Grade';
  entropyBits: number;
}

/**
 * Estimates password entropy bits from alphabet diversity and length so users can
 * gauge brute-force resistance locally before PBKDF2-SHA256 derivation.
 */
export function evaluatePassphraseStrength(passphrase: string): PassphraseStrengthResult {
  if (!passphrase) {
    return { score: 1, label: 'Weak', entropyBits: 0 };
  }

  let poolSize = 0;
  if (/[a-z]/.test(passphrase)) poolSize += 26;
  if (/[A-Z]/.test(passphrase)) poolSize += 26;
  if (/[0-9]/.test(passphrase)) poolSize += 10;
  if (/[^a-zA-Z0-9\s]/.test(passphrase)) poolSize += 32;
  if (/\s/.test(passphrase)) poolSize += 1;

  const uniqueRatio = Math.min(1, new Set(passphrase).size / Math.max(1, passphrase.length));
  const rawBits = passphrase.length * Math.log2(Math.max(2, poolSize)) * (0.65 + 0.35 * uniqueRatio);
  const entropyBits = Math.round(rawBits);

  if (entropyBits >= 80 && passphrase.length >= 12) {
    return { score: 4, label: 'Vault-Grade', entropyBits };
  }
  if (entropyBits >= 56 && passphrase.length >= 8) {
    return { score: 3, label: 'Strong', entropyBits };
  }
  if (entropyBits >= 36 && passphrase.length >= 6) {
    return { score: 2, label: 'Fair', entropyBits };
  }
  return { score: 1, label: 'Weak', entropyBits };
}
