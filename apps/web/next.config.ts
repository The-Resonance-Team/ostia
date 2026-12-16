import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Playwright and the local smoke run use 127.0.0.1, which Next dev treats as
  // a cross-origin dev resource unless it is named here.
  allowedDevOrigins: ['127.0.0.1'],
};

export default nextConfig;
