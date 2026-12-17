import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The shared workspace package is consumed straight from its build output.
  transpilePackages: ['@saagardrishti/shared'],
  // Pages link src/app/icon.svg, but some browsers still ask for /favicon.ico
  // directly; answer with the same icon instead of a 404.
  async rewrites() {
    return [{ source: '/favicon.ico', destination: '/icon.svg' }];
  },
};

export default nextConfig;
