import path from "node:path";
import type { NextConfig } from "next";

// The browser talks to the FastAPI backend through the same-origin runtime proxy at
// src/app/api/[...path]/route.ts (which reads BACKEND_URL per request), so session cookies stay
// first-party (httpOnly, SameSite=Lax) and changing BACKEND_URL never requires rebuilding Next.js.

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
