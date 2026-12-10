import { SYMBOL_SPECS, type Material } from "@aes/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearSymbolThumbnailCache,
  disposeSymbolThumbnailRenderer,
  generateSymbolThumbnails,
  getCachedSymbolThumbnail,
  getSymbolThumbnailCacheSize,
  render2DSymbolFallback,
  SYMBOL_THUMB_HEIGHT,
  SYMBOL_THUMB_WIDTH,
} from "./symbol-thumbnail";

const SAMPLE_MATERIALS: Material[] = [
  {
    id: "m1",
    code: "metal_bronze_anodised",
    name: "Bronze Anodised",
    category: "metal",
    color_hex: "#8C6239",
    roughness: 0.35,
    metalness: 0.8,
    opacity: 1,
    texture: "none",
    texture_scale: 1,
    cost_tier: "luxury",
    description: null,
    is_active: true,
  },
  {
    id: "m2",
    code: "wood_teak",
    name: "Teak",
    category: "wood",
    color_hex: "#8B5A2B",
    roughness: 0.7,
    metalness: 0,
    opacity: 1,
    texture: "wood",
    texture_scale: 1,
    cost_tier: "premium",
    description: null,
    is_active: true,
  },
];

describe("Architectural symbol thumbnail renderer & cache", () => {
  afterEach(() => {
    clearSymbolThumbnailCache();
    disposeSymbolThumbnailRenderer();
  });

  it("generates valid 240x180 PNG fallback data URLs for all 22 exterior symbols", () => {
    expect(SYMBOL_SPECS).toHaveLength(22);
    for (const spec of SYMBOL_SPECS) {
      const url = render2DSymbolFallback(spec, "#8B5A2B");
      expect(url.startsWith("data:image/png;base64,")).toBe(true);
      const bytes = Buffer.from(url.split(",")[1], "base64");
      expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(bytes.subarray(12, 16).toString("ascii")).toBe("IHDR");
      expect(bytes.readUInt32BE(16)).toBe(SYMBOL_THUMB_WIDTH);
      expect(bytes.readUInt32BE(20)).toBe(SYMBOL_THUMB_HEIGHT);
    }
  });

  it("populates shared cache on first batch and returns cache hits on repeat calls", () => {
    expect(getSymbolThumbnailCacheSize()).toBe(0);

    const first = generateSymbolThumbnails(SYMBOL_SPECS, SAMPLE_MATERIALS);
    expect(Object.keys(first)).toHaveLength(22);
    expect(getSymbolThumbnailCacheSize()).toBe(22);

    for (const spec of SYMBOL_SPECS) {
      expect(first[spec.id]).toBe(getCachedSymbolThumbnail(spec));
      expect(first[spec.id].startsWith("data:image/png;base64,")).toBe(true);
    }

    // Second batch returns exact cached strings immediately without touching document/WebGL
    const second = generateSymbolThumbnails(SYMBOL_SPECS, SAMPLE_MATERIALS);
    expect(second).toEqual(first);
    expect(() => disposeSymbolThumbnailRenderer()).not.toThrow();
  });

  it("gracefully falls back when WebGL creation fails and always disposes safely", () => {
    const createSpy = vi.fn(() => {
      throw new Error("WebGL disabled");
    });
    vi.stubGlobal("document", { createElement: createSpy });
    try {
      const thumbs = generateSymbolThumbnails(SYMBOL_SPECS.slice(0, 4), SAMPLE_MATERIALS);
      expect(Object.keys(thumbs)).toHaveLength(4);
      for (const val of Object.values(thumbs)) {
        expect(val.startsWith("data:image/png;base64,")).toBe(true);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
