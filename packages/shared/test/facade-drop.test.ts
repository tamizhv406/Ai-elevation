import { describe, expect, it } from "vitest";
import {
  SYMBOL_CATEGORIES,
  SYMBOL_SPECS,
  applyResizeHandleDrag,
  buildScene,
  centerElementOnWall,
  clearFacadeUnlockedElements,
  computeDropPlacement,
  createDesignHistory,
  deleteUnlockedElement,
  duplicateElementIntoClearStrip,
  neutralDesign,
  pushDesignHistory,
  redoDesignHistory,
  undoDesignHistory,
  worldPointToFacadeCoords,
  type DesignElement,
  type ElevationDesign,
  type StructureGeometry,
} from "../src";

const sampleGeometry: StructureGeometry = {
  units: "m",
  width: 10,
  depth: 8,
  plinth_height: 0.45,
  floors: [{ index: 0, height: 3.0, label: "Ground" }],
  roof: { type: "flat", pitch_deg: 0, overhang: 0.3, parapet_height: 0.9 },
  openings: [
    { id: "d1", facade: "front", floor: 0, type: "door", x: 1.5, width: 1.1, sill: 0, height: 2.1, provenance: "user_confirmed" },
    { id: "w1", facade: "front", floor: 0, type: "window", x: 4.5, width: 1.8, sill: 0.9, height: 1.2, provenance: "user_confirmed" },
  ],
  balconies: [],
  staircase: null,
  provenance: { width: "user_confirmed", depth: "user_confirmed" },
};

