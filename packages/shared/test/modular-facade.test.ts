import { describe, expect, it } from "vitest";
import { structureToHomeScene } from "../src/home-scene";
import {
  buildScene,
  checkElementClearance,
  clampElementToClearance,
  freeStrips,
  neutralDesign,
  type BoxPart,
} from "../src/model";
import type { DesignElement, ElevationDesign, ParapetStyle } from "../src/types";
import { house } from "./fixtures";

describe("Modular Facade Layer & Roof/Parapet Studio (R2.5)", () => {
  it("builds modular louver, jaali, canopy gusset, and surface-treated cladding geometry and honors visibility toggle", () => {
    const g = house();
    const base = neutralDesign();
    const design: ElevationDesign = {
      ...base,
      elements: [
        {
          id: "fins_1",
          type: "vertical_fins",
          facade: "front",
          x: 0.2,
          width: 1.2,
          y: 0.5,
          height: 2.5,
          depth: 0.3,
          material: "metal_bronze_anodised",
          spacing_m: 0.2,
          rotation_deg: 30,
          visible: true,
        },
        {
          id: "jaali_1",
          type: "jaali_screen",
          facade: "right",
          x: 0.5,
          width: 1.5,
          y: 0.5,
          height: 2.4,
          depth: 0.14,
          material: "tile_terracotta_jaali",
          lattice_density: 1.5,
          frame_thickness: 0.08,
          visible: true,
        },
        {
          id: "canopy_1",
          type: "canopy",
          facade: "front",
          x: 0.8,
          width: 1.4,
          y: 2.65,
          height: 0.14,
          depth: 0.9,
          material: "metal_black_ms",
          bracket_style: "gusset",
          count: 5,
          visible: true,
        },
        {
          id: "hidden_clad",
          type: "cladding_panel",
          facade: "front",
          x: 6.5,
          width: 1.2,
          y: 0.5,
          height: 2.5,
          depth: 0.1,
          material: "stone_slate_stack",
          surface_treatment: "flush",
          visible: false,
        },
      ],
    };

    const scene = buildScene(g, design);
    const finParts = scene.parts.filter((p): p is BoxPart => p.elementId === "fins_1" && p.kind === "box");
    expect(finParts.length).toBeGreaterThanOrEqual(7); // 1.2 / 0.2 + 1 = 7 fins (+ top/bottom rails)
    const finBlades = finParts.filter((p) => p.material === "metal_bronze_anodised");
    const finRails = finParts.filter((p) => p.material === base.zones.trim);
    expect(finBlades.length).toBe(6);
    expect(finRails.length).toBe(2);
    expect(finBlades.every((p) => p.rotationY && Math.abs(p.rotationY - Math.PI / 6) < 0.01)).toBe(true);
    expect(finRails.every((p) => (p.rotationY ?? 0) === 0)).toBe(true);

    const jaaliParts = scene.parts.filter((p) => p.elementId === "jaali_1");
    expect(jaaliParts.length).toBeGreaterThan(10);

    const canopyParts = scene.parts.filter((p) => p.elementId === "canopy_1");
    expect(canopyParts.length).toBeGreaterThanOrEqual(8); // main slab + 5 slats + trim + 2 gussets

    // Hidden element is omitted from 3D scene parts
    expect(scene.parts.some((p) => p.elementId === "hidden_clad")).toBe(false);
  });

  it("detects and clamps opaque facade elements to free_strips without covering confirmed openings", () => {
    const g = house({
      width: 9,
      openings: [
        { id: "d1", facade: "front", floor: 0, type: "door", x: 1.0, width: 1.2, sill: 0, height: 2.1, provenance: "user_confirmed" },
        { id: "w1", facade: "front", floor: 0, type: "window", x: 4.0, width: 1.5, sill: 0.9, height: 1.2, provenance: "user_confirmed" },
      ],
    });

    const strips = freeStrips(g, "front", 0.45, 3.55);
    expect(strips.length).toBeGreaterThanOrEqual(2); // e.g. [2.4, 3.8] and [5.7, 9]

    const overlappingEl: DesignElement = {
      id: "clad_bad",
      type: "cladding_panel",
      facade: "front",
      x: 4.1,
      width: 1.2,
      y: 0.5,
      height: 2.4,
      depth: 0.12,
      material: "stone_slate_stack",
    };

    const chk = checkElementClearance(g, overlappingEl);
    expect(chk.valid).toBe(false);
    expect(chk.nearestFreeStrip).toBeTruthy();

    const clamped = clampElementToClearance(g, overlappingEl);
    expect(checkElementClearance(g, clamped).valid).toBe(true);
  });

  it("generates roof override pitch/overhang/fascia and all 5 parapet styles while keeping structural roof_slab sealed", () => {
    const g = house({
      roof: { type: "flat", pitch_deg: 0, overhang: 0.3, parapet_height: 0.9 },
    });

    const slopedDesign: ElevationDesign = {
      ...neutralDesign(),
      roof_override: {
        profile: "gable",
        pitch_deg: 28,
        overhang_m: 0.85,
        roof_material: "roof_clay_mangalore",
        fascia_material: "metal_bronze_anodised",
        soffit_material: "wood_teak",
        ridge_trim: true,
      },
    };
    const slopedScene = buildScene(g, slopedDesign);
    const slab = slopedScene.parts.find((p) => p.role === "roof_slab");
    expect(slab?.category).toBe("structural");
    const roofMesh = slopedScene.parts.find((p) => p.role === "roof");
    expect(roofMesh?.category).toBe("decoration");
    expect(roofMesh?.material).toBe("roof_clay_mangalore");
    expect(slopedScene.parts.some((p) => p.role === "roof_fascia" && p.material === "metal_bronze_anodised")).toBe(true);
    expect(slopedScene.bounds.max[0]).toBeGreaterThanOrEqual(g.width / 2 + 0.84);

    const styles: ParapetStyle[] = ["solid", "stepped", "louvered", "glass_railing", "perforated"];
    for (const style of styles) {
      const pScene = buildScene(g, {
        ...neutralDesign(),
        parapet_config: {
          style,
          height_m: 0.95,
          coping_cap: true,
          coping_material: "stone_travertine",
          terrace_railing_style: "glass",
        },
      });
      const parapets = pScene.parts.filter((p) => p.role === "parapet" && p.category === "decoration");
      expect(parapets.length).toBeGreaterThanOrEqual(4);
      expect(parapets.some((p) => p.zone === "trim" && p.material === "stone_travertine")).toBe(true);
      expect(parapets.some((p) => p.zone === "trim" && p.material !== "stone_travertine")).toBe(false);
      if (style === "glass_railing") {
        expect(parapets.some((p) => p.zone === "glass")).toBe(true);
      }
    }
  });

  it("maintains strict Structure vs ElevationDesign separation in HomeScene", () => {
    const g = house();
    const d1: ElevationDesign = {
      ...neutralDesign(),
      roof_override: { profile: "hip", pitch_deg: 24, overhang_m: 0.6 },
      parapet_config: { style: "louvered", height_m: 0.8, coping_cap: true },
      elements: [
        {
          id: "mod_1",
          type: "vertical_fins",
          facade: "front",
          x: 0.2,
          width: 1.0,
          y: 0.5,
          height: 2.0,
          depth: 0.25,
          material: "wood_teak",
          visible: true,
        },
      ],
    };

    const hsBase = structureToHomeScene(g, { projectId: "p1", versionId: "sv1", versionNumber: 1 });
    const hsStyled = structureToHomeScene(g, { projectId: "p1", versionId: "sv1", versionNumber: 1 }, d1);

    // Structure IDs and opening IDs remain 100% invariant under elevation edits
    expect(hsStyled.groups.structural_ids).toEqual(hsBase.groups.structural_ids);
    expect(hsStyled.groups.opening_ids).toEqual(hsBase.groups.opening_ids);
    expect(hsStyled.roof.type).toBe(g.roof.type);

    // Elevation layer carries modular elements & roof/parapet overrides separately
    expect(hsStyled.groups.decoration_ids).toEqual(["mod_1"]);
    expect(hsStyled.elevation_design?.roof_override?.profile).toBe("hip");
    expect(hsStyled.elevation_design?.parapet_config?.style).toBe("louvered");
  });
});
