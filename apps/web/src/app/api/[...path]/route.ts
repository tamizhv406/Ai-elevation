import { type NextRequest, NextResponse } from "next/server";

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
  // Avoid upstream gzip/br so Node fetch does not mismatch Content-Encoding / Content-Length
  // and SSE streams are never compressed/buffered unexpectedly.
  "accept-encoding",
]);

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "set-cookie",
]);

type DuplexRequestInit = RequestInit & { duplex?: "half" };

function resolveBackendUrl(): string {
  const raw = process.env.BACKEND_URL?.trim();
  if (!raw) {
    return "http://127.0.0.1:8000";
  }
  const normalized = raw.replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(normalized)) {
    throw new Error(`[api-proxy] Invalid BACKEND_URL "${raw}": expected http:// or https:// URL`);
  }
  return normalized;
}

function buildUpstreamHeaders(req: NextRequest): Headers {
  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_REQUEST_HEADERS.has(key.toLowerCase())) {
      headers.set(key, value);
    }
  });

  const host = req.headers.get("host");
  if (host && !headers.has("x-forwarded-host")) {
    headers.set("x-forwarded-host", host);
  }
  if (!headers.has("x-forwarded-proto")) {
    headers.set("x-forwarded-proto", req.nextUrl.protocol.replace(/:$/, "") || "http");
  }
  return headers;
}

function buildResponseHeaders(upstream: globalThis.Response): Headers {
  const headers = new Headers();
  const hasContentEncoding = upstream.headers.has("content-encoding");

  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_RESPONSE_HEADERS.has(lower)) {
      return;
    }
    // Node fetch transparently decompresses encoded payloads; forwarding stale encoding/length
    // headers would corrupt client decoding.
    if (hasContentEncoding && (lower === "content-encoding" || lower === "content-length")) {
      return;
    }
    headers.append(key, value);
  });

  // Preserve multiple Set-Cookie headers (e.g., access + refresh cookies).
  const cookies = typeof upstream.headers.getSetCookie === "function" ? upstream.headers.getSetCookie() : [];
  if (cookies.length > 0) {
    for (const cookie of cookies) {
      headers.append("set-cookie", cookie);
    }
  } else {
    const singleCookie = upstream.headers.get("set-cookie");
    if (singleCookie) {
      headers.append("set-cookie", singleCookie);
    }
  }

  return headers;
}

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<globalThis.Response> {
  await context.params;

  let backendUrl: string;
  try {
    backendUrl = resolveBackendUrl();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid BACKEND_URL configuration";
    return NextResponse.json(
      { error: { code: "bad_gateway", message, details: {} } },
      { status: 500 },
    );
  }

  const targetUrl = `${backendUrl}${req.nextUrl.pathname}${req.nextUrl.search}`;
  const hasBody = req.method !== "GET" && req.method !== "HEAD" && req.body !== null;

  const init: DuplexRequestInit = {
    method: req.method,
    headers: buildUpstreamHeaders(req),
    redirect: "manual",
    cache: "no-store",
    signal: req.signal,
  };
  if (hasBody) {
    init.body = req.body;
    init.duplex = "half";
  }

  try {
    const upstream = await fetch(targetUrl, init);
    const resHeaders = buildResponseHeaders(upstream);
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: resHeaders,
    });
  } catch (err) {
    if (req.signal.aborted) {
      return new Response(null, { status: 499 });
    }
    const detail = err instanceof Error ? err.message : "Upstream connection failed";
    return NextResponse.json(
      { error: { code: "bad_gateway", message: "Backend service unavailable", details: { detail } } },
      { status: 502 },
    );
  }
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PUT = proxyRequest;
export const PATCH = proxyRequest;
export const DELETE = proxyRequest;
export const HEAD = proxyRequest;
export const OPTIONS = proxyRequest;
