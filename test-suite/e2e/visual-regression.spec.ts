import { test, expect } from '@playwright/test';

test.describe('Hardened PeerVault Visual Regression & UI Suite', () => {
  const BASE_URL = process.env.TEST_URL || 'http://localhost:3000';

  const viewports = [
    { name: 'Mobile iPhone SE', width: 375, height: 667 },
    { name: 'Tablet iPad', width: 768, height: 1024 },
    { name: 'Desktop Full HD', width: 1920, height: 1080 },
  ];

  for (const vp of viewports) {
    test(`Homepage Layout & Canvas Check - ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(BASE_URL);
      await page.waitForLoadState('networkidle');

      // Verify essential UI elements
      await expect(page.locator('h1')).toBeVisible();
      await expect(page.getByText('PeerVault').first()).toBeVisible();

      // Take snapshot (fullPage for Desktop)
      await page.screenshot({
        path: `test-results/homepage-${vp.width}x${vp.height}.png`,
        fullPage: vp.width === 1920,
      });
    });

    test(`Send Page Dropzone Check - ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE_URL}/send`);
      await page.waitForLoadState('networkidle');

      await expect(page.locator('h1')).toBeVisible();
      await page.screenshot({ path: `test-results/send-page-${vp.width}x${vp.height}.png` });
    });

    test(`ClipVault Page Check - ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE_URL}/clip`);
      await page.waitForLoadState('networkidle');

      await expect(page.locator('h1')).toBeVisible();
      await page.screenshot({ path: `test-results/clip-page-${vp.width}x${vp.height}.png` });
    });

    test(`Dashboard Page Check - ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE_URL}/dashboard`);
      await page.waitForLoadState('networkidle');

      await expect(page.locator('h1')).toBeVisible();
      await page.screenshot({ path: `test-results/dashboard-page-${vp.width}x${vp.height}.png` });
    });

    test(`Verify Page Check - ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE_URL}/verify`);
      await page.waitForLoadState('networkidle');

      await expect(page.locator('h1')).toBeVisible();
      await page.screenshot({ path: `test-results/verify-page-${vp.width}x${vp.height}.png` });
    });

    test(`Admin Telemetry Lock & Legal Pages Check - ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE_URL}/admin/telemetry`);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('h1')).toBeVisible();
      await expect(page.getByText('Admin Access Lock')).toBeVisible();
      if (vp.width === 1920) {
        await page.screenshot({ path: `test-results/telemetry-lock-${vp.width}x${vp.height}.png` });
      }

      await page.goto(`${BASE_URL}/privacy`);
      await expect(page.locator('h1')).toBeVisible();
      await page.goto(`${BASE_URL}/terms`);
      await expect(page.locator('h1')).toBeVisible();

      await page.route('**/api/signal*', async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              offer: {
                roomId: `pw_vis_${vp.width}`,
                fileName: 'studio_master_4k.mp4',
                fileSize: 48_000_000,
                mimeType: 'video/mp4',
                passphraseRequired: false,
                kyberPubKeyHex: 'ab'.repeat(32),
              },
              senderCandidates: [],
              receiverCandidates: [],
            }),
          });
        } else {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
        }
      });
      await page.goto(`${BASE_URL}/receive/pw_vis_${vp.width}?t=mocktoken`);
      await expect(page.getByRole('button', { name: /Accept & Receive File/i })).toBeVisible({ timeout: 10000 });
      if (vp.width === 1920 || vp.width === 375) {
        await page.screenshot({ path: `test-results/receive-accept-${vp.width}x${vp.height}.png` });
      }
      await page.unroute('**/api/signal*');
    });
  }
});
