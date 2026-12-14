import { describe, expect, it } from "vitest";
import { neutralDesign, type StructureGeometry } from "@aes/shared";
import {
  exportElevationToDxf,
  exportElevationToObj,
  exportElevationToStl,
  exportElevationToSvg,
} from "./cad-exporter";

function sampleGeometry(): StructureGeometry {
  return {
    units: "m",
    width: 9,
    depth: 11,
    plinth_height: 0.45,
    site_width: 13,
    site_depth: 16,
    floors: [
      { index: 0, height: 3.1, label: "Ground Floor" },
      { index: 1, height: 3.0, label: "First Floor" },
    ],
    roof: { type: "flat", pitch_deg: 0, overhang: 0.3, parapet_height: 0.9 },
    openings: [
      { id: "d1", facade: "front", floor: 0, type: "door", x: 3.9, width: 1.2, sill: 0, height: 2.1, provenance: "user_confirmed" },
      { id: "w1", facade: "front", floor: 0, type: "window", x: 1.0, width: 1.5, sill: 0.9, height: 1.2, provenance: "user_confirmed" },
    ],
    balconies: [
      { id: "b1", facade: "front", floor: 1, x: 2.5, width: 3.5, depth: 1.2, provenance: "user_confirmed" },
    ],
    pillars: [],
    staircase: null,
    provenance: { width: "user_confirmed", depth: "user_confirmed", floor_height: "user_confirmed" },
  };
}

describe("Multi-format 3D & 2D CAD Exporters (OBJ, STL, DXF, SVG)", () => {
  const geometry = sampleGeometry();
  const design = {
    ...neutralDesign(),
    elements: [
      {
        id: "el_fin_1",
        type: "vertical_fins" as const,
        facade: "front" as const,
        x: 6.2,
        width: 1.4,
        y: 0.45,
        height: 2.8,
        depth: 0.24,
        material: "wood_teak",
        visible: true,
      },
    ],
  };

  it("exports Wavefront OBJ with valid vertex and face records", () => {
    const res = exportElevationToObj({
      geometry,
      design,
      materials: [],
      mode: "combined",
      projectName: "Kumar Villa",
      elevationName: "Modern 1",
      versionNumber: 2,
    });
    expect(res.filename).toBe("kumar-villa-modern-1-v2-combined.obj");
    expect(res.vertexCount).toBeGreaterThan(20);
    expect(res.content).toContain("\nv ");
    expect(res.content).toContain("\nf ");
    expect(res.byteLength).toBeGreaterThan(500);
  });

  it("exports valid binary STL buffer with exact 50-byte triangle stride", () => {
    const res = exportElevationToStl({
      geometry,
      design,
      materials: [],
      mode: "combined",
      projectName: "Kumar Villa",
      versionNumber: 1,
    });
    expect(res.filename).toBe("kumar-villa-v1-combined.stl");
    expect(res.byteLength).toBeGreaterThan(84);
    const view = new DataView(res.buffer);
    const triCount = view.getUint32(80, true);
    expect(triCount).toBeGreaterThan(10);
    expect(res.byteLength).toBe(84 + triCount * 50);
  });

  it("exports AutoCAD-compatible ASCII DXF in 2D orthographic and 3D modes", () => {
    const dxf2d = exportElevationToDxf({
      geometry,
      design,
      materials: [],
      view: "front",
      projectName: "Kumar Villa",
    });
    expect(dxf2d.filename).toBe("kumar-villa-front.dxf");
    expect(dxf2d.entityCount).toBeGreaterThan(10);
    expect(dxf2d.content).toContain("AC1009");
    expect(dxf2d.content).toContain("$INSUNITS");
    expect(dxf2d.content).toContain("STRUCTURE");
    expect(dxf2d.content).toContain("OPENINGS");
    expect(dxf2d.content).toContain("EOF");

    const dxf3d = exportElevationToDxf({
      geometry,
      design,
      materials: [],
      view: "3d",
      projectName: "Kumar Villa",
    });
    expect(dxf3d.filename).toBe("kumar-villa-combined-3d.dxf");
    expect(dxf3d.entityCount).toBeGreaterThan(40);
    expect(dxf3d.content).toContain("SITE");
  });

  it("exports 2D orthographic elevation, cross-section, and site/setback plan SVGs", () => {
    const elevSvg = exportElevationToSvg({
      geometry,
      design,
      materials: [],
      view: "front",
      projectName: "Kumar Villa",
    });
    expect(elevSvg.filename).toBe("kumar-villa-front.svg");
    expect(elevSvg.content).toContain("<svg");
    expect(elevSvg.content).toContain("FRONT ELEVATION");

    const sectionSvg = exportElevationToSvg({
      geometry,
      design,
      materials: [],
      view: "section",
      projectName: "Kumar Villa",
    });
    expect(sectionSvg.filename).toBe("kumar-villa-section.svg");
    expect(sectionSvg.content).toContain("Cross-Section");
    expect(sectionSvg.content).toContain("GL 0.00 m");

    const topSvg = exportElevationToSvg({
      geometry,
      design,
      materials: [],
      view: "top",
      projectName: "Kumar Villa",
    });
    expect(topSvg.content).toContain("Site 13.00 × 16.00 m");
    expect(topSvg.content).toContain("Front 2.50m");
  });
});
