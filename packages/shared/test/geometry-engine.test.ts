import { describe, expect, it } from "vitest";
import { buildParametricModel, hasSelfIntersectingPolygon, validateParametricGeometry } from "../src/geometry-engine";
import { neutralDesign } from "../src/model";
import { house } from "./fixtures";

describe("Parametric Building Geometry Engine (R2.3)", () => {
  it("computes accurate metric quantities and distinguishes verified vs inferred vs unknown measurements", () => {
    const g = house({
      width: 6.096,
      depth: 9.144,
      plinth_height: 0.45,
      floors: [
        { index: 0, height: 3.1, label: "Ground Floor", plan_verified: true },
        { index: 1, height: 3.0, label: "First Floor", plan_verified: false },
      ],
      openings: [
        { id: "d1", facade: "front", floor: 0, type: "door", x: 1.0, width: 1.0, sill: 0, height: 2.1, provenance: "user_confirmed", height_known: true },
        { id: "w1", facade: "front", floor: 0, type: "window", x: 3.2, width: 1.5, sill: 0.9, height: 1.2, provenance: "inferred", height_known: false, verification_status: "unknown" },
      ],
      balconies: [],
      provenance: { width: "user_confirmed", depth: "user_confirmed", floor_0_height: "user_confirmed", floor_1_height: "inferred" },
    });

    const res = validateParametricGeometry(g);
    expect(res.valid).toBe(true);
    expect(res.metrics.footprintAreaM2).toBeCloseTo(6.096 * 9.144, 2);
    expect(res.metrics.constructedFloors).toEqual([0]);
    expect(res.metrics.unverifiedFloors).toEqual([1]);
    expect(res.metrics.constructedHeightM).toBeCloseTo(3.55, 3);
    expect(res.metrics.verifiedCount).toBeGreaterThanOrEqual(4); // width, depth, fl0, d1
    expect(res.metrics.unknownCount).toBe(2); // fl1 unverified + w1 height unknown
    expect(res.metrics.openingAreaM2).toBeCloseTo(2.1 + 1.8, 2);
    expect(res.metrics.windowToWallRatio).toBeGreaterThan(0);
  });

  it("validates multiple floors, openings, slabs, beams, staircases, and suppresses stairs on unverified upper floors", () => {
    const g = house({
      floors: [
        { index: 0, height: 3.1, label: "Ground Floor", plan_verified: true },
        { index: 1, height: 3.0, label: "First Floor", plan_verified: false },
      ],
      openings: [
        { id: "d0", facade: "front", floor: 0, type: "door", x: 1.0, width: 1.0, sill: 0, height: 2.1, provenance: "user_confirmed" },
      ],
      balconies: [],
      staircase: { position: "rear_left", shape: "l_shaped", width: 1.5, depth: 3.0, external: false, provenance: "inferred" },
    });
    const { scene } = buildParametricModel(g, neutralDesign());
    const stairs = scene.parts.filter((p) => p.role === "stair_step");
    expect(stairs.length).toBeGreaterThan(0);
    // All stairs belong strictly to constructed floor 0, never floating on unverified Floor 1
    expect(stairs.every((s) => s.floorIndex === 0 && s.center[1] < 3.55)).toBe(true);

    // Multi-floor building with verified floors emits slabs, beams, and stairs for all floors
    const threeStory = house({
      floors: [
        { index: 0, height: 3.2, label: "Ground", plan_verified: true },
        { index: 1, height: 3.0, label: "First", plan_verified: true },
        { index: 2, height: 3.0, label: "Second", plan_verified: true },
      ],
      balconies: [{ id: "b1", facade: "front", floor: 2, x: 2.5, width: 3.0, depth: 1.2, provenance: "user_confirmed" }],
      staircase: { position: "rear_right", shape: "u_shaped", width: 2.0, depth: 3.2, external: false, provenance: "user_confirmed" },
    });
    const multi = buildParametricModel(threeStory, neutralDesign());
    expect(multi.validation.metrics.constructedFloors).toEqual([0, 1, 2]);
    expect(multi.scene.parts.some((p) => p.role === "slab" && p.floorIndex === 0)).toBe(true);
    expect(multi.scene.parts.some((p) => p.role === "slab" && p.floorIndex === 1)).toBe(true);
    expect(multi.scene.parts.some((p) => p.role === "slab" && p.floorIndex === 2)).toBe(true);
    expect(multi.scene.parts.some((p) => p.role === "beam" && p.floorIndex === 2)).toBe(true);
    expect(multi.scene.parts.some((p) => p.role === "stair_step" && p.floorIndex === 2)).toBe(true);
  });

  it("emits ceiling soffit slabs beneath rectangular gable, hip, and shed roofs", () => {
    for (const type of ["gable", "hip", "shed"] as const) {
      const g = house({ roof: { type, pitch_deg: 24, overhang: 0.4, parapet_height: 0 } });
      const { scene } = buildParametricModel(g, neutralDesign());
      expect(scene.parts.some((p) => p.role === "roof_slab")).toBe(true);
      expect(scene.parts.some((p) => p.role === "roof")).toBe(true);
    }
  });

  it("detects self-intersecting footprints, overlapping openings, and out-of-bounds doors/windows", () => {
    expect(hasSelfIntersectingPolygon([[0, 0], [5, 5], [5, 0], [0, 5]])).toBe(true);
    expect(hasSelfIntersectingPolygon([[0, 0], [5, 0], [5, 5], [0, 5]])).toBe(false);

    const invalid = house({
      footprint_polygon: [[0, 0], [6, 6], [6, 0], [0, 6]],
      openings: [
        { id: "w1", facade: "front", floor: 0, type: "window", x: 2.0, width: 1.5, sill: 0.9, height: 1.2, provenance: "user_confirmed" },
        { id: "w2", facade: "front", floor: 0, type: "window", x: 2.8, width: 1.5, sill: 0.9, height: 1.2, provenance: "user_confirmed" },
        { id: "d_bad", facade: "front", floor: 0, type: "door", x: 8.5, width: 1.2, sill: 0, height: 2.1, provenance: "user_confirmed" },
      ],
      roof: { type: "gable", pitch_deg: 0, overhang: 0.3, parapet_height: 0 },
    });
    const res = validateParametricGeometry(invalid);
    expect(res.valid).toBe(false);
    const codes = new Set(res.issues.map((i) => i.code));
    expect(codes.has("self_intersecting_footprint")).toBe(true);
    expect(codes.has("overlapping_openings")).toBe(true);
    expect(codes.has("opening_out_of_bounds")).toBe(true);
    expect(codes.has("sloped_roof_zero_pitch")).toBe(true);
  });
});
