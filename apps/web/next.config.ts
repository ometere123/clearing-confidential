import type { NextConfig } from "next";

// Same-origin API rewrites are only enabled for an explicitly configured independent Worker.
// Local development falls back to the local Wrangler process. Production never targets a default service.
const API = process.env.CLEARING_CONFIDENTIAL_API_ORIGIN ?? (process.env.NODE_ENV === "development" ? "http://localhost:8787" : undefined);
const config: NextConfig = {
    transpilePackages: ["@clearing-confidential/sdk", "@clearing-confidential/baselines", "@clearing-confidential/schema", "@clearing-confidential/verifier", "@clearing-confidential/fixtures", "@clearing-confidential/soroban", "@clearing-confidential/privacy-core"],
  async rewrites() { return API ? [{ source: "/v1/:path*", destination: `${API}/v1/:path*` }] : []; },
  async headers() {
    return [{ source: "/(.*)", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, { key: "X-Frame-Options", value: "DENY" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ] }];
  },
  turbopack: {},
};
export default config;
