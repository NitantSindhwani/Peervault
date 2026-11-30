import { NextResponse } from 'next/server';
import os from 'os';

export const dynamic = 'force-dynamic';

const VIRTUAL_ADAPTER_PATTERN = /(vethernet|wsl|hyper-v|virtualbox|vmware|docker|vboxnet|vmnet|loopback|tailscale|zerotier|tun|tap|utun|br-)/i;

function scoreIpv4Candidate(name: string, address: string): number {
  if (address.startsWith('169.254.') || address.startsWith('127.')) return -100;
  let score = 0;
  if (VIRTUAL_ADAPTER_PATTERN.test(name)) score -= 50;
  if (/wi-?fi|wlan|airport|en0|eth0/i.test(name)) score += 30;
  if (address.startsWith('192.168.')) score += 25;
  else if (address.startsWith('10.')) score += 15;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(address)) score += 5;
  return score;
}

export async function GET() {
  let lanIp: string | null = null;

  try {
    const nets = os.networkInterfaces();
    const candidates: Array<{ address: string; score: number }> = [];
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === 'IPv4' && !net.internal) {
          candidates.push({
            address: net.address,
            score: scoreIpv4Candidate(name, net.address),
          });
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    if (candidates.length > 0 && candidates[0].score > -50) {
      lanIp = candidates[0].address;
    } else if (candidates.length > 0) {
      lanIp = candidates[0].address;
    }
  } catch {
    // Edge/serverless runtimes without host NIC access fall back safely
  }

  return NextResponse.json({ lanIp: lanIp || '127.0.0.1' });
}
