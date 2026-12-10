import { describe, expect, it } from "vitest";
import { migrateHomeScene, structureToHomeScene, validateHomeScene } from "../src/home-scene";
import { buildScene, neutralDesign, type BoxPart } from "../src/model";
import { house } from "./fixtures";

describe("HomeScene schema and migration (R2.2)", () => {
  it("converts multi-floor StructureGeometry into validated HomeScene v1.0 with honest provenance", () => {
    const g = house({
      provenance: { width: "user_confirmed", depth: "inferred", floor_height: "inferred" },
      pillars: [{ id: "col_1", facade: "front", floor: 0, x: 1.0, width: 0.35, depth: 0.35, offset: 0.4, style: "square", provenance: "user_confirmed" }],
    });
    const hs = structureToHomeScene(g, { projectId: "p1", projectName: "Test Home", versionId: "v1", versionNumber: 1, hasFloorPlan: true });
    expect(validateHomeScene(hs)).toEqual([]);
    expect(hs.schema_version).toBe("1.0");
    expect(hs.units).toBe("m");
    expect(hs.building.width.source).toBe("DESIGNER_CONFIRMED");
    expect(hs.building.depth.source).toBe("IMAGE_DERIVED");
    expect(hs.floors).toHaveLength(2);
    expect(hs.beams.length).toBeGreaterThanOrEqual(8);
    expect(hs.columns).toHaveLength(1);
    expect(hs.groups.structural_ids.length).toBeGreaterThan(0);
    expect(hs.groups.decoration_ids).toEqual([]);
  });

  it("flags invalid dimensions, missing widths, and migrates 0.x scenes cleanly", () => {
    const g = house({ width_known: false, depth_known: false });
    const missing = structureToHomeScene(g);
    expect(missing.building.width.value).toBeNull();
    expect(missing.building.width.verification_status).toBe("unknown");

    const bad = structureToHomeScene(house());
    bad.building.width.value = 1.2;
    expect(validateHomeScene(bad).length).toBeGreaterThan(0);

    const legacy = { ...structureToHomeScene(house()), schema_version: "0.7" } as unknown as Record<string, unknown>;
    delete legacy.beams;
    const migrated = migrateHomeScene(legacy);
    expect(migrated.schema_version).toBe("1.0");
    expect(migrated.beams).toEqual([]);
  });

  it("supports foundation, tie beams, irregular polygons, sloped roofs, and individual floor visibility", () => {
    const irregular = house({
      width: 10,
      depth: 10,
      footprint_polygon: [[0, 10], [10, 10], [10, 4], [5, 4], [5, 0], [0, 0]],
      roof: { type: "gable", pitch_deg: 25, overhang: 0.4, parapet_height: 0 },
    });
    const full = buildScene(irregular, neutralDesign());
    const roles = new Set(full.parts.map((p) => p.role));
    expect(roles.has("foundation")).toBe(true);
    expect(roles.has("beam")).toBe(true);
    expect(roles.has("wall")).toBe(true);
    expect(roles.has("door")).toBe(true);
    expect(roles.has("glass")).toBe(true);
    expect(roles.has("roof")).toBe(true);
    expect(full.parts.some((p) => p.kind === "mesh" && p.role === "foundation")).toBe(true);

    // Hide Floor 1 individually on rectangular two-story build
    const f0Only = buildScene(house(), neutralDesign(), { hiddenFloors: [1] });
    const f1Parts = f0Only.parts.filter((p): p is BoxPart => p.floorIndex === 1);
    expect(f1Parts).toHaveLength(0);
    expect(f0Only.parts.some((p) => p.floorIndex === 0 && p.role === "wall")).toBe(true);
  });
});
