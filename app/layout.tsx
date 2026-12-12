import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Travelbytrain — voice train booking (demo)',
  description:
    'Say where you are going. A voice-first train ticket booking prototype. All train, fare and payment data is simulated.',
};

export const viewport: Viewport = {
  themeColor: '#10467d',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
