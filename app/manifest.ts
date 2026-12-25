import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Wickwork', short_name: 'Wickwork', description: 'Charts, bar replay and backtesting', start_url: '/', display: 'standalone',
    background_color: '#FFFFFF', theme_color: '#F6F8F8',
    icons: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
  };
}
