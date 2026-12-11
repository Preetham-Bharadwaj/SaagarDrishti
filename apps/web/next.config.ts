import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The shared workspace package is consumed straight from its build output.
  transpilePackages: ['@saagardrishti/shared'],
};

export default nextConfig;
