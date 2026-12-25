import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/archivo';
import './globals.css';
import './mobile.css';

export const metadata: Metadata = { title: 'Wickwork', description: 'Charts, bar replay and backtesting', appleWebApp: { capable: true, title: 'Wickwork' } };
export const viewport: Viewport = { themeColor: '#FFFFFF', width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
