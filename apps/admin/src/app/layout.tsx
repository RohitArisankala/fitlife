import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Operations console',
  description: 'Internal console for trainers, content, coaching, finance and safety.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
