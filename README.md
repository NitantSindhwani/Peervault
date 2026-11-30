# 🔒 Hardened PeerVault

> **Zero-Knowledge, Browser-to-Browser, Peer-to-Peer Binary File-Streaming Platform**

Powered by **WebRTC DataChannels**, **WebAssembly SIMD Crypto**, **BBR Congestion Control**, **IndexedDB Auto-Resume**, and **Hardware WebAuthn Biometric Attestation**.

---

## ⚡ Overview

Hardened PeerVault enables users to stream multi-gigabyte datasets directly between browser client devices without central cloud file storage infrastructure.

Unlike standard WebRTC wrappers, PeerVault incorporates custom flow control, WebAssembly-accelerated cryptography, zero-knowledge OPAQUE/ECDH key exchanges, auto-resume token persistence, 0ms URL-embedded signaling, and system telemetry.

---

## 🛡️ Anti-Hacker & Interception Protection

### Built-in Zero-Trust Security Stack
1. **End-to-End Encryption (AES-256-GCM):** Ephemeral ECDH P-256 key agreement derived on-device. Plaintext keys and unencrypted file bytes never touch central servers or network relays.
2. **BLAKE3 Merkle Tree Hash Validation:** Every incoming chunk's hash is validated against the Merkle Root. If a hacker attempts a Man-in-the-Middle (MITM) attack to inject malicious data, the hash mismatch immediately fails and drops the corrupted chunk.
3. **COOP / COEP Isolation & Security Headers:** `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` prevent Spectre/Meltdown side-channel memory leaks.
4. **Self-Destruct & Expiring Rooms:** Configurable Room TTL (1h to 72h) and maximum download caps ensure links automatically self-destruct after use.

---

## ☁️ Cloudflare Workers Deployment (OpenNext + Wrangler)

PeerVault is pre-configured for **Cloudflare Workers** via `@opennextjs/cloudflare` (`open-next.config.ts` and `wrangler.jsonc`):

1. **Build & Deploy Commands:**
   - **Build command:** `npm run build` (runs `opennextjs-cloudflare build` -> builds Next.js standalone + `.open-next/worker.js` & `.open-next/assets`)
   - **Deploy command:** `npx wrangler deploy` (or `npm run deploy`)
2. **Optional Multi-Isolate KV Signaling (`SIGNAL_KV`):**
   - For persistent cross-edge `/api/signal` rooms and `/api/log` telemetry, create a KV namespace (`npx wrangler kv namespace create SIGNAL_KV`) and attach binding `"SIGNAL_KV"` in `wrangler.jsonc` or Cloudflare Dashboard -> Workers -> Bindings.
   - Without `SIGNAL_KV`, PeerVault runs seamlessly via Nostr relays + in-isolate memory fallback.
3. **Optional Secrets (`npx wrangler secret put <KEY>`):** `CF_TURN_TOKEN_ID`, `CF_TURN_API_TOKEN`, `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`, `ADMIN_TELEMETRY_SECRET`.

### Cloudflare Edge Security (Free Tier):
1. **SSL/TLS:** Set Encryption mode to **Full (Strict)** under SSL/TLS settings.
2. **DDoS & Bot Fight Mode:** Enable **Bot Fight Mode** under Security -> Bots.
3. **Web Application Firewall (WAF):** Enable managed rules under Security -> WAF.

---

## 🛠️ Project Structure

```
Peervault/
├── app/                      # Next.js App Router (Send, Receive, ClipVault, Dashboard, Admin)
│   ├── admin/telemetry/      # System Master Telemetry Dashboard (Password Protected)
│   ├── api/log/              # Zero-cost IP & transfer audit logger endpoint
│   ├── api/pubkey/           # Ed25519 public key endpoint
│   ├── api/signal/           # Native 0-cost Next.js in-memory signaling route
│   ├── clip/                 # ClipVault real-time P2P clipboard sync page
│   ├── dashboard/            # Telemetry node & transfer history
│   ├── receive/[roomId]/     # Recipient stream & WebAuthn attestation page
│   └── send/                 # Sender stream & folder slicer setup page
├── components/               # UI components (BentoGrid, TelemetryDashboard, FolderTreeViewer)
├── lib/
│   ├── auth/                 # WebAuthn passkey hardware attestation
│   ├── crypto/               # WebCrypto AES-256-GCM, ECDH, OPAQUE, BLAKE3 Merkle Tree
│   ├── disk/                 # 4-Tier Stream Disk Assembly
│   ├── hooks/                # Master useTransfer state machine
│   ├── resume/               # IndexedDB session persistence store
│   ├── utils/                # Formatters & directory tree walker
│   └── webrtc/               # BBR Pacer, URL-signaling, Multi-Transport
└── test-suite/               # Playwright visual regression & E2E test suite
```

---

## 🚀 Quick Start

### Prerequisites
- Node.js 18.x or higher
- npm / pnpm / yarn

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/your-username/peervault.git
cd peervault

# 2. Install dependencies
npm install

# 3. Start the development server (Zero Environment Keys Required!)
npm run dev
```

Open `http://localhost:3000` in your browser.

---

## 🧪 Testing

```bash
# Run unit tests & TypeScript typecheck
npm run test:unit
npx tsc --noEmit

# Build Next.js + OpenNext Cloudflare Worker bundle
npm run build

# Run Playwright E2E suite (Chromium)
npm run test:e2e -- --project=chromium
```

---

## 📄 License

MIT License. See `LICENSE` for details.
