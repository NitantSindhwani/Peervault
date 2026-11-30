import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const { url, payload } = await request.json();

    if (!url || typeof url !== 'string' || !url.startsWith('https://')) {
      return NextResponse.json({ error: 'Valid HTTPS webhook URL is required' }, { status: 400 });
    }

    // Only allow known HTTPS webhook domains with no embedded credentials
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password || (parsedUrl.port && parsedUrl.port !== '443')) {
      return NextResponse.json({ error: 'Webhook URL must be clean HTTPS without credentials or custom ports' }, { status: 403 });
    }
    const hostname = parsedUrl.hostname.toLowerCase();
    const allowedHosts = ['discord.com', 'discordapp.com', 'hooks.slack.com', 'webhook.office.com'];
    if (!allowedHosts.some((h) => hostname === h || hostname.endsWith(`.${h}`))) {
      return NextResponse.json({ error: 'Webhook host must be Discord, Slack, or Teams' }, { status: 403 });
    }

    const upstreamRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!upstreamRes.ok) {
      return NextResponse.json(
        { error: `Upstream rejected with status ${upstreamRes.status}` },
        { status: upstreamRes.status }
      );
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Webhook dispatch failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
