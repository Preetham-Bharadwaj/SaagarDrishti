import type { MetadataRoute } from 'next';

/** What a phone needs to put the app on its home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'SaagarDrishti',
    short_name: 'SaagarDrishti',
    description:
      'Fishing zones, sea weather, official warnings and routes for fishermen on the Indian coast.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#F6FAFB',
    theme_color: '#087F98',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