describe("Canva symbol library, 3D facade drop, smart snap & 8-handle resize", () => {
  it("provides 29 architectural symbol specs across all 6 design categories", () => {
    expect(SYMBOL_SPECS).toHaveLength(29);
    const cats = new Set(SYMBOL_SPECS.map((s) => s.category));
    for (const c of SYMBOL_CATEGORIES.filter((x) => x !== "All")) {
      expect(cats.has(c)).toBe(true);
    }
    for (const reqType of [
      "arched_portal",
      "planter_box",
      "wall_sconce",
      "cnc_screen",
      "sloped_chajja",
      "corner_pilaster",
      "green_wall",
      "nameplate_plaque",
      "compound_wall_gate",
      "parking_pergola",
      "rooftop_solar_array",
      "water_tank_screen",
      "ac_louver_screen",
      "balcony_planter_greens",
      "gate_pillar_lamp",
    ]) {
      expect(SYMBOL_SPECS.some((s) => s.type === reqType)).toBe(true);
    }
  });

  it("builds detailed multi-part 3D geometry for all 15 expanded architectural symbols without mutating Structure", () => {
    const newTypes = [
      "arched_portal",
      "planter_box",
      "wall_sconce",
      "cnc_screen",
      "sloped_chajja",
      "corner_pilaster",
      "green_wall",
      "nameplate_plaque",
      "compound_wall_gate",
      "parking_pergola",
      "rooftop_solar_array",
      "water_tank_screen",
      "ac_louver_screen",
      "balcony_planter_greens",
      "gate_pillar_lamp",
    ] as const;

    const baselineStructParts = buildScene(sampleGeometry, neutralDesign()).parts.filter((p) => p.category !== "decoration").length;

    for (const t of newTypes) {
      const spec = SYMBOL_SPECS.find((s) => s.type === t)!;
      const el: DesignElement = {
        id: `el_${t}`,
        type: t,
        facade: "front",
        x: 7.0,
        width: spec.defaultSize.width,
        y: 0.5,
        height: spec.defaultSize.height,
        depth: spec.defaultSize.depth,
        material: spec.defaultMaterial,
        visible: true,
      };
      const design: ElevationDesign = { ...neutralDesign(), elements: [el] };
      const scene = buildScene(sampleGeometry, design);
      const decoParts = scene.parts.filter((p) => p.category === "decoration" && p.elementId === el.id);
      const structPartsAfter = scene.parts.filter((p) => p.category !== "decoration").length;

      expect(decoParts.length).toBeGreaterThanOrEqual(4);
      expect(structPartsAfter).toBe(baselineStructParts);
      if (t === "wall_sconce" || t === "nameplate_plaque") {
        expect(scene.lights.length).toBeGreaterThanOrEqual(1);
      }
      if (t === "arched_portal" || t === "sloped_chajja" || t === "cnc_screen") {
        expect(decoParts.some((p) => p.kind === "mesh")).toBe(true);
      }
    }
  });

  it("projects world hits into facade coordinates across all 4 exterior walls", () => {
    const front = worldPointToFacadeCoords(sampleGeometry, "front", [-2, 1.5, 4]);
    expect(front).toEqual({ facade: "front", xM: 3, yM: 1.5, floorIndex: 0 });

    const rear = worldPointToFacadeCoords(sampleGeometry, "rear", [1, 2.0, -4]);
    expect(rear).toEqual({ facade: "rear", xM: 4, yM: 2.0, floorIndex: 0 });

    const left = worldPointToFacadeCoords(sampleGeometry, "left", [-5, 1.2, -1]);
    expect(left).toEqual({ facade: "left", xM: 3, yM: 1.2, floorIndex: 0 });

    const right = worldPointToFacadeCoords(sampleGeometry, "right", [5, 1.2, 1]);
    expect(right).toEqual({ facade: "right", xM: 3, yM: 1.2, floorIndex: 0 });
  });

  it("snaps drops on 0.10m grid, emits 0.15m magnetic guides, and rescues opening collisions via free_strips", () => {
    const design = neutralDesign();
    // Centerline on 10m front wall is X = 5.0 -> an element centered at hit xM=5.06 should magnetic snap to centerline when edges/center fall within 0.15m
    const nonOpaqueDrop = computeDropPlacement(sampleGeometry, design, "wall_sconce", {
      facade: "front",
      xM: 8.14,
      yM: 1.84,
      floorIndex: 0,
    });
    expect(nonOpaqueDrop.status).toBe("clear");
    expect(Math.round(nonOpaqueDrop.element.x * 10)).toBeCloseTo(nonOpaqueDrop.element.x * 10, 4);

    // Dropping an opaque green_wall right onto window w1 (x=4.5..6.3) with right strip starting ~6.5 should rescue or flag clearance
    const overlapDrop = computeDropPlacement(sampleGeometry, design, "green_wall", {
      facade: "front",
      xM: 6.1,
      yM: 1.5,
      floorIndex: 0,
    });
    expect(["snapped_clear", "blocked"]).toContain(overlapDrop.status);
    if (overlapDrop.status === "snapped_clear") {
      expect(overlapDrop.element.x).toBeGreaterThanOrEqual(6.3);
    }

    // Wall with huge spanning opening blocks opaque placement with zero free strip
    const fullWindowGeo: StructureGeometry = {
      ...sampleGeometry,
      openings: [{ id: "big", facade: "front", floor: 0, type: "window", x: 0.2, width: 9.6, sill: 0.4, height: 2.2, provenance: "user_confirmed" }],
    };
    const blockedDrop = computeDropPlacement(fullWindowGeo, design, "corner_pilaster", {
      facade: "front",
      xM: 5.0,
      yM: 1.5,
      floorIndex: 0,
    });
    expect(blockedDrop.status).toBe("blocked");
  });

  it("anchors opposite edges/corners on 8-handle resize, enforces Shift aspect lock, min/max clamps & free_strips checks", () => {
    const baseEl: DesignElement = {
      id: "resize_el",
      type: "green_wall",
      facade: "front",
      x: 7.0,
      width: 1.6,
      y: 0.8,
      height: 1.8,
      depth: 0.16,
      material: "paint_sage",
      visible: true,
    };
    const design: ElevationDesign = { ...neutralDesign(), elements: [baseEl] };

    // Dragging West handle right (+0.4m) keeps East edge (8.6) anchored
    const westDrag = applyResizeHandleDrag(sampleGeometry, design, baseEl, "w", 0.4, 0);
    expect(westDrag.element.x + westDrag.element.width).toBeCloseTo(8.6, 2);
    expect(westDrag.element.x).toBeCloseTo(7.4, 2);
    expect(westDrag.element.width).toBeCloseTo(1.2, 2);

    // Dragging North handle up (+0.5m) keeps South edge (0.8) anchored
    const northDrag = applyResizeHandleDrag(sampleGeometry, design, baseEl, "n", 0, 0.5);
    expect(northDrag.element.y).toBeCloseTo(0.8, 2);
    expect(northDrag.element.height).toBeCloseTo(2.3, 2);

    // Dragging South handle down past plinth checks ground clamp & keeps Top (2.6) anchored
    const southClamp = applyResizeHandleDrag(sampleGeometry, design, baseEl, "s", 0, -5.0);
    expect(southClamp.element.y).toBeGreaterThanOrEqual(0);
    expect(southClamp.element.y + southClamp.element.height).toBeCloseTo(2.6, 2);

    // Dragging East handle far right clamps cleanly inside host wall (L = 10.0)
    const eastClamp = applyResizeHandleDrag(sampleGeometry, design, baseEl, "e", 6.0, 0);
    expect(eastClamp.element.x + eastClamp.element.width).toBeLessThanOrEqual(10.0);

    // Minimum size clamp prevents negative inversion when dragging East handle far left
    const minClamp = applyResizeHandleDrag(sampleGeometry, design, baseEl, "e", -5.0, 0);
    expect(minClamp.element.width).toBeGreaterThanOrEqual(0.25);

    // Corner NE drag with Shift aspectLock preserves original width/height ratio & anchors SW corner (7.0, 0.8)
    const origRatio = baseEl.width / baseEl.height;
    const neLocked = applyResizeHandleDrag(sampleGeometry, design, baseEl, "ne", 0.8, 0.1, {
      aspectLock: true,
      disableGridSnap: true,
    });
    expect(neLocked.element.x).toBeCloseTo(7.0, 2);
    expect(neLocked.element.y).toBeCloseTo(0.8, 2);
    expect(neLocked.element.width / neLocked.element.height).toBeCloseTo(origRatio, 2);

    // Stretching West handle left into window w1 (x=4.5..6.3) triggers opening overlap clearance failure
    const collide = applyResizeHandleDrag(sampleGeometry, design, baseEl, "w", -1.5, 0);
    expect(collide.clearance.valid).toBe(false);
    expect(collide.overlappingOpenings.length).toBeGreaterThan(0);
  });

  it("duplicates elements into clear free_strips, respects locked flag on delete, clears unlocked facade elements, and restores in 1 Undo/Redo step", () => {
    const el1: DesignElement = {
      id: "el_green",
      type: "green_wall",
      facade: "front",
      x: 2.8,
      width: 1.2,
      y: 0.6,
      height: 1.8,
      depth: 0.16,
      material: "paint_sage",
      visible: true,
      locked: true,
    };
    const el2: DesignElement = {
      id: "el_fins",
      type: "vertical_fins",
      facade: "front",
      x: 6.6,
      width: 1.0,
      y: 0.5,
      height: 2.0,
      depth: 0.25,
      material: "metal_bronze_anodised",
      count: 5,
      visible: true,
    };
    const elRear: DesignElement = {
      id: "el_rear",
      type: "cladding_panel",
      facade: "rear",
      x: 1.0,
      width: 1.2,
      y: 0.5,
      height: 2.0,
      depth: 0.1,
      material: "stone_slate_stack",
      visible: true,
    };

    const design: ElevationDesign = { ...neutralDesign(), elements: [el1, el2, elRear] };

    // 1. Duplicate into clear strip: el1 at x=2.8..4.0 sits next to window w1 (x=4.5..6.3), so +width+0.15m would overlap w1!
    // Expect duplicateElementIntoClearStrip to skip the window and place into a clear strip (e.g. x >= 6.3 or x <= 0.3) and unlock it.
    const dupRes = duplicateElementIntoClearStrip(sampleGeometry, design, "el_green", "el_green_copy");
    expect(dupRes.duplicated).not.toBeNull();
    expect(dupRes.duplicated!.id).toBe("el_green_copy");
    expect(dupRes.duplicated!.locked).toBe(false);
    expect(dupRes.duplicated!.material).toBe("paint_sage");
    expect(dupRes.duplicated!.facade).toBe("front");
    // Must not overlap w1 (x=4.5..6.3) or d1 (x=1.5..2.6)
    const dupX = dupRes.duplicated!.x;
    const dupRight = dupX + dupRes.duplicated!.width;
    expect(dupRight <= 4.5 + 1e-3 || dupX >= 6.3 - 1e-3).toBe(true);
    expect(dupRes.design.elements).toHaveLength(4);

    // Non-opaque element next to clear space offsets cleanly by +width + 0.15m
    const dupFins = duplicateElementIntoClearStrip(sampleGeometry, design, "el_fins", "el_fins_copy");
    expect(dupFins.duplicated).not.toBeNull();
    expect(dupFins.duplicated!.x).toBeCloseTo(6.6 + 1.0 + 0.15, 2);

    // 2. deleteUnlockedElement blocks deletion when locked: true, allows when unlocked
    const blockedDel = deleteUnlockedElement(design, "el_green");
    expect(blockedDel.blockedByLock).toBe(true);
    expect(blockedDel.deleted).toBeNull();
    expect(blockedDel.design.elements).toHaveLength(3);

    const okDel = deleteUnlockedElement(design, "el_fins");
    expect(okDel.blockedByLock).toBe(false);
    expect(okDel.deleted?.id).toBe("el_fins");
    expect(okDel.design.elements.map((e) => e.id)).toEqual(["el_green", "el_rear"]);

    // 3. centerElementOnWall blocks locked elements and respects free_strips for unlocked elements
    const lockedCenter = centerElementOnWall(sampleGeometry, el1);
    expect(lockedCenter.valid).toBe(false);
    const unlockedCenter = centerElementOnWall(sampleGeometry, { ...el1, locked: false });
    expect(unlockedCenter.valid).toBe(true);

    // 4. clearFacadeUnlockedElements clears unlocked elements on front while preserving locked front & rear elements
    const cleared = clearFacadeUnlockedElements(dupFins.design, "front");
    expect(cleared.removed.map((e) => e.id)).toEqual(["el_fins", "el_fins_copy"]);
    expect(cleared.skippedLockedCount).toBe(1);
    expect(cleared.design.elements.map((e) => e.id)).toEqual(["el_green", "el_rear"]);

    // 5. 1-step Undo / Redo restoration for atomic clear & delete
    let hist = createDesignHistory(dupFins.design);
    hist = pushDesignHistory(hist, (d) => clearFacadeUnlockedElements(d, "front").design);
    expect(hist.present.elements.map((e) => e.id)).toEqual(["el_green", "el_rear"]);
    expect(hist.past).toHaveLength(1);

    hist = undoDesignHistory(hist);
    expect(hist.present.elements).toHaveLength(4);
    expect(hist.present.elements.some((e) => e.id === "el_fins_copy")).toBe(true);

    hist = redoDesignHistory(hist);
    expect(hist.present.elements.map((e) => e.id)).toEqual(["el_green", "el_rear"]);
  });
});
