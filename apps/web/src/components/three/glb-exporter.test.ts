import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { neutralDesign, structureToHomeScene, type StructureGeometry } from "@aes/shared";
import { buildHomeThreeScene, lookup } from "./scene-builder";
import { buildGlbFilename, exportElevationToGlb, exportThreeSceneToGlb, parseGlbWithLoader, validateGlbBuffer } from "./glb-exporter";

beforeAll(() => {
  if (typeof globalThis.FileReader === "undefined") {
    globalThis.FileReader = class NodeBlobFileReader {
      result: ArrayBuffer | string | null = null;
      error: Error | null = null;
      onloadend: (() => void) | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsArrayBuffer(blob: Blob) {
        blob
          .arrayBuffer()
          .then((buf) => {
            this.result = buf;
            this.onload?.();
            this.onloadend?.();
          })
          .catch((err) => {
            this.error = err instanceof Error ? err : new Error(String(err));
            this.onerror?.();
            this.onloadend?.();
          });
      }
      readAsDataURL(blob: Blob) {
        blob
          .arrayBuffer()
          .then((buf) => {
            this.result = `data:${blob.type || "application/octet-stream"};base64,${Buffer.from(buf).toString("base64")}`;
            this.onload?.();
            this.onloadend?.();
          })
          .catch((err) => {
            this.error = err instanceof Error ? err : new Error(String(err));
            this.onerror?.();
            this.onloadend?.();
          });
      }
    } as unknown as typeof FileReader;
  }
});

function sampleGeometry(): StructureGeometry {
  return {
    units: "m",
    width: 9.0,
    depth: 12.0,
    plinth_height: 0.45,
    floors: [
      { index: 0, height: 3.1, label: "Ground Floor" },
      { index: 1, height: 3.0, label: "First Floor" },
    ],
    roof: { type: "flat", pitch_deg: 0, overhang: 0.3, parapet_height: 1.0 },
    openings: [
      { id: "d1", facade: "front", floor: 0, type: "door", x: 3.8, width: 1.2, sill: 0, height: 2.1, provenance: "user_confirmed" },
      { id: "w1", facade: "front", floor: 1, type: "window", x: 1.2, width: 1.8, sill: 0.9, height: 1.4, provenance: "user_confirmed" },
    ],
    balconies: [{ id: "b1", facade: "front", floor: 1, x: 3.0, width: 3.0, depth: 1.2, provenance: "user_confirmed" }],
    pillars: [{ id: "col_front", facade: "front", floor: 0, x: 1.0, width: 0.35, depth: 0.35, offset: 0.2, style: "square", provenance: "user_confirmed" }],
    staircase: null,
    provenance: { width: "user_confirmed", depth: "user_confirmed", floor_height: "user_confirmed" },
  };
}

