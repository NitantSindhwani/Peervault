import { test, expect } from '@playwright/test';

test.describe('P2P File & Video Transfer Suite', () => {
  test('Full 150MB P2P WebM transfer between Sender and Receiver', async ({ browser }) => {
    test.setTimeout(90000);
    const senderContext = await browser.newContext();
    const receiverContext = await browser.newContext();

    const senderPage = await senderContext.newPage();
    const receiverPage = await receiverContext.newPage();

    senderPage.on('pageerror', (err) => console.error('[SENDER ERROR]', err));
    receiverPage.on('pageerror', (err) => console.error('[RECEIVER ERROR]', err));

    await senderPage.goto('/send');
    await expect(senderPage.getByText('Instant Direct P2P Sharing').first()).toBeVisible();

    const filePath = 'd:/Peervault/scratch/test-150mb.webm';
    await senderPage.locator('#file-input').setInputFiles(filePath);

    await expect(senderPage.getByText('test-150mb.webm').first()).toBeVisible();
    await expect(senderPage.getByText('150 MB').first()).toBeVisible();
    await expect(senderPage.getByText('0 B')).toHaveCount(0);

    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();

    const shareInput = senderPage.locator('#share-link-url-input');
    await expect(shareInput).toBeVisible({ timeout: 10000 });
    const shareUrl = await shareInput.inputValue();
    expect(shareUrl).toContain('/receive/pv_');

    await receiverPage.goto(shareUrl);

    const acceptButton = receiverPage.getByRole('button', { name: /Accept & Receive File/i });
    await expect(acceptButton).toBeVisible({ timeout: 15000 });
    await expect(receiverPage.getByText('150 MB').first()).toBeVisible();
    await acceptButton.click();

    await expect(senderPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 50000 });
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 50000 });

    await senderContext.close();
    await receiverContext.close();
  });

  test('Valid WebM video shows real size on /send, previews cleanly, transfers P2P, and plays on /receive', async ({ browser }) => {
    test.setTimeout(60000);
    const senderContext = await browser.newContext();
    const receiverContext = await browser.newContext();

    const senderPage = await senderContext.newPage();
    const receiverPage = await receiverContext.newPage();

    senderPage.on('pageerror', (err) => console.error('[VIDEO SENDER ERROR]', err));
    receiverPage.on('pageerror', (err) => console.error('[VIDEO RECEIVER ERROR]', err));

    await senderPage.goto('/send');
    await senderPage.locator('#file-input').setInputFiles('d:/Peervault/scratch/test-playable.webm');

    // Assert real size on /send (NOT 0 B) and pre-send video metadata resolution
    await expect(senderPage.getByText('test-playable.webm').first()).toBeVisible();
    await expect(senderPage.getByText(/KB/i).first()).toBeVisible();
    await expect(senderPage.getByText('0 B')).toHaveCount(0);
    await expect(senderPage.getByText('640×360').first()).toBeVisible({ timeout: 10000 });
    await senderPage.screenshot({ path: 'test-results/video-send-preview.png', fullPage: true });

    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();

    const shareInput = senderPage.locator('#share-link-url-input');
    await expect(shareInput).toBeVisible({ timeout: 10000 });
    const shareUrl = await shareInput.inputValue();

    await receiverPage.goto(shareUrl);
    const acceptButton = receiverPage.getByRole('button', { name: /Accept & Receive File/i });
    await expect(acceptButton).toBeVisible({ timeout: 15000 });
    await expect(receiverPage.getByText(/KB/i).first()).toBeVisible();
    await expect(receiverPage.getByText('0 B')).toHaveCount(0);

    await acceptButton.click();
    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });

    // Verify automatic per-room ECDH P-256 AES-256-GCM encryption + matching SAS code on both devices
    await expect(receiverPage.getByText(/ECDH P-256 \+ AES-256-GCM/i).first()).toBeVisible();
    const rxSasText = await receiverPage.getByText(/^SAS [A-F0-9]{4}-[A-F0-9]{2}$/).first().innerText();
    await expect(senderPage.getByText(rxSasText).first()).toBeVisible();

    // Verify in-app video element loads real blob stream and plays cleanly
    const rxVideo = receiverPage.locator('video').first();
    await expect(rxVideo).toBeVisible({ timeout: 10000 });

    await expect.poll(async () => {
      return await rxVideo.evaluate((el: HTMLVideoElement) => ({
        src: el.currentSrc || el.src,
        readyState: el.readyState,
        videoWidth: el.videoWidth,
        videoHeight: el.videoHeight,
        duration: el.duration,
        error: el.error ? el.error.code : null,
      }));
    }, { timeout: 10000 }).toMatchObject({
      videoWidth: 640,
      videoHeight: 360,
      error: null,
    });

    const playResult = await rxVideo.evaluate(async (el: HTMLVideoElement) => {
      el.muted = true;
      await el.play();
      return !el.paused && el.duration > 0;
    });
    expect(playResult).toBe(true);
    await receiverPage.screenshot({ path: 'test-results/video-receive-player.png', fullPage: true });

    await senderContext.close();
    await receiverContext.close();
  });

  test('Valid MP4 video shows real size on /send, transfers P2P, and plays on /receive', async ({ browser }) => {
    test.setTimeout(60000);
    const senderContext = await browser.newContext();
    const receiverContext = await browser.newContext();

    const senderPage = await senderContext.newPage();
    const receiverPage = await receiverContext.newPage();

    await senderPage.goto('/send');
    await senderPage.locator('#file-input').setInputFiles('d:/Peervault/scratch/test-playable.mp4');

    await expect(senderPage.getByText('test-playable.mp4').first()).toBeVisible();
    await expect(senderPage.getByText(/KB/i).first()).toBeVisible();
    await expect(senderPage.getByText('0 B')).toHaveCount(0);

    // Enable NIST FIPS 203 ML-KEM-1024 Post-Quantum Hybrid Key Lock
    await senderPage.getByRole('button', { name: /Toggle Post-Quantum ML-KEM-1024 Key Exchange/i }).click();
    await expect(senderPage.getByText(/ML-KEM-1024 \+ ECDH P-256 \+ AES-256-GCM/i).first()).toBeVisible();

    await senderPage.getByRole('button', { name: /Generate Instant Sharing Link/i }).click();
    const shareUrl = await senderPage.locator('#share-link-url-input').inputValue();

    await receiverPage.goto(shareUrl);
    const acceptButton = receiverPage.getByRole('button', { name: /Accept & Receive File/i });
    await expect(acceptButton).toBeVisible({ timeout: 15000 });
    await expect(receiverPage.getByText(/ML-KEM-1024 \+ ECDH \+ AES-256-GCM/i).first()).toBeVisible();
    await acceptButton.click();

    await expect(receiverPage.getByText(/File Stream Complete/i).first()).toBeVisible({ timeout: 20000 });
    const rxSasText = await receiverPage.getByText(/^SAS [A-F0-9]{4}-[A-F0-9]{2}$/).first().innerText();
    await expect(senderPage.getByText(rxSasText).first()).toBeVisible();

    const rxVideo = receiverPage.locator('video').first();
    await expect(rxVideo).toBeVisible({ timeout: 10000 });

    const videoState = await rxVideo.evaluate(async (el: HTMLVideoElement) => {
      if (el.readyState < 1) {
        await new Promise((r) => el.addEventListener('loadedmetadata', r, { once: true }));
      }
      el.muted = true;
      await el.play();
      return {
        src: el.src,
        videoWidth: el.videoWidth,
        videoHeight: el.videoHeight,
        duration: el.duration,
        paused: el.paused,
        error: el.error ? el.error.code : null,
      };
    });

    expect(videoState.src.startsWith('blob:')).toBe(true);
    expect(videoState.videoWidth).toBe(640);
    expect(videoState.videoHeight).toBe(360);
    expect(videoState.duration).toBeGreaterThan(0);
    expect(videoState.paused).toBe(false);
    expect(videoState.error).toBeNull();

    await senderContext.close();
    await receiverContext.close();
  });
});
