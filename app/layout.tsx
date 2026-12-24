import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/archivo';
import './globals.css';

export const metadata: Metadata = { title: 'Wickwork', description: 'Charts, bar replay and backtesting' };
export const viewport: Viewport = { themeColor: '#FFFFFF', width: 'device-width', initialScale: 1 };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
