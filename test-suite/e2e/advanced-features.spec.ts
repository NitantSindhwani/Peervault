import { test, expect } from '@playwright/test';
import crypto from 'crypto';
import fs from 'fs';

test.describe('PeerVault Production Feature & Security Verification Suite', () => {
  test('Encrypted Note / Code transfers P2P and renders inside inline viewer', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.getByRole('button', { name: /Encrypted Note \/ Code/i }).click();
    await senderPage.locator('#note-filename-input').fill('deploy-secrets.json');
    await senderPage.locator('#note-content-input').fill('{\n  "apiKey": "pv_live_98765",\n  "rotateDays": 30\n}');

    await senderPage.getByRole('button', { name: /Encrypt & Generate Note Link/i }).click();
    const shareInput = senderPage.locator('#share-link-url-input');
    await expect(shareInput).toBeVisible({ timeout: 10000 });
    const shareUrl = await shareInput.inputValue();

    await receiverPage.goto(shareUrl);
    await expect(receiverPage.getByRole('heading', { name: 'deploy-secrets.json' }).first()).toBeVisible({ timeout: 10000 });
    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();

    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });
    await expect(receiverPage.getByText(/"apiKey": "pv_live_98765"/).first()).toBeVisible({ timeout: 10000 });
    await expect(receiverPage.getByRole('button', { name: /Copy Text/i })).toBeVisible();
    await receiverPage.screenshot({ path: 'test-results/note-receive.png', fullPage: true });

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('Batch multi-file upload uses STORE ZIP and opens in ArchiveExplorer', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.locator('#file-input').setInputFiles([
      'd:/Peervault/scratch/test-note.txt',
      'd:/Peervault/scratch/test-playable.mp4',
    ]);

    await expect(senderPage.getByText(/^0 B$/)).toHaveCount(0);
    await expect(senderPage.getByText(/Zero-delay STORE packaging active/i)).toBeVisible();

    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();
    const shareUrl = await senderPage.locator('#share-link-url-input').inputValue();

    await receiverPage.goto(shareUrl);
    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();

    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });
    await expect(receiverPage.getByText(/Archive Contents/i)).toBeVisible({ timeout: 10000 });
    await expect(receiverPage.getByText('2 files')).toBeVisible({ timeout: 10000 });
    await expect(receiverPage.getByText('test-note.txt')).toBeVisible();
    await expect(receiverPage.getByText('test-playable.mp4')).toBeVisible();

    // Preview text entry straight inside the browser without unzipping externally
    await receiverPage.getByRole('button', { name: 'Preview' }).first().click();
    await expect(receiverPage.getByText(/PeerVault Archive Verification Sample/i)).toBeVisible({ timeout: 10000 });
    await receiverPage.screenshot({ path: 'test-results/archive-explorer.png', fullPage: true });

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('Sender and Receiver compute identical order-invariant BLAKE3 Merkle Root on multi-chunk WebM', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.locator('#file-input').setInputFiles('d:/Peervault/scratch/test-playable.webm');
    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();

    const shareUrl = await senderPage.locator('#share-link-url-input').inputValue();
    await receiverPage.goto(shareUrl);
    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();

    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });
    await expect(senderPage.getByTestId('sender-merkle-root')).toBeVisible({ timeout: 20000 });
    const senderRoot = (await senderPage.getByTestId('sender-merkle-root').innerText()).trim();
    const rxCodeText = (await receiverPage.locator('code').filter({ hasText: /^[a-f0-9]{64}$/i }).first().innerText()).trim();

    expect(senderRoot).toMatch(/^[a-f0-9]{64}$/i);
    expect(rxCodeText).toBe(senderRoot);
    await expect(receiverPage.getByText('ROOT MISMATCH')).toHaveCount(0);

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('ClipVault pairs two browser tabs over P2P DataChannel and syncs text', async ({ browser }) => {
    test.setTimeout(60000);
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await pageA.goto('/clip');
    await pageA.getByRole('button', { name: /Generate Pairing Code/i }).click();

    const pairInput = pageA.locator('#clip-pair-url-input');
    await expect(pairInput).toBeVisible({ timeout: 10000 });
    const pairUrl = await pairInput.inputValue();

    await pageB.goto(pairUrl);

    await expect(pageA.getByText('synced').first()).toBeVisible({ timeout: 20000 });
    await expect(pageB.getByText('synced').first()).toBeVisible({ timeout: 20000 });

    const testSnippet = 'PeerVault P2P Clipboard Secret 42';
    await pageA.getByLabel('Encrypted P2P Clipboard Buffer').fill(testSnippet);
    await expect(pageB.getByLabel('Encrypted P2P Clipboard Buffer')).toHaveValue(testSnippet, { timeout: 10000 });
    await pageB.screenshot({ path: 'test-results/clip-synced.png', fullPage: true });

    await ctxA.close();
    await ctxB.close();
  });

  test('Wrong transfer password surfaces Incorrect Decryption Password retry flow', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.locator('#passphrase-input').fill('correct-vault-pass');
    await senderPage.locator('#file-input').setInputFiles('d:/Peervault/scratch/test-note.txt');
    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();

    const shareUrl = await senderPage.locator('#share-link-url-input').inputValue();
    await receiverPage.goto(shareUrl);

    await receiverPage.locator('#receive-passphrase-input').fill('wrong-vault-pass');
    await receiverPage.getByRole('button', { name: /Decrypt & Join Stream/i }).click();

    await expect(receiverPage.getByRole('heading', { name: /Incorrect Decryption Password/i })).toBeVisible({ timeout: 20000 });
    await expect(receiverPage.getByRole('button', { name: /Re-enter Password/i })).toBeVisible();

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('API capability auth, ICE, entitlements, telemetry, and legal routes behave cleanly', async ({ request, page }) => {
    const entRes = await request.get('/api/entitlements');
    expect(entRes.status()).toBe(200);
    const entJson = await entRes.json();
    expect(entJson.billingEnforced).toBe(false);
    expect(entJson.previewAllUnlocked).toBe(true);
    expect(entJson.plans.length).toBe(3);

    const iceRes = await request.get('/api/ice');
    expect(iceRes.status()).toBe(200);
    const iceJson = await iceRes.json();
    expect(Array.isArray(iceJson.iceServers)).toBe(true);
    expect(iceJson.iceServers.length).toBeGreaterThanOrEqual(3);

    const logUnauthorized = await request.get('/api/log');
    expect(logUnauthorized.status()).toBe(401);

    // Room capability token protection on /api/signal
    const capRoom = `pv_testcap_${Date.now()}`;
    const capToken = 'secret_cap_token_123456';
    const capHash = crypto.createHash('sha256').update(capToken).digest('hex');

    const regRes = await request.post('/api/signal', {
      headers: { 'x-room-token': capToken },
      data: {
        roomId: capRoom,
        action: 'submit_offer',
        authHash: capHash,
        offer: { sdp: '{"type":"offer","sdp":"dummy"}' },
      },
    });
    expect(regRes.status()).toBe(200);

    const deniedGet = await request.get(`/api/signal?roomId=${capRoom}`);
    expect(deniedGet.status()).toBe(403);

    const okGet = await request.get(`/api/signal?roomId=${capRoom}`, {
      headers: { 'x-room-token': capToken },
    });
    expect(okGet.status()).toBe(200);

    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const route of ['/privacy', '/terms', '/admin/telemetry']) {
      await page.goto(route);
      await page.waitForLoadState('domcontentloaded');
    }
    expect(errors).toEqual([]);
  });

  test('Abort button cleanly cancels staged transfer on /send', async ({ page }) => {
    await page.goto('/send');
    await page.locator('#file-input').setInputFiles('d:/Peervault/scratch/test-note.txt');
    await page.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();

    await expect(page.getByText(/Waiting for Recipient to Open Link/i)).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Abort' }).click();
    await expect(page.getByRole('heading', { name: 'Transfer Aborted' })).toBeVisible({ timeout: 5000 });
  });

  test('Client metadata scrubber strips PNG tEXt camera tags before P2P encryption', async ({ browser }) => {
    test.setTimeout(60000);
    // Construct a minimal 1x1 transparent PNG with a custom tEXt metadata chunk
    const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');
    const ihdr = Buffer.from('0000000d49484452000000010000000108060000001f15c489', 'hex');
    const idat = Buffer.from('0000000b49444154789c636000020000050001e226059b', 'hex');
    const iend = Buffer.from('0000000049454e44ae426082', 'hex');

    const textData = Buffer.from('CameraModel\0SecretDevice-XYZ-999', 'utf8');
    const textType = Buffer.from('tEXt', 'ascii');
    const textLen = Buffer.alloc(4);
    textLen.writeUInt32BE(textData.length, 0);
    const textCrc = Buffer.alloc(4); // Fake CRC is valid enough for byte-level strip test before IDAT
    const textChunk = Buffer.concat([textLen, textType, textData, textCrc]);
    const pngWithMeta = Buffer.concat([pngHeader, ihdr, textChunk, idat, iend]);

    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.locator('#file-input').setInputFiles({
      name: 'photo-with-meta.png',
      mimeType: 'image/png',
      buffer: pngWithMeta,
    });

    await expect(senderPage.getByText('photo-with-meta.png').first()).toBeVisible();
    await senderPage.getByRole('button', { name: /Toggle EXIF and PDF Metadata Stripping/i }).click();
    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();

    await expect(senderPage.getByText(/Metadata stripped locally: PNG tEXt Chunks/i)).toBeVisible({ timeout: 10000 });
    const shareUrl = await senderPage.locator('#share-link-url-input').inputValue();

    await receiverPage.goto(shareUrl);
    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });

    const blobHref = await receiverPage.locator('a[download="photo-with-meta.png"]').getAttribute('href');
    expect(blobHref).toBeTruthy();

    const receivedTextScan = await receiverPage.evaluate(async (url) => {
      const res = await fetch(url!);
      const buf = new Uint8Array(await res.arrayBuffer());
      const ascii = new TextDecoder('latin1').decode(buf);
      return { size: buf.byteLength, hasSecretTag: ascii.includes('SecretDevice-XYZ-999') };
    }, blobHref);

    expect(receivedTextScan.hasSecretTag).toBe(false);
    expect(receivedTextScan.size).toBeLessThan(pngWithMeta.byteLength);

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('Scan QR Modal Enter Room Code tab rejects off-domain URLs and routes full Share Link with #offer= hash', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.locator('#file-input').setInputFiles('d:/Peervault/scratch/test-playable.mp4');
    await expect(senderPage.getByText('test-playable.mp4').first()).toBeVisible({ timeout: 10000 });

    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();
    const shareInput = senderPage.locator('#share-link-url-input');
    await expect(shareInput).toBeVisible({ timeout: 10000 });
    const shareUrl = await shareInput.inputValue();
    expect(shareUrl).toContain('/receive/pv_');
    expect(shareUrl).toContain('#offer=');

    await receiverPage.goto('/');
    await receiverPage.getByRole('button', { name: /Scan PeerVault QR Code/i }).click();
    const dialog = receiverPage.locator('#qr-scanner-dialog');
    await expect(dialog).toBeVisible({ timeout: 5000 });

    await dialog.getByRole('button', { name: 'Enter Room Code', exact: true }).click();
    const manualInput = dialog.locator('input[type="text"]');

    // Reject external non-PeerVault links
    await manualInput.fill('https://evil.example/phish');
    await dialog.getByRole('button', { name: /Connect & Start Stream/i }).click();
    await expect(dialog.getByText(/Invalid PeerVault link/i)).toBeVisible({ timeout: 5000 });

    // Submit valid full Share Link preserving #offer= fragment
    await manualInput.fill(shareUrl);
    await dialog.getByRole('button', { name: /Connect & Start Stream/i }).click();

    await receiverPage.waitForURL(/\/receive\/pv_.*#offer=/, { timeout: 15000 });
    await expect(dialog).toBeHidden({ timeout: 5000 });
    await expect(receiverPage.getByRole('heading', { name: 'test-playable.mp4' }).first()).toBeVisible({ timeout: 10000 });
    await expect(receiverPage.getByText(/^0 B$/)).toHaveCount(0);

    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('Offline BLAKE3 Verifier (/verify) validates real file root, loads receipt JSON, and detects 1-byte tampering', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.locator('#file-input').setInputFiles('d:/Peervault/scratch/test-playable.webm');
    await expect(senderPage.getByText('test-playable.webm').first()).toBeVisible({ timeout: 10000 });
    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();

    const shareUrl = await senderPage.locator('#share-link-url-input').inputValue();
    await expect(senderPage.locator('#share-link-url-input')).toBeVisible({ timeout: 10000 });

    await receiverPage.goto(shareUrl);
    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 25000 });

    const senderMerkle = (await senderPage.locator('[data-testid="sender-merkle-root"]').textContent())?.trim() || '';
    expect(senderMerkle).toMatch(/^[a-f0-9]{64}$/);

    // Click Audit File on Verifier link from /receive completion screen
    await receiverPage.getByRole('link', { name: /Audit File on Verifier/i }).click();
    await receiverPage.waitForURL(/\/verify\?root=/, { timeout: 10000 });
    await expect(receiverPage.locator('#verify-expected-root')).toHaveValue(senderMerkle);

    await receiverPage.locator('#verify-file-input').setInputFiles('d:/Peervault/scratch/test-playable.webm');
    await receiverPage.getByRole('button', { name: /Compute & Verify BLAKE3 Merkle Root/i }).click();
    await expect(receiverPage.getByText(/CRYPTOGRAPHIC MATCH/i)).toBeVisible({ timeout: 15000 });
    await expect(receiverPage.locator('[data-testid="verify-computed-root"]')).toHaveText(senderMerkle);

    // Flip 1 byte in memory -> Verifier must report HASH MISMATCH
    const tamperedBytes = fs.readFileSync('d:/Peervault/scratch/test-playable.webm');
    tamperedBytes[Math.floor(tamperedBytes.length / 2)] ^= 0xff;
    await receiverPage.locator('#verify-file-input').setInputFiles({
      name: 'tampered-playable.webm',
      mimeType: 'video/webm',
      buffer: tamperedBytes,
    });
    await receiverPage.getByRole('button', { name: /Compute & Verify BLAKE3 Merkle Root/i }).click();
    await expect(receiverPage.getByText(/HASH MISMATCH/i)).toBeVisible({ timeout: 15000 });

    // Load receipt JSON with WebAuthn metadata
    const certJson = JSON.stringify({
      file_name: 'test-playable.webm',
      file_size_bytes: tamperedBytes.length,
      chunk_size_bytes: 65408,
      merkle_root_blake3: senderMerkle,
      encryption_mode: 'ECDH P-256 + AES-256-GCM',
      webauthn_biometric_attestation: { verified: true, credential_id: 'cred_demo' },
    });
    await receiverPage.locator('#verify-receipt-input').setInputFiles({
      name: 'receipt.json',
      mimeType: 'application/json',
      buffer: Buffer.from(certJson),
    });
    await expect(receiverPage.getByText('Loaded Delivery Certificate')).toBeVisible({ timeout: 5000 });
    await expect(receiverPage.getByText('SIGNED', { exact: true })).toBeVisible();

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('Dashboard audits transfer receipts, enforces webhook SSRF allowlist, and exports JSON', async ({ browser }) => {
    test.setTimeout(60000);
    const context = await browser.newContext();
    const senderPage = await context.newPage();
    const receiverPage = await context.newPage();

    // Generate a real completed transfer inside the same browser context so localStorage holds receipts
    await senderPage.goto('/send');
    await senderPage.getByRole('button', { name: /Encrypted Note \/ Code/i }).click();
    await senderPage.locator('#note-filename-input').fill('audit-check.txt');
    await senderPage.locator('#note-content-input').fill('PeerVault receipt test payload');
    await senderPage.getByRole('button', { name: /Encrypt & Generate Note Link/i }).click();
    const shareInput = senderPage.locator('#share-link-url-input');
    await expect(shareInput).toBeVisible({ timeout: 10000 });
    const shareUrl = await shareInput.inputValue();

    await receiverPage.goto(shareUrl);
    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });

    await senderPage.goto('/dashboard');
    await expect(senderPage.getByText('audit-check.txt').first()).toBeVisible({ timeout: 10000 });

    // Search filter + Sent/Received toggle
    await senderPage.locator('#receipt-search-input').fill('audit-check');
    await expect(senderPage.getByText('audit-check.txt').first()).toBeVisible();
    await senderPage.locator('#receipt-search-input').fill('nonexistent-file-xyz');
    await expect(senderPage.getByText(/No receipts match the active search/i)).toBeVisible();
    await senderPage.locator('#receipt-search-input').fill('');

    // SSRF allowlist rejection surfaced without client bypass
    await senderPage.locator('#webhook-url-input').fill('https://evil.example/webhook');
    await senderPage.getByRole('button', { name: /Send Test Ping/i }).click();
    await expect(senderPage.getByText(/Webhook host must be Discord, Slack, or Teams/i)).toBeVisible({ timeout: 5000 });

    // Clear History resets receipt list cleanly
    await senderPage.locator('#clear-receipts-btn').click();
    await expect(senderPage.getByText('No Transfer Receipts Recorded')).toBeVisible({ timeout: 5000 });

    await context.close();
  });

  test('ClipVault Format JSON, Secret Mask toggle, and Clear sync live across paired tabs', async ({ browser }) => {
    test.setTimeout(60000);
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await pageA.goto('/clip');
    await pageA.getByRole('button', { name: /Generate Pairing Code/i }).click();
    const pairInput = pageA.locator('#clip-pair-url-input');
    await expect(pairInput).toBeVisible({ timeout: 10000 });
    const pairUrl = await pairInput.inputValue();

    await pageB.goto(pairUrl);
    await expect(pageA.getByText('synced').first()).toBeVisible({ timeout: 20000 });
    await expect(pageB.getByText('synced').first()).toBeVisible({ timeout: 20000 });

    const bufA = pageA.getByLabel('Encrypted P2P Clipboard Buffer');
    const bufB = pageB.getByLabel('Encrypted P2P Clipboard Buffer');

    await pageA.locator('#clip-mask-btn').click();
    await expect(bufA).toHaveAttribute('data-masked', 'true');

    await bufA.fill('{"tier":"pro","verified":true}');
    await pageA.locator('#clip-format-json-btn').click();
    await expect(bufB).toHaveValue('{\n  "tier": "pro",\n  "verified": true\n}', { timeout: 10000 });

    await pageA.locator('#clip-clear-btn').click();
    await expect(bufB).toHaveValue('', { timeout: 10000 });

    await ctxA.close();
    await ctxB.close();
  });

  test('Encrypted Peer Chat exchanges messages bidirectionally over open WebRTC control lane', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.getByRole('button', { name: /Encrypted Note \/ Code/i }).click();
    await senderPage.locator('#note-filename-input').fill('chat-session.txt');
    await senderPage.locator('#note-content-input').fill('Side-channel session payload');
    await senderPage.getByRole('button', { name: /Encrypt & Generate Note Link/i }).click();

    const shareInput = senderPage.locator('#share-link-url-input');
    await expect(shareInput).toBeVisible({ timeout: 10000 });
    const shareUrl = await shareInput.inputValue();

    await receiverPage.goto(shareUrl);
    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });

    // Sender opens PeerChatPanel and sends an encrypted note
    await senderPage.locator('#peer-chat-toggle').click();
    await senderPage.locator('#peer-chat-input').fill('Checksum confirmed from sender');
    await senderPage.locator('#peer-chat-send-btn').click();
    await expect(senderPage.locator('#peer-chat-messages')).toContainText('Checksum confirmed from sender');

    // Receiver observes unread pill, opens chat, verifies message + replies
    await expect(receiverPage.locator('[data-testid="peer-chat-unread"]')).toContainText('1 new', { timeout: 10000 });
    await receiverPage.locator('#peer-chat-toggle').click();
    await expect(receiverPage.locator('#peer-chat-messages')).toContainText('Checksum confirmed from sender');
    await expect(receiverPage.locator('#peer-chat-messages')).toContainText('AES-GCM');

    await receiverPage.locator('#peer-chat-input').fill('File decrypted cleanly on receiver');
    await receiverPage.locator('#peer-chat-send-btn').click();
    await expect(senderPage.locator('#peer-chat-messages')).toContainText('File decrypted cleanly on receiver', {
      timeout: 10000,
    });

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('ArchiveExplorer filters entries live and computes per-entry BLAKE3 Merkle digest', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.locator('#file-input').setInputFiles([
      'd:/Peervault/scratch/test-note.txt',
      'd:/Peervault/scratch/test-playable.mp4',
    ]);
    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();
    const shareUrl = await senderPage.locator('#share-link-url-input').inputValue();

    await receiverPage.goto(shareUrl);
    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });
    await expect(receiverPage.locator('#archive-search-input')).toBeVisible({ timeout: 10000 });

    // Filter entries cleanly
    await receiverPage.locator('#archive-search-input').fill('playable');
    await expect(receiverPage.getByText('1/2 files')).toBeVisible();
    await expect(receiverPage.locator('[data-testid="archive-entry-row"]')).toHaveCount(1);
    await expect(receiverPage.locator('[data-testid="archive-entry-row"]').first()).toContainText('test-playable.mp4');

    await receiverPage.locator('#archive-search-input').fill('');
    await expect(receiverPage.getByText('2 files')).toBeVisible();
    await expect(receiverPage.locator('[data-testid="archive-entry-row"]')).toHaveCount(2);

    // Compute per-entry BLAKE3 Merkle Root matching Offline Verifier
    const noteRow = receiverPage.locator('[data-testid="archive-entry-row"]', { hasText: 'test-note.txt' });
    await noteRow.getByRole('button', { name: /BLAKE3/i }).click();
    const hashBanner = noteRow.locator('[data-testid="archive-entry-hash"]');
    await expect(hashBanner).toBeVisible({ timeout: 5000 });
    await expect(hashBanner).toContainText(/BLAKE3:\s*[0-9a-f]{64}/);
    await expect(hashBanner.getByRole('link', { name: 'Verify' })).toHaveAttribute('href', /\/verify\?root=[0-9a-f]{64}/);

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('Diagnostics JSON export redacts SDP hashes and API endpoints enforce auth/tokens', async ({ browser, page }) => {
    test.setTimeout(60000);

    // 1. Admin Telemetry API returns 401 without valid secret key
    const unauthLogs = await page.request.get('/api/log');
    expect(unauthLogs.status()).toBe(401);

    // 2. Signal capability token protects protected rooms against unauthorized poll/answer
    const capRoom = `pw_cap_${Date.now()}`;
    const rawToken = 'cap_secret_xyz_999';
    const authHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    const createRes = await page.request.post('/api/signal', {
      data: {
        roomId: capRoom,
        action: 'submit_offer',
        authHash,
        offer: { sdp: '{"type":"offer","sdp":"v=0"}' },
      },
    });
    expect(createRes.status()).toBe(200);

    const noTokenGet = await page.request.get(`/api/signal?roomId=${capRoom}`);
    expect(noTokenGet.status()).toBe(403);

    const wrongTokenPost = await page.request.post('/api/signal', {
      headers: { 'x-room-token': 'wrong-token' },
      data: { roomId: capRoom, action: 'submit_answer', answer: { type: 'answer', sdp: 'v=0' } },
    });
    expect(wrongTokenPost.status()).toBe(403);

    const validTokenGet = await page.request.get(`/api/signal?roomId=${capRoom}`, {
      headers: { 'x-room-token': rawToken },
    });
    expect(validTokenGet.status()).toBe(200);
    const validBody = (await validTokenGet.json()) as Record<string, unknown>;
    expect(validBody.authHash).toBeUndefined();

    // 3. Diagnostics JSON export strips #offer hash from sender link
    const senderCtx = await browser.newContext({ acceptDownloads: true });
    const receiverCtx = await browser.newContext({ acceptDownloads: true });
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.getByRole('button', { name: /Encrypted Note \/ Code/i }).click();
    await senderPage.locator('#note-filename-input').fill('diag-note.txt');
    await senderPage.locator('#note-content-input').fill('Diagnostics export check payload');
    await senderPage.getByRole('button', { name: /Encrypt & Generate Note Link/i }).click();

    const shareUrl = await senderPage.locator('#share-link-url-input').inputValue();
    await receiverPage.goto(shareUrl);
    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });

    const [senderDownload] = await Promise.all([
      senderPage.waitForEvent('download'),
      senderPage.locator('[data-testid="export-diagnostics-btn"]').click(),
    ]);
    const senderPath = await senderDownload.path();
    expect(senderPath).toBeTruthy();
    const diagJson = JSON.parse(fs.readFileSync(senderPath!, 'utf8')) as {
      schemaVersion: string;
      role: string;
      redactedShareUrl: string | null;
      telemetry: { merkleRoot: string | null };
      logs: unknown[];
    };

    expect(diagJson.schemaVersion).toBe('1.0');
    expect(diagJson.role).toBe('sender');
    expect(diagJson.redactedShareUrl).toBeTruthy();
    expect(diagJson.redactedShareUrl?.includes('#')).toBe(false);
    expect(diagJson.telemetry.merkleRoot?.length).toBe(64);
    expect(diagJson.logs.length).toBeGreaterThan(0);

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('QR short URL without #offer resolves room via token-auth /api/signal, notifies sender live, and streams MP4 video', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.locator('#file-input').setInputFiles('d:/Peervault/scratch/test-playable.mp4');
    await expect(senderPage.getByText('test-playable.mp4').first()).toBeVisible();
    await expect(senderPage.getByText(/^0 B$/)).toHaveCount(0);

    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();
    const shareInput = senderPage.locator('#share-link-url-input');
    await expect(shareInput).toBeVisible({ timeout: 10000 });
    const fullShareUrl = await shareInput.inputValue();

    // Strip #offer= hash to replicate scanning the QR code directly (?t= token preserved, zero hash)
    expect(fullShareUrl).toContain('?t=');
    const qrShortUrl = fullShareUrl.split('#')[0];

    await expect(senderPage.locator('[data-testid="sender-peer-status"]')).toContainText(/Awaiting 2nd Device/i);

    await receiverPage.goto(qrShortUrl);
    await expect(receiverPage.getByRole('button', { name: /Accept & Receive File/i })).toBeVisible({ timeout: 15000 });

    // Sender must recognize 2nd device BEFORE recipient even taps Accept
    await expect(senderPage.locator('[data-testid="sender-peer-status"]')).toContainText(/2nd Device Online/i, {
      timeout: 10000,
    });

    await receiverPage.getByRole('button', { name: /Accept & Receive File/i }).click();
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });

    const rxVideo = receiverPage.locator('video').first();
    await expect(rxVideo).toBeVisible({ timeout: 10000 });
    await expect.poll(async () => {
      return await rxVideo.evaluate((el: HTMLVideoElement) => ({
        readyState: el.readyState,
        videoWidth: el.videoWidth,
        error: el.error ? el.error.code : null,
      }));
    }, { timeout: 10000 }).toMatchObject({
      readyState: expect.any(Number),
      error: null,
    });
    expect(await rxVideo.evaluate((el: HTMLVideoElement) => el.videoWidth)).toBeGreaterThan(0);

    await senderCtx.close();
    await receiverCtx.close();
  });

  test('Passphrase-locked transfer gates recipient, displays strength meter, and unlocks via Enter key', async ({ browser }) => {
    test.setTimeout(60000);
    const senderCtx = await browser.newContext();
    const receiverCtx = await browser.newContext();
    const senderPage = await senderCtx.newPage();
    const receiverPage = await receiverCtx.newPage();

    await senderPage.goto('/send');
    await senderPage.getByRole('button', { name: /Encrypted Note \/ Code/i }).click();
    await senderPage.locator('#note-filename-input').fill('vault-key.txt');
    await senderPage.locator('#note-content-input').fill('SECRET_PASSPHRASE_VERIFIED_PAYLOAD');

    await senderPage.locator('#passphrase-input').fill('Swiss-Carbon-Vault#99!');
    await expect(senderPage.locator('[data-testid="passphrase-strength-meter"]')).toContainText(/Vault-Grade Passphrase/i);

    await senderPage.getByRole('button', { name: /Encrypt & Generate Note Link/i }).click();
    const shareUrl = await senderPage.locator('#share-link-url-input').inputValue();

    await receiverPage.goto(shareUrl);
    await expect(receiverPage.getByText(/Password Protected Stream/i)).toBeVisible({ timeout: 15000 });

    await receiverPage.locator('#receive-passphrase-input').fill('Swiss-Carbon-Vault#99!');
    await receiverPage.locator('#receive-passphrase-input').press('Enter');

    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });
    await expect(receiverPage.getByText('SECRET_PASSPHRASE_VERIFIED_PAYLOAD')).toBeVisible({ timeout: 10000 });

    await senderCtx.close();
    await receiverCtx.close();
  });
});
