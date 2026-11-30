import type { Metadata } from 'next';
import { spaceGrotesk, ibmPlexSans, jetbrainsMono } from './fonts';
import './globals.css';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';

export const metadata: Metadata = {
  title: 'PeerVault | Zero-Knowledge Direct P2P Streaming',
  description: 'Encrypted browser-to-browser file transfer at direct wire speed. No cloud uploads, no accounts, no file size caps.',
  keywords: ['WebRTC', 'P2P', 'Zero Knowledge', 'File Transfer', 'Encrypted Streaming', 'BLAKE3'],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className={`${spaceGrotesk.variable} ${ibmPlexSans.variable} ${jetbrainsMono.variable} font-sans antialiased bg-[var(--bg-main)] text-[var(--text-primary)] min-h-[100dvh] flex flex-col`}>
        <Navbar />
        <main className="flex-1">
          {children}
        </main>
        <Footer />
      </body>
    </html>
  );
}
