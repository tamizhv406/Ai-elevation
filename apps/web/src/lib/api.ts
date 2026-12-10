"use client";

import { ApiClient } from "@aes/shared";

/** Pages that work without a session; an expired session never redirects away from them. */
const PUBLIC_PATHS = ["/login", "/register", "/forgot-password", "/reset-password", "/verify-email"];

// Same-origin requests through the Next.js rewrite proxy; the session lives in httpOnly cookies.
export const api = new ApiClient({
  baseUrl: "",
  mode: "cookie",
  onUnauthorized: () => {
    if (typeof window !== "undefined" && !PUBLIC_PATHS.some((p) => window.location.pathname === p || window.location.pathname.startsWith(`${p}/`))) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      // Full page load on purpose: clears all in-memory client state after the session ends.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/login?next=${next}`);
    }
  },
});

export { ApiError } from "@aes/shared";
