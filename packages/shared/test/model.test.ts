import { describe, expect, it } from "vitest";
import {
  buildScene, checkDesign, facadeFrame, facadeLength, floorBase, neutralDesign, subtractRects, wallHeight, type BoxPart,
} from "../src/model";
import type { ElevationDesign } from "../src/types";
import { house } from "./fixtures";

const area = (rs: { w: number; h: number }[]) => rs.reduce((a, r) => a + r.w * r.h, 0);
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;

describe("subtractRects", () => {
  it("returns the wall untouched without holes", () => {
    expect(subtractRects({ x: 0, y: 0, w: 4, h: 3 }, [])).toEqual([{ x: 0, y: 0, w: 4, h: 3 }]);
  });
  it("conserves area and never covers a hole", () => {
    const wall = { x: 0, y: 0, w: 10, h: 3 };
    const holes = [{ x: 1, y: 0, w: 1.2, h: 2.1 }, { x: 4, y: 0.9, w: 1.8, h: 1.4 }, { x: 4.5, y: 1.5, w: 2, h: 0.5 }];
    const out = subtractRects(wall, holes);
    // union of holes: 2.52 + 2.52 + (part of third outside second: x 5.8..6.5 × 0.5 = 0.35)
    expect(area(out)).toBeCloseTo(30 - 2.52 - 2.52 - 0.35, 6);
    for (const r of out) for (const h of holes) expect(overlaps(r, h)).toBe(false);
  });
  it("clips holes that extend past the wall", () => {
    const out = subtractRects({ x: 0, y: 0, w: 2, h: 2 }, [{ x: -1, y: -1, w: 2, h: 2 }]);
    expect(area(out)).toBeCloseTo(3, 6);
  });
});

describe("geometry helpers", () => {
  const g = house();
  it("computes facade lengths, floor bases and wall height", () => {
    expect(facadeLength(g, "front")).toBe(9);
    expect(facadeLength(g, "left")).toBe(12);
    expect(floorBase(g, 0)).toBeCloseTo(0.45);
    expect(floorBase(g, 1)).toBeCloseTo(3.55);
    expect(wallHeight(g)).toBeCloseTo(6.55);
  });
  it("places the front facade at +z, reading left to right along +x", () => {
    const f = facadeFrame(g, "front");
    expect(f.origin[2]).toBeCloseTo(6);
    expect(f.u[0]).toBe(1);
  });
});

