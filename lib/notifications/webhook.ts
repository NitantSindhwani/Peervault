/**
 * PeerVault Real Webhook Notification Dispatcher
 * Supports Discord Webhooks & Slack Incoming Webhooks
 */

export interface TransferEvent {
  type: 'sent' | 'received';
  fileName: string;
  fileSize: number;
  merkleRoot?: string;
  durationSec?: number;
}

export async function sendTestWebhook(url: string): Promise<{ success: boolean; error?: string }> {
  if (!url || !url.startsWith('https://')) {
    return { success: false, error: 'Please enter a valid HTTPS webhook URL' };
  }

  const isSlack = url.includes('slack.com');
  const payload = isSlack
    ? {
        text: `*PeerVault Test Notification*\nWebhook connection verified successfully. You will receive instant alerts here when direct P2P transfers complete.`,
      }
    : {
        username: 'PeerVault Relay',
        embeds: [
          {
            title: `PeerVault Test Notification`,
            description: `Webhook connection verified successfully. You will receive instant alerts here whenever a P2P transfer finishes.`,
            color: 0xff5424,
            fields: [
              { name: 'Status', value: 'Verified & Active', inline: true },
              { name: 'Encryption', value: 'Zero-Knowledge P2P', inline: true },
            ],
            footer: { text: 'PeerVault Direct P2P' },
            timestamp: new Date().toISOString(),
          },
        ],
      };

  try {
    const res = await fetch('/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, payload }),
    });

    if (!res.ok) {
      let apiError = `Webhook rejected with status ${res.status}`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) apiError = body.error;
      } catch {
        // Ignore JSON parse failures
      }
      return { success: false, error: apiError };
    }
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to reach webhook URL' };
  }
}

export async function dispatchTransferNotification(event: TransferEvent): Promise<void> {
  if (typeof window === 'undefined') return;

  const url = localStorage.getItem('peervault_webhook_url');
  if (!url || !url.startsWith('https://')) return;

  const sizeStr =
    event.fileSize >= 1024 * 1024
      ? `${(event.fileSize / (1024 * 1024)).toFixed(2)} MB`
      : `${Math.max(1, Math.round(event.fileSize / 1024))} KB`;
  const actionText = event.type === 'sent' ? 'Sent' : 'Received';
  const merkleShort = event.merkleRoot ? `${event.merkleRoot.slice(0, 16)}...` : 'Verified';
  const isSlack = url.includes('slack.com');

  const payload = isSlack
    ? {
        text: `*PeerVault Transfer Complete*\n• *File:* \`${event.fileName}\` (${sizeStr})\n• *Action:* Successfully ${actionText}\n• *Merkle Root:* \`${merkleShort}\`\n• *Integrity:* BLAKE3 Merkle Verified`,
      }
    : {
        username: 'PeerVault Relay',
        embeds: [
          {
            title: `Transfer Successfully ${actionText}`,
            description: `A direct zero-knowledge WebRTC stream finished transferring across devices.`,
            color: 0x22c55e,
            fields: [
              { name: 'File Name', value: `\`${event.fileName}\``, inline: true },
              { name: 'File Size', value: sizeStr, inline: true },
              { name: 'Integrity', value: `BLAKE3 (\`${merkleShort}\`)`, inline: true },
              { name: 'Delivery Mode', value: 'End-to-End Encrypted P2P', inline: true },
            ],
            footer: { text: 'PeerVault Direct P2P' },
            timestamp: new Date().toISOString(),
          },
        ],
      };

  try {
    await fetch('/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, payload }),
    });
  } catch (err) {
    console.warn('[Webhook] Failed to dispatch transfer alert:', err);
  }
}
