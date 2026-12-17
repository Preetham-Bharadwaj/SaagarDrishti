import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The shared workspace package is consumed straight from its build output.
  transpilePackages: ['@saagardrishti/shared'],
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
