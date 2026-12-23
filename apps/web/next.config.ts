import type { NextConfig } from 'next';

/**
 * Sent on every page. The dashboard manages Provider credentials, so it must
 * not be framed (clickjacking) or sniffed. HSTS is left to the edge that
 * terminates TLS for the tenant hosts: `includeSubDomains` there is a decision
 * about every host under the base domain, not about this app.
 */
const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Playwright and the local smoke run use 127.0.0.1, which Next dev treats as
  // a cross-origin dev resource unless it is named here.
  allowedDevOrigins: ['127.0.0.1'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