describe("buildScene", () => {
  const g = house();
  const scene = buildScene(g, neutralDesign());
  const boxes = scene.parts.filter((p): p is BoxPart => p.kind === "box");

  it("produces walls, glazing for every opening, a balcony and a parapet", () => {
    expect(boxes.some((b) => b.role === "wall")).toBe(true);
    expect(boxes.filter((b) => b.zone === "glass").length).toBeGreaterThanOrEqual(g.openings.filter((o) => o.type !== "door").length);
    expect(boxes.some((b) => b.zone === "railing")).toBe(true);
    expect(boxes.some((b) => b.zone === "parapet")).toBe(true);
  });

  it("leaves real holes in front walls where confirmed openings are", () => {
    const frontWalls = boxes.filter((b) => b.role === "wall" && b.facade === "front");
    expect(frontWalls.length).toBeGreaterThan(0);
    for (const o of g.openings.filter((x) => x.facade === "front")) {
      const ox = -g.width / 2 + o.x, oy = floorBase(g, o.floor) + o.sill;
      const hole = { x: ox + 0.01, y: oy + 0.01, w: o.width - 0.02, h: o.height - 0.02 };
      for (const w of frontWalls) {
        const r = { x: w.center[0] - w.size[0] / 2, y: w.center[1] - w.size[1] / 2, w: w.size[0], h: w.size[1] };
        expect(overlaps(r, hole)).toBe(false);
      }
    }
  });

  it("reports bounds that contain the building", () => {
    expect(scene.dimensions.width).toBe(9);
    expect(scene.bounds.max[1]).toBeGreaterThanOrEqual(wallHeight(g));
    expect(scene.bounds.min[0]).toBeLessThanOrEqual(-4.5);
  });

  it("supports pitched roofs as meshes", () => {
    for (const type of ["gable", "hip", "shed"] as const) {
      const s = buildScene(house({ roof: { type, pitch_deg: 30, overhang: 0.5, parapet_height: 0 } }));
      expect(s.parts.some((p) => p.kind === "mesh" && p.zone === "roof")).toBe(true);
    }
  });

  it("reconstructs porches, square/round pillars, and staircases in 3D instead of a plain box", () => {
    const complex = house({
      porches: [{ id: "por1", facade: "front", x: 0.8, width: 3.2, depth: 1.8, roof_type: "sloped", pillar_count: 2, has_steps: true, provenance: "user_confirmed" }],
      pillars: [
        { id: "pil1", facade: "front", floor: 1, x: 3.6, width: 0.35, depth: 0.35, offset: 0.4, style: "round", provenance: "user_confirmed" },
        { id: "pil2", facade: "front", floor: 1, x: 6.1, width: 0.35, depth: 0.35, offset: 0.4, style: "square", provenance: "user_confirmed" },
      ],
      staircase: { position: "external_side", width: 1.2, depth: 3.5, external: true, has_headroom: true, provenance: "user_confirmed" },
    });
    const s = buildScene(complex, neutralDesign());
    const roles = new Set(s.parts.map((p) => p.role));
    expect(roles.has("porch_plinth")).toBe(true);
    expect(roles.has("porch_step")).toBe(true);
    expect(roles.has("porch_roof")).toBe(true);
    expect(roles.has("porch_slope")).toBe(true);
    expect(roles.has("pillar")).toBe(true);
    expect(roles.has("stair_step")).toBe(true);
    expect(roles.has("stair_landing")).toBe(true);
    expect(roles.has("stair_headroom")).toBe(true);
    expect(s.parts.some((p) => p.kind === "mesh" && p.role === "pillar")).toBe(true);
  });

  it("preserves L-shaped, courtyard, interior-wall, and upper-floor setback footprints in 3D", () => {
    const lshape = house({
      width: 12,
      depth: 10,
      footprint_polygon: [[0, 0], [12, 0], [12, 5], [6, 5], [6, 10], [0, 10]],
      courtyards: [[[2, 2], [4, 2], [4, 4], [2, 4]]],
      floors: [
        { index: 0, height: 3.1, label: "Ground floor" },
        { index: 1, height: 3.0, label: "First floor", footprint_polygon: [[0, 0], [6, 0], [6, 10], [0, 10]] },
      ],
      walls: [
        { id: "iw1", floor: 0, kind: "interior", x1: 3, z1: 0.2, x2: 3, z2: 9.8, thickness: 0.15, provenance: "user_confirmed" },
      ],
      openings: [
        { id: "d1", facade: "front", floor: 0, type: "door", x: 2.0, width: 1.1, sill: 0, height: 2.1, provenance: "user_confirmed" },
        { id: "id1", facade: "front", floor: 0, type: "door", wall_id: "iw1", x: 4.0, width: 0.9, sill: 0, height: 2.0, provenance: "user_confirmed" },
      ],
    });
    const s = buildScene(lshape, neutralDesign());
    const roles = new Set(s.parts.map((p) => p.role));
    expect(roles.has("plinth")).toBe(true);
    expect(roles.has("courtyard_wall")).toBe(true);
    expect(roles.has("interior_wall")).toBe(true);
    expect(roles.has("slab")).toBe(true);
    // Non-rectangular plinth + flat roof must be triangulated meshes instead of a single rectangular box
    expect(s.parts.some((p) => p.kind === "mesh" && p.role === "plinth")).toBe(true);
    expect(s.parts.some((p) => p.kind === "mesh" && p.role === "roof_slab")).toBe(true);
    // Exterior walls match the 6 edges of the L-shape on floor 0 (plus parapets) rather than just 4 box facades
    const f0Walls = s.parts.filter((p) => p.role === "wall" && p.kind === "box" && p.center[1] < 3.5);
    expect(f0Walls.length).toBeGreaterThanOrEqual(6);
    expect(s.dimensions.width).toBeCloseTo(12, 4);
    expect(s.dimensions.depth).toBeCloseTo(10, 4);
    expect(s.dimensions.wallHeight).toBeCloseTo(6.55, 4);
    expect(s.dimensions.totalHeight).toBeCloseTo(7.7, 4);
  });

  it("supports explodeFloors and showStructural options in buildScene", () => {
    const withBalcony = house({
      pillars: [{ id: "pil1", facade: "front", floor: 0, x: 2.0, width: 0.35, depth: 0.35, offset: 0.3, style: "square", provenance: "user_confirmed" }],
    });
    const normal = buildScene(withBalcony, neutralDesign());
    const exploded = buildScene(withBalcony, neutralDesign(), { explodeFloors: true, showStructural: true });
    const noStruct = buildScene(withBalcony, neutralDesign(), { showStructural: false });
    expect(exploded.bounds.max[1]).toBeGreaterThan(normal.bounds.max[1] + 1.0);
    expect(normal.parts.some((p) => p.role === "pillar")).toBe(true);
    expect(noStruct.parts.some((p) => p.role === "pillar" || p.role === "stair_step")).toBe(false);
  });

  it("reconstructs straight, L-shaped & U-shaped internal staircases, rectangular pillars, recessed balconies, and 2D-3D elementIds", () => {
    for (const shape of ["straight", "l_shaped", "u_shaped"] as const) {
      const g = house({
        walls: [
          { id: "ew_0_1", floor: 0, kind: "exterior", x1: 0, z1: 12, x2: 9, z2: 12, thickness: 0.23, provenance: "user_confirmed" },
          { id: "iw_0_1", floor: 0, kind: "interior", x1: 4.5, z1: 0.2, x2: 4.5, z2: 11.8, thickness: 0.15, provenance: "user_confirmed" },
        ],
        openings: [
          { id: "d_front", facade: "front", floor: 0, wall_id: "ew_0_1", type: "door", x: 1.0, width: 1.1, sill: 0, height: 2.1, provenance: "user_confirmed" },
          { id: "w_int", facade: "front", floor: 0, wall_id: "iw_0_1", type: "window", x: 2.0, width: 1.0, sill: 0.9, height: 1.2, provenance: "user_confirmed" },
        ],
        balconies: [
          { id: "bal_rec", facade: "front", floor: 1, x: 1.0, width: 3.0, depth: 1.2, kind: "recessed", has_supports: true, provenance: "user_confirmed" },
        ],
        pillars: [
          { id: "pil_rect", facade: "front", floor: 0, x: 0.4, width: 0.45, depth: 0.25, offset: 0.3, style: "rectangular", align_floors: true, provenance: "user_confirmed" },
        ],
        staircase: { position: "rear_left", shape, width: 2.0, depth: 3.6, external: false, has_headroom: true, provenance: "user_confirmed" },
      });
      const s = buildScene(g, neutralDesign());
      expect(s.parts.some((p) => p.role === "stair_step" && p.elementId === "staircase")).toBe(true);
      expect(s.parts.some((p) => p.role === "stair_landing" && p.elementId === "staircase")).toBe(true);
      if (shape !== "straight") {
        expect(s.parts.filter((p) => p.role === "stair_landing").length).toBeGreaterThanOrEqual(g.floors.length * 1);
      }
      expect(s.parts.some((p) => p.role === "wall" && p.elementId === "ew_0_1")).toBe(true);
      expect(s.parts.some((p) => p.role === "interior_wall" && p.elementId === "iw_0_1")).toBe(true);
      expect(s.parts.some((p) => p.role === "door" && p.elementId === "d_front")).toBe(true);
      expect(s.parts.some((p) => p.role === "glass" && p.elementId === "w_int")).toBe(true);
      expect(s.parts.some((p) => p.role === "balcony_slab" && p.elementId === "bal_rec")).toBe(true);
      expect(s.parts.filter((p) => p.role === "pillar" && p.elementId === "pil_rect").length).toBe(g.floors.length);
    }
  });

  it("does not fabricate solid walls for unverified upper floors lacking a floor plan", () => {
    const singlePlanTwoFloor = house({
      floors: [
        { index: 0, height: 3.1, label: "Ground floor", plan_verified: true },
        { index: 1, height: 3.0, label: "Floor 1", plan_verified: false },
      ],
      openings: [
        { id: "d0", facade: "front", floor: 0, type: "door", x: 1.0, width: 1.1, sill: 0, height: 2.1, provenance: "user_confirmed" },
      ],
      balconies: [],
    });
    const s = buildScene(singlePlanTwoFloor, neutralDesign());
    expect(s.dimensions.wallHeight).toBeCloseTo(3.55, 4);
    const upperWallBoxes = s.parts.filter((p) => p.role === "wall" && p.center[1] > 3.55);
    expect(upperWallBoxes.length).toBe(0);
  });
});

