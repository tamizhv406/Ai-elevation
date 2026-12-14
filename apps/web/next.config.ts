import path from "node:path";
import type { NextConfig } from "next";

// The browser talks to the FastAPI backend through this same-origin proxy, so session cookies stay
// first-party (httpOnly, SameSite=Lax) and no API keys or backend URLs are exposed to the client.
// Note: Next.js evaluates rewrites() at build time on Vercel, so redeploy without build cache after updating BACKEND_URL.
function resolveBackendUrl(): string {
  const raw = process.env.BACKEND_URL?.trim();
  if (!raw) {
    if (process.env.VERCEL) {
      console.warn(
        "[next.config] BACKEND_URL is not set on Vercel; /api/* rewrites will point to http://127.0.0.1:8000 until BACKEND_URL is configured and redeployed."
      );
    }
    return "http://127.0.0.1:8000";
  }
  const normalized = raw.replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(normalized)) {
    throw new Error(`[next.config] Invalid BACKEND_URL "${raw}": expected http:// or https:// URL`);
  }
  return normalized;
}

const BACKEND_URL = resolveBackendUrl();

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  transpilePackages: ["@aes/shared"],
  outputFileTracingRoot: path.join(__dirname, "../.."),
  poweredByHeader: false,
  turbopack: {
    root: path.join(__dirname, "../.."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
