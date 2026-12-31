import type { NextConfig } from 'next'

const config: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins: ['*.localhost'],
  experimental: { serverActions: { bodySizeLimit: '4mb' } }, // school lists in Excel
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'same-origin' }, // one-time links must not leak to other sites
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }]
  },
}
export default config
