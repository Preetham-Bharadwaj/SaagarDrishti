import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // A second copy of the app (the local geofencing demonstration) builds into its
  // own folder, so it never writes over the .next of one already running.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // The shared workspace package is consumed straight from its build output.
  transpilePackages: ['@saagardrishti/shared'],
  poweredByHeader: false,
  // Development only: its round badge lies over the phone's Ask button, so a
  // tap on Ask opened Next's own menu. Errors still open their overlay.
  devIndicators: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // No other site may show these pages inside its own (clickjacking:
          // a hidden sign-in form under a fake button).
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // GPS and the microphone are used by this site only; the camera never.
          {
            key: 'Permissions-Policy',
            value: 'geolocation=(self), microphone=(self), camera=()',
          },
          // Google's sign-in popup has to be able to answer this window.
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
        ],
      },
      {
        // An old copy of this file would go on serving an old app.
        source: '/sw.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }],
      },
    ];
  },
  // Pages link src/app/icon.svg, but some browsers still ask for /favicon.ico
  // directly; answer with the same icon instead of a 404.
  async rewrites() {
    // With API_PROXY_TARGET the browser talks only to this site, which passes
    // API calls on. The chat cookie is then first-party: browsers that block
    // third-party cookies would otherwise lose signed-out chats.
    const api = process.env.API_PROXY_TARGET?.replace(/\/+$/, '');
    return [
      { source: '/favicon.ico', destination: '/icon.svg' },
      ...(api
        ? [
            { source: '/api/:path*', destination: `${api}/api/:path*` },
            { source: '/health', destination: `${api}/health` },
          ]
        : []),
    ];
  },
};

export default nextConfig;
