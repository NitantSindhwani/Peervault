import { NextResponse } from 'next/server';
import os from 'os';

export const dynamic = 'force-dynamic';

export async function GET() {
  let lanIp: string | null = null;

  try {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        // Find IPv4 non-internal address
        if (net.family === 'IPv4' && !net.internal) {
          lanIp = net.address;
          break;
        }
      }
      if (lanIp) break;
    }
  } catch {
    // Edge/serverless runtimes without host NIC access fall back safely
  }

  return NextResponse.json({ lanIp: lanIp || '127.0.0.1' });
}
