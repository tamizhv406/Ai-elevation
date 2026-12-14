import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { neutralDesign, type Material, type StructureGeometry } from "@aes/shared";
import {
  buildStructureSubgroup,
  clearTextureCache,
  getTextureCacheSize,
  lookup,
  makeMaterial,
  MAX_TEX_CACHE,
  meshGeometry,
} from "./scene-builder";

function samplePlasterMaterial(): Material {
  return {
    id: "m1",
    code: "plaster_test",
    name: "Plaster Test",
    category: "paint",
    color_hex: "#e5e0d8",
    roughness: 0.85,
    metalness: 0,
    opacity: 1,
    texture: "plaster",
    texture_scale: 1,
    cost_tier: "standard",
    description: null,
    is_active: true,
  };
}

describe("scene-builder GPU hygiene and triplanar UVs", () => {
  beforeEach(() => {
    clearTextureCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearTextureCache();
  });

  it("bounds texCache as an LRU and disposes evicted THREE.DataTextures", () => {
    const disposeSpy = vi.spyOn(THREE.DataTexture.prototype, "dispose");
    const baseMat = samplePlasterMaterial();
    const created: THREE.MeshStandardMaterial[] = [];

    for (let i = 0; i < MAX_TEX_CACHE; i++) {
      const hex = `#${i.toString(16).padStart(6, "0")}`;
      created.push(makeMaterial(baseMat, hex));
    }
    expect(getTextureCacheSize()).toBe(MAX_TEX_CACHE);
    expect(disposeSpy).not.toHaveBeenCalled();

    // Touch the oldest entry (#000000) so #000001 becomes the LRU victim
    const firstTex = created[0].map;
    const touchedMat = makeMaterial(baseMat, "#000000");
    expect(touchedMat.map).toBe(firstTex);
    created.push(touchedMat);

    // Adding one more entry evicts #000001 (not #000000) and disposes its DataTexture
    const secondTex = created[1].map;
    const overflowMat = makeMaterial(baseMat, "#ffffff");
    created.push(overflowMat);

    expect(getTextureCacheSize()).toBe(MAX_TEX_CACHE);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy.mock.instances[0]).toBe(secondTex);

    // Re-requesting #000000 is still cached without generating a new texture
    const stillCached = makeMaterial(baseMat, "#000000");
    expect(stillCached.map).toBe(firstTex);
    created.push(stillCached);

    created.forEach((m) => m.dispose());
  });

  it("computes triplanar UVs for X-facing, Y-facing, and Z-facing mesh triangles", () => {
    // 1. X-facing quad at x = 4 spanning z in [0, 6], y in [0, 3]
    const xFace = meshGeometry(
      [
        4, 0, 0,
        4, 0, 6,
        4, 3, 6,
        4, 0, 0,
        4, 3, 6,
        4, 3, 0,
      ],
      2,
    );
    const xUv = xFace.attributes.uv as THREE.BufferAttribute;
    expect(xUv.getX(0)).toBeCloseTo(0);
    expect(xUv.getY(0)).toBeCloseTo(0);
    expect(xUv.getX(2)).toBeCloseTo(3); // z / repeat = 6 / 2
    expect(xUv.getY(2)).toBeCloseTo(1.5); // y / repeat = 3 / 2
    xFace.dispose();

    // 2. Y-facing horizontal quad at y = 5 spanning x in [0, 4], z in [0, 8]
    const yFace = meshGeometry(
      [
        0, 5, 0,
        4, 5, 0,
        4, 5, 8,
        0, 5, 0,
        4, 5, 8,
        0, 5, 8,
      ],
      2,
    );
    const yUv = yFace.attributes.uv as THREE.BufferAttribute;
    expect(yUv.getX(2)).toBeCloseTo(2); // x / repeat = 4 / 2
    expect(yUv.getY(2)).toBeCloseTo(4); // z / repeat = 8 / 2
    yFace.dispose();

    // 3. Z-facing vertical quad at z = 3 spanning x in [0, 6], y in [0, 4]
    const zFace = meshGeometry(
      [
        0, 0, 3,
        6, 0, 3,
        6, 4, 3,
        0, 0, 3,
        6, 4, 3,
        0, 4, 3,
      ],
      2,
    );
    const zUv = zFace.attributes.uv as THREE.BufferAttribute;
    expect(zUv.getX(2)).toBeCloseTo(3); // x / repeat = 6 / 2
    expect(zUv.getY(2)).toBeCloseTo(2); // y / repeat = 4 / 2
    zFace.dispose();
  });

  it("rebuilds structural roof group when roof_override.profile switches between flat and gable", () => {
    const geom: StructureGeometry = {
      units: "m",
      width: 8,
      depth: 10,
      plinth_height: 0.45,
      floors: [{ index: 0, height: 3.1, label: "Ground Floor" }],
      roof: { type: "flat", pitch_deg: 0, overhang: 0.3, parapet_height: 0.9 },
      openings: [],
      balconies: [],
      pillars: [],
      staircase: null,
      provenance: { width: "user_confirmed", depth: "user_confirmed", floor_height: "user_confirmed" },
    };
    const flatDesign = { ...neutralDesign(), roof_override: { profile: "flat" as const, pitch_deg: 0, overhang_m: 0.3 } };
    const gableDesign = { ...neutralDesign(), roof_override: { profile: "gable" as const, pitch_deg: 24, overhang_m: 0.5 } };

    const flatSub = buildStructureSubgroup(geom, flatDesign, lookup([]));
    const gableSub = buildStructureSubgroup(geom, gableDesign, lookup([]));
    try {
      const flatRoles = new Set(flatSub.model.parts.filter((p) => p.category === "structural").map((p) => p.role));
      const gableRoles = new Set(gableSub.model.parts.filter((p) => p.category === "structural").map((p) => p.role));
      expect(flatRoles.has("parapet")).toBe(true);
      expect(gableRoles.has("parapet")).toBe(false);
    } finally {
      flatSub.dispose();
      gableSub.dispose();
    }
  });
});
