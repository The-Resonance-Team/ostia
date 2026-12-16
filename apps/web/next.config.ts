import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Playwright and the local smoke run use 127.0.0.1, and the host-mapped
  // auth spec serves the apex and two subdomains; Next dev treats each as a
  // cross-origin dev resource unless it is named here.
  allowedDevOrigins: ['127.0.0.1', 'ostia.test', 'alice.ostia.test', 'bob.ostia.test'],
};

export default nextConfig;
