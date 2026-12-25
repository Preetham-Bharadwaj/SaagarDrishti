import type { NextConfig } from 'next';

/**
 * Where the browser finds the API. A site that passes the calls on itself
 * (API_PROXY_TARGET) needs no address, so on a host that one setting is enough:
 * forgetting the other must not send visitors to their own computer.
 */
const browserApi =
  process.env.NEXT_PUBLIC_API_URL ?? (process.env.API_PROXY_TARGET ? '' : 'http://localhost:4000');

/**
 * What a page may load and whom it may talk to. If a script ever got in where
 * it should not, it could still not come from another site, nor send what it
 * read there. Next puts its own page data in inline scripts, so those stay
 * allowed: a nonce would mean building every page anew for each visit, and a
 * page that opens offline has nobody to build it. Production only, because the
 * development server needs eval and a socket.
 */
function contentRules(): string {
  const rules = ["frame-ancestors 'none'"];
  if (process.env.NODE_ENV !== 'production') return rules.join('; ');
  const google = 'https://accounts.google.com';
  const maps = [
    'https://tile.openstreetmap.org',
    'https://tiles.maps.eox.at',
    'https://gibs.earthdata.nasa.gov',
    // A map of the owner's own choosing (components/map/basemaps.ts).
    ...(process.env.NEXT_PUBLIC_MAP_TILE_URL?.match(/^https?:\/\/[^/]+/) ?? []).map((site) =>
      site.replace(/\{[^}]*\}/, '*'),
    ),
  ];
  return [
    ...rules,
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' ${google}`,
    `style-src 'self' 'unsafe-inline' ${google}`,
    `connect-src 'self' ${browserApi} ${google}`,
    `img-src 'self' data: ${maps.join(' ')}`,
    "font-src 'self' data:",
    `frame-src ${google}`,
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ]
    .join('; ')
    .replace(/ +/g, ' ');
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: { NEXT_PUBLIC_API_URL: browserApi },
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
          { key: 'Content-Security-Policy', value: contentRules() },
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