describe("checkDesign", () => {
  const g = house();
  const base = (): ElevationDesign => ({ ...neutralDesign(), elements: [] });
  it("accepts a design that avoids openings", () => {
    const d = base();
    d.elements.push({ id: "c1", type: "cladding_panel", facade: "front", x: 6.5, width: 2, y: 0.45, height: 6, depth: 0.08, material: "x", count: 1 });
    expect(checkDesign(g, d)).toEqual([]);
  });
  it("rejects opaque cladding over a confirmed window", () => {
    const d = base();
    d.elements.push({ id: "c1", type: "cladding_panel", facade: "front", x: 3.5, width: 3, y: 0.45, height: 6, depth: 0.08, material: "x", count: 1 });
    expect(checkDesign(g, d)[0]).toMatch(/cover a confirmed window/);
  });
  it("allows see-through elements such as fins in front of windows", () => {
    const d = base();
    d.elements.push({ id: "f1", type: "vertical_fins", facade: "front", x: 3.8, width: 2.2, y: 3.55, height: 3, depth: 0.2, material: "x", count: 5 });
    expect(checkDesign(g, d)).toEqual([]);
  });
  it("rejects elements beyond the facade", () => {
    const d = base();
    d.elements.push({ id: "b1", type: "band", facade: "left", x: 10, width: 4, y: 3.4, height: 0.2, depth: 0.05, material: "x", count: 1 });
    expect(checkDesign(g, d).join()).toMatch(/beyond the left facade/);
  });
  it("rejects opaque cladding over a confirmed porch or pillar", () => {
    const cg = house({
      porches: [{ id: "por1", facade: "front", x: 1.0, width: 2.5, depth: 1.6, roof_type: "flat", pillar_count: 2, has_steps: true, provenance: "user_confirmed" }],
      pillars: [{ id: "pil1", facade: "front", floor: 1, x: 7.5, width: 0.4, depth: 0.4, offset: 0.2, style: "square", provenance: "user_confirmed" }],
    });
    const d = base();
    d.elements.push({ id: "c1", type: "cladding_panel", facade: "front", x: 1.5, width: 1.0, y: 0.5, height: 2.5, depth: 0.08, material: "x", count: 1 });
    d.elements.push({ id: "c2", type: "pilaster", facade: "front", x: 7.4, width: 0.5, y: 3.6, height: 2.5, depth: 0.08, material: "x", count: 1 });
    const errs = checkDesign(cg, d);
    expect(errs.some((e) => /confirmed porch/.test(e))).toBe(true);
    expect(errs.some((e) => /confirmed pillar/.test(e))).toBe(true);
  });

  it("supports per-facade materials, custom element color & rotation, and Phase 4 element types", () => {
    const cg = house();
    const d: ElevationDesign = {
      ...neutralDesign(),
      facade_zones: { front: { walls_primary: "panel_fluted_charcoal" }, rear: { walls_primary: "paint_sage" } },
      elements: [
        { id: "pl1", type: "planter_box", facade: "front", x: 0.2, width: 1.0, y: 0.45, height: 0.45, depth: 0.35, material: "wood_teak", color: "#A67C52", rotation_deg: 15 },
        { id: "lt1", type: "exterior_light", facade: "front", x: 0.5, width: 0.16, y: 2.0, height: 0.34, depth: 0.1, material: "metal_black_ms" },
        { id: "pd1", type: "parapet_decor", facade: "front", x: 0.5, width: 4.0, y: 7.45, height: 0.5, depth: 0.14, count: 6, material: "metal_aluminium_brushed" },
      ],
    };
    const scene = buildScene(cg, d);
    expect(scene.parts.some((p) => p.role === "wall" && p.facade === "front" && p.material === "panel_fluted_charcoal")).toBe(true);
    expect(scene.parts.some((p) => p.role === "wall" && p.facade === "rear" && p.material === "paint_sage")).toBe(true);
    const planter = scene.parts.find((p) => p.kind === "box" && p.elementId === "pl1" && p.color === "#A67C52");
    expect(planter?.rotationY).toBeCloseTo((15 * Math.PI) / 180, 5);
    expect(scene.lights.length).toBeGreaterThanOrEqual(1);
    d.elements.push({ id: "fw_bad", type: "feature_wall", facade: "front", x: 3.5, width: 2.0, y: 0.45, height: 4.0, depth: 0.15, material: "stone_slate_stack" });
    expect(checkDesign(cg, d).some((m) => /cover a confirmed/.test(m))).toBe(true);
  });

  it("renders Phase 4.1 perforated 3D jaali, portal frames, stepped parapet, slotted cladding, and ribbed piers", () => {
    const cg = house();
    const d: ElevationDesign = {
      ...neutralDesign(),
      elements: [
        { id: "j1", type: "jaali_screen", facade: "front", x: 0.2, width: 1.5, y: 0.5, height: 2.5, depth: 0.34, material: "tile_terracotta_jaali" },
        { id: "fb1", type: "frame_box", facade: "front", x: 2.3, width: 1.6, y: 0.45, height: 2.4, depth: 0.72, material: "metal_bronze_anodised", variant: "portal" },
        { id: "cp1", type: "cladding_panel", facade: "right", x: 0.5, width: 2.0, y: 0.45, height: 3.0, depth: 0.32, material: "panel_fluted_charcoal", variant: "slotted" },
        { id: "pd_step", type: "parapet_decor", facade: "front", x: 0, width: 4.0, y: 7.45, height: 0.9, depth: 0.42, material: "metal_black_ms", variant: "stepped" },
        { id: "fw_rib", type: "feature_wall", facade: "left", x: 0.4, width: 1.6, y: 0.45, height: 3.0, depth: 0.42, material: "stone_travertine", variant: "ribbed" },
      ],
    };
    const scene = buildScene(cg, d);
    expect(scene.parts.filter((p) => p.elementId === "j1").length).toBeGreaterThan(8);
    expect(scene.parts.filter((p) => p.elementId === "fb1").length).toBeGreaterThanOrEqual(7);
    expect(scene.parts.filter((p) => p.elementId === "cp1").length).toBeGreaterThanOrEqual(5);
    expect(scene.parts.filter((p) => p.elementId === "pd_step").length).toBe(2);
    expect(scene.parts.filter((p) => p.elementId === "fw_rib").length).toBeGreaterThanOrEqual(5);
  });
});
