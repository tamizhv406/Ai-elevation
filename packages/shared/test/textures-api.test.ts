import { describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError } from "../src/api";
import { generateTexture, TEXTURE_PATTERNS } from "../src/textures";

describe("generateTexture", () => {
  it("produces deterministic RGBA data for every pattern", () => {
    for (const p of TEXTURE_PATTERNS) {
      const a = generateTexture(p, "#d8c7ae", 32)!;
      const b = generateTexture(p, "#d8c7ae", 32)!;
      expect(a.size).toBe(32);
      expect(a.data.length).toBe(32 * 32 * 4);
      expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true);
    }
  });
  it("tints toward the requested colour", () => {
    const t = generateTexture("plaster", "#ff0000", 16)!;
    let r = 0, g = 0;
    for (let i = 0; i < t.data.length; i += 4) { r += t.data[i]; g += t.data[i + 1]; }
    expect(r).toBeGreaterThan(g * 2);
  });
  it("marks jaali as having transparency and returns null for unknown patterns", () => {
    expect(generateTexture("jaali", "#aa5533", 32)!.alpha).toBe(true);
    expect(generateTexture("nope", "#000000")).toBeNull();
  });
});

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("ApiClient", () => {
  it("sends the CSRF header in cookie mode and parses error envelopes", async () => {
    const fetchImpl = vi.fn(async () => json(400, { error: { code: "bad", message: "Nope", details: { fields: { name: "Required" } } } }));
    const api = new ApiClient({ baseUrl: "http://x", mode: "cookie", fetchImpl });
    const err = await api.projects.create({ name: "" } as never).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("bad");
    expect(err.fields).toEqual({ name: "Required" });
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(new Headers(init.headers).get("X-Requested-With")).toBe("aes-web");
    expect(init.credentials).toBe("same-origin"); // cookies never sent cross-origin
  });

  it("refreshes a bearer session once on 401 and retries", async () => {
    let access = "old";
    const tokens = { getAccess: async () => access, getRefresh: async () => "r1", set: vi.fn(async (a: string) => { access = a; }), clear: vi.fn(async () => {}) };
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/auth/refresh")) return json(200, { access_token: "new", refresh_token: "r2", user: {}, token_type: "bearer", expires_in: 900 });
      return new Headers(init.headers).get("Authorization") === "Bearer new" ? json(200, { id: "u1" }) : json(401, { error: { code: "unauthorized", message: "x", details: {} } });
    });
    const api = new ApiClient({ baseUrl: "http://x", mode: "bearer", tokens, fetchImpl: fetchImpl as never });
    expect(await api.auth.me()).toEqual({ id: "u1" });
    expect(tokens.set).toHaveBeenCalledWith("new", "r2");
  });

  it("calls onUnauthorized when refresh fails", async () => {
    const onUnauthorized = vi.fn();
    const fetchImpl = vi.fn(async () => json(401, { error: { code: "unauthorized", message: "x", details: {} } }));
    const api = new ApiClient({ baseUrl: "http://x", mode: "cookie", fetchImpl: fetchImpl as never, onUnauthorized });
    await expect(api.projects.list()).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("treats the session probe (auth.me) as quiet: 401 rejects without calling onUnauthorized", async () => {
    const onUnauthorized = vi.fn();
    const fetchImpl = vi.fn(async () => json(401, { error: { code: "unauthorized", message: "x", details: {} } }));
    const api = new ApiClient({ baseUrl: "http://x", mode: "cookie", fetchImpl: fetchImpl as never, onUnauthorized });
    await expect(api.auth.me()).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).not.toHaveBeenCalled();
    // It still tries to refresh the session first.
    expect(fetchImpl.mock.calls.map((c) => String((c as unknown as [string])[0]))).toEqual(["http://x/api/auth/me", "http://x/api/auth/refresh"]);
  });
});
