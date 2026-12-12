import type { NextConfig } from "next";
import path from "path";

const isProd = process.env.NODE_ENV === "production";
const scriptSrc = isProd
  ? "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://checkout.dodopayments.com"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com https://checkout.dodopayments.com";

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname),
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains; preload" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Content-Security-Policy",
            value: `default-src 'self'; ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://avatars.githubusercontent.com https://quickchart.io https://kroki.io https://images.unsplash.com; font-src 'self' data:; media-src 'self' https://res.cloudinary.com https://raw.githubusercontent.com; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.github.com https://challenges.cloudflare.com https://kroki.io https://api.dodopayments.com https://test.dodopayments.com https://checkout.dodopayments.com; frame-src https://challenges.cloudflare.com https://checkout.dodopayments.com https://test.dodopayments.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://github.com https://checkout.dodopayments.com https://test.dodopayments.com;`,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