describe("Three.js Scene Factory & GLB Export (R2.2)", () => {
  it("builds separate Structure and ElevationDesign groups, exports binary GLB, and preserves scale on re-import", async () => {
    const geom = sampleGeometry();
    const design = neutralDesign();
    design.elements.push({
      id: "fin_decor_1",
      type: "vertical_fins",
      facade: "front",
      x: 1.2,
      width: 0.9,
      y: 3.55,
      height: 2.8,
      depth: 0.25,
      material: "wood_teak",
      count: 4,
    });
    const homeScene = structureToHomeScene(geom, { projectId: "p-suresh", projectName: "suresh - 2 BHK Smart Home", versionId: "v10", versionNumber: 10 });
    const built = buildHomeThreeScene(homeScene, geom, design, lookup([]));

    try {
      expect(built.structureGroup.name).toBe("Structure");
      expect(built.decorationGroup.name).toBe("ElevationDesign");
      expect(built.structureGroup.getObjectByName("Foundation")).toBeTruthy();
      expect(built.structureGroup.getObjectByName("Floor_0")).toBeTruthy();
      expect(built.structureGroup.getObjectByName("Floor_1")).toBeTruthy();
      expect(built.structureGroup.getObjectByName("Roof")).toBeTruthy();
      expect(built.decorationGroup.children.length).toBeGreaterThan(0);

      const exported = await exportThreeSceneToGlb(built.group, { homeScene });
      expect(exported.filename).toBe("suresh-2-bhk-smart-home-v10-structure.glb");
      expect(exported.summary.valid).toBe(true);
      expect(exported.summary.schemaVersion).toBe(homeScene.schema_version);
      expect(exported.summary.byteLength).toBeGreaterThan(1000);
      expect(exported.summary.meshCount).toBeGreaterThan(0);
      expect(exported.summary.materialCount).toBeGreaterThan(0);
      expect(exported.summary.names).toContain("Structure");
      expect(exported.summary.names).toContain("ElevationDesign");
      expect(exported.summary.groups).toEqual({ hasStructure: true, hasElevationDesign: true });

      // Roundtrip re-import via GLTFLoader verifying metric dimensions & node hierarchy
      const reimported = await parseGlbWithLoader(exported.buffer);
      expect(reimported.nodeNames).toContain("Structure");
      expect(reimported.nodeNames).toContain("ElevationDesign");
      expect(reimported.meshNames.length).toBeGreaterThan(0);
      expect(reimported.size.x).toBeGreaterThanOrEqual(8.8);
      expect(reimported.size.x).toBeLessThanOrEqual(10.0);
      expect(reimported.size.z).toBeGreaterThanOrEqual(11.8);
      expect(reimported.size.z).toBeLessThanOrEqual(14.0);
      expect(reimported.size.y).toBeGreaterThanOrEqual(7.0);
    } finally {
      built.dispose();
    }
  });

  it("rejects corrupt or empty GLB binaries and formats safe download filenames", async () => {
    expect(() => validateGlbBuffer(new ArrayBuffer(8))).toThrow();
    expect(() => validateGlbBuffer(new Uint8Array(64).buffer)).toThrow(/magic/);
    await expect(exportThreeSceneToGlb(new THREE.Group())).rejects.toThrow(/no 3D meshes/i);
    expect(buildGlbFilename("Custom  Villa #4!", 3)).toBe("custom-villa-4-v3-structure.glb");
  });

  it("exports sloped gable roof + staircase multi-floor parametric building with accurate metric scale on GLTFLoader re-import", async () => {
    const sloped = {
      ...sampleGeometry(),
      width: 6.096,
      depth: 9.144,
      balconies: [],
      pillars: [],
      roof: { type: "gable" as const, pitch_deg: 28, overhang: 0.4, parapet_height: 0 },
      staircase: { position: "rear_left" as const, shape: "l_shaped" as const, width: 1.4, depth: 2.8, external: false, provenance: "user_confirmed" as const },
    };
    const hs = structureToHomeScene(sloped, { projectName: "Suresh Sloped Test", versionNumber: 2 });
    const built = buildHomeThreeScene(hs, sloped, neutralDesign(), lookup([]));
    try {
      const exported = await exportThreeSceneToGlb(built.group, { homeScene: hs });
      const reimported = await parseGlbWithLoader(exported.buffer);
      expect(reimported.size.x).toBeGreaterThanOrEqual(6.096);
      expect(reimported.size.x).toBeLessThanOrEqual(7.1); // roof overhang
      expect(reimported.size.z).toBeGreaterThanOrEqual(9.144);
      expect(reimported.size.z).toBeLessThanOrEqual(10.1);
      expect(reimported.size.y).toBeGreaterThanOrEqual(6.65); // includes gable ridge peak
    } finally {
      built.dispose();
    }
  });

  it("exports Combined (Structure + ElevationDesign), Structure-only, and respects includeHidden on GLTFLoader round-trip", async () => {
    const geom = sampleGeometry();
    const design = neutralDesign();
    design.elements.push(
      {
        id: "vis_louvers_1",
        type: "horizontal_louvers",
        facade: "front",
        x: 1.0,
        width: 1.5,
        y: 3.6,
        height: 1.2,
        depth: 0.2,
        material: "wood_teak",
        count: 4,
        visible: true,
      },
      {
        id: "hidden_jaali_1",
        type: "jaali_screen",
        facade: "right",
        x: 1.5,
        width: 1.2,
        y: 3.6,
        height: 1.8,
        depth: 0.14,
        material: "tile_terracotta_jaali",
        visible: false,
      },
    );
    design.roof_override = {
      profile: "gable",
      pitch_deg: 24,
      overhang_m: 0.6,
      roof_material: "roof_clay_mangalore",
    };

    const hs = structureToHomeScene(
      geom,
      { projectId: "p-r26", projectName: "Villa Demo", versionId: "sv1", versionNumber: 3 },
      design,
    );

    const combinedVisible = await exportElevationToGlb({
      homeScene: hs,
      geometry: geom,
      design,
      materials: [],
      mode: "combined",
      includeHidden: false,
      projectName: "Villa Demo",
      elevationName: "Modern Facade",
      versionNumber: 3,
    });
    expect(combinedVisible.filename).toBe("villa-demo-modern-facade-v3-combined.glb");
    expect(combinedVisible.summary.schemaVersion).toBe(hs.schema_version);
    expect(combinedVisible.summary.groups).toEqual({ hasStructure: true, hasElevationDesign: true });
    expect(combinedVisible.summary.materialCount).toBeGreaterThan(0);

    const combinedWithHidden = await exportElevationToGlb({
      homeScene: hs,
      geometry: geom,
      design,
      materials: [],
      mode: "combined",
      includeHidden: true,
      projectName: "Villa Demo",
      elevationName: "Modern Facade",
      versionNumber: 3,
    });
    expect(combinedWithHidden.summary.meshCount).toBeGreaterThan(combinedVisible.summary.meshCount);
    expect(combinedWithHidden.summary.names.some((n) => n.includes("hidden_jaali_1"))).toBe(true);
    expect(combinedVisible.summary.names.some((n) => n.includes("hidden_jaali_1"))).toBe(false);

    const structureOnly = await exportElevationToGlb({
      homeScene: hs,
      geometry: geom,
      design,
      materials: [],
      mode: "structure",
      projectName: "Villa Demo",
      elevationName: "Modern Facade",
      versionNumber: 3,
    });
    expect(structureOnly.filename).toBe("villa-demo-modern-facade-v3-structure.glb");
    expect(structureOnly.summary.schemaVersion).toBe(hs.schema_version);
    expect(structureOnly.summary.groups).toEqual({ hasStructure: true, hasElevationDesign: false });

    const reimportedCombined = await parseGlbWithLoader(combinedVisible.buffer);
    expect(reimportedCombined.nodeNames).toContain("Structure");
    expect(reimportedCombined.nodeNames).toContain("ElevationDesign");
    expect(reimportedCombined.size.x).toBeGreaterThanOrEqual(9.0);
    expect(reimportedCombined.size.z).toBeGreaterThanOrEqual(12.0);
    expect(reimportedCombined.size.y).toBeGreaterThanOrEqual(6.5);

    const reimportedStruct = await parseGlbWithLoader(structureOnly.buffer);
    expect(reimportedStruct.nodeNames).toContain("Structure");
    expect(reimportedStruct.nodeNames).not.toContain("ElevationDesign");
    expect(reimportedStruct.size.x).toBeGreaterThanOrEqual(8.8);
  });

  it("extracts schemaVersion from scene or asset extras as well as HomeScene node extras", () => {
    const buildGlbFromDoc = (doc: Record<string, unknown>): ArrayBuffer => {
      const jsonBytes = new TextEncoder().encode(JSON.stringify(doc));
      const pad = (4 - (jsonBytes.length % 4)) % 4;
      const jsonPadded = new Uint8Array(jsonBytes.length + pad);
      jsonPadded.set(jsonBytes);
      jsonPadded.fill(0x20, jsonBytes.length);
      const binPayload = new Uint8Array(4);
      const total = 12 + 8 + jsonPadded.length + 8 + binPayload.length;
      const buf = new ArrayBuffer(total);
      const view = new DataView(buf);
      view.setUint32(0, 0x46546c67, true);
      view.setUint32(4, 2, true);
      view.setUint32(8, total, true);
      view.setUint32(12, jsonPadded.length, true);
      view.setUint32(16, 0x4e4f534a, true);
      new Uint8Array(buf, 20, jsonPadded.length).set(jsonPadded);
      const binOffset = 20 + jsonPadded.length;
      view.setUint32(binOffset, binPayload.length, true);
      view.setUint32(binOffset + 4, 0x004e4942, true);
      return buf;
    };

    const sceneExtrasGlb = buildGlbFromDoc({
      asset: { version: "2.0" },
      scenes: [{ name: "Main", extras: { schemaVersion: "2.1" } }],
      nodes: [{ name: "Structure" }],
      meshes: [{}],
    });
    expect(validateGlbBuffer(sceneExtrasGlb).schemaVersion).toBe("2.1");

    const assetExtrasGlb = buildGlbFromDoc({
      asset: { version: "2.0", extras: { schemaVersion: "1.5" } },
      nodes: [{ name: "Structure" }],
      meshes: [{}],
    });
    expect(validateGlbBuffer(assetExtrasGlb).schemaVersion).toBe("1.5");
  });
});
