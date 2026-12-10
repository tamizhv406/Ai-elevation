import { describe, expect, it } from "vitest";
import { buildScene, generateTexture, neutralDesign, type StructureGeometry } from "../src";

function baseHouse(): StructureGeometry {
  return {
    units: "m",
    width: 8.0,
    depth: 10.0,
    plinth_height: 0.45,
    floors: [
      { index: 0, height: 3.1, label: "Ground Floor" },
      { index: 1, height: 3.0, label: "First Floor" },
    ],
    roof: { type: "flat", pitch_deg: 0, overhang: 0.3, parapet_height: 0.9 },
    openings: [
      { id: "d_main", facade: "front", floor: 0, type: "door", x: 3.3, width: 1.1, sill: 0, height: 2.1, swing_direction: "inward_right", provenance: "user_confirmed" },
      { id: "w_big", facade: "front", floor: 1, type: "window", x: 1.4, width: 1.8, sill: 0.8, height: 1.6, provenance: "user_confirmed" },
    ],
    balconies: [],
    pillars: [],
    staircase: null,
    provenance: { width: "user_confirmed", depth: "user_confirmed", floor_height: "user_confirmed" },
  };
}

describe("3D Architectural Realism & Enriched Front Design Assemblies", () => {
  it("generates recessed multi-part window/door assemblies (sill, lintel, mullions, backing, handle, threshold)", () => {
    const g = baseHouse();
    const scene = buildScene(g, neutralDesign());
    const roles = new Set(scene.parts.map((p) => p.role));

    expect(roles.has("window_sill")).toBe(true);
    expect(roles.has("lintel")).toBe(true);
    expect(roles.has("window_backing")).toBe(true);
    expect(roles.has("glass")).toBe(true);
    expect(roles.has("door_handle")).toBe(true);
    expect(roles.has("threshold")).toBe(true);

    // Tall wide window (1.8 x 1.6 m) generates both vertical center stile & upper transom mullion
    const wFrames = scene.parts.filter((p) => p.elementId === "w_big" && p.role === "frame");
    expect(wFrames.length).toBeGreaterThanOrEqual(6);
  });

  it("generates matching recessed opening details on polygonal walls", () => {
    const g = baseHouse();
    g.footprint_polygon = [
      [0, 0],
      [8, 0],
      [8, 10],
      [0, 10],
    ];
    const scene = buildScene(g, neutralDesign());
    expect(scene.parts.some((p) => p.elementId === "w_big" && p.role === "window_backing")).toBe(true);
    expect(scene.parts.some((p) => p.elementId === "w_big" && p.role === "window_sill")).toBe(true);
    expect(scene.parts.some((p) => p.elementId === "d_main" && p.role === "door_handle")).toBe(true);
  });

  it("generates multi-layered portico canopies with soffit downlight specs and richer fin/frame rails", () => {
    const g = baseHouse();
    const design = neutralDesign();
    design.elements.push(
      {
        id: "portico_1",
        type: "canopy",
        facade: "front",
        variant: "portico",
        x: 2.9,
        width: 2.2,
        y: 2.65,
        height: 0.22,
        depth: 1.1,
        material: "paint_warm_white",
      },
      {
        id: "fins_1",
        type: "vertical_fins",
        facade: "front",
        x: 0.4,
        width: 1.0,
        y: 3.55,
        height: 2.8,
        depth: 0.22,
        count: 5,
        material: "wood_teak",
      },
    );
    const scene = buildScene(g, design);
    expect(scene.lights.length).toBeGreaterThanOrEqual(2);
    const porticoParts = scene.parts.filter((p) => p.elementId === "portico_1");
    expect(porticoParts.length).toBeGreaterThanOrEqual(7);
    const finParts = scene.parts.filter((p) => p.elementId === "fins_1");
    expect(finParts.length).toBe(7); // 5 fins + 2 mounting subframe rails
  });

  it("synthesizes sharper procedural PBR texture maps cleanly", () => {
    for (const pat of ["plaster", "concrete", "stone", "wood", "wood_slat", "standing_seam"]) {
      const tex = generateTexture(pat, "#b89674", 64);
      expect(tex).not.toBeNull();
      expect(tex!.data.length).toBe(64 * 64 * 4);
    }
  });
});
