import type { BuildingInput, StructureGeometry } from "@aes/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui";
import { FloorplanWorkbench } from "./floorplan-workbench";

function makeInput(): BuildingInput {
  return {
    id: "inp_1",
    project_id: "proj_1",
    kind: "floor_plan",
    view: "ground_floor",
    original_filename: "ground-plan.png",
    mime_type: "image/png",
    file_format: "png",
    size_bytes: 12000,
    status: "analyzed",
    error: null,
    created_at: "2026-01-01T00:00:00Z",
    analysis: {
      findings: {
        front_edge: "bottom",
        plan_pixels: { x: 50, y: 50, width: 900, height: 900, image_width: 1000, image_height: 1000 },
      },
    },
    floor_plan: {
      id: "fp_1",
      building_input_id: "inp_1",
      page_number: 1,
      total_pages: 1,
      assigned_floor: 0,
      orientation_deg: 0,
      image_width: 1000,
      image_height: 1000,
      analysis_status: "analyzed",
      scale_status: "uncalibrated",
      detected_dimensions: [{ text: "10.0 m", value_m: 10, unit: "m" }],
    },
  };
}

function makeGeometry(): StructureGeometry {
  return {
    units: "m",
    width: 10,
    depth: 12,
    plinth_height: 0.45,
    floors: [{ index: 0, height: 3.1, label: "Ground Floor", footprint_polygon: [[0, 0], [10, 0], [10, 12], [0, 12]] }],
    roof: { type: "flat", pitch_deg: 0, overhang: 0.3, parapet_height: 0.9 },
    footprint_polygon: [[0, 0], [10, 0], [10, 12], [0, 12]],
    walls: [
      { id: "w1", floor: 0, kind: "exterior", x1: 0, z1: 0, x2: 10, z2: 0, thickness: 0.23, provenance: "measured" },
    ],
    openings: [
      { id: "op1", facade: "front", floor: 0, type: "window", x: 3, width: 1.5, sill: 0.9, height: 1.4, provenance: "measured" },
    ],
    balconies: [],
    staircase: null,
    provenance: { width: "measured", depth: "measured", floor_height: "user_confirmed" },
  };
}

describe("FloorplanWorkbench", () => {
  it("restricts tools to calibration only when calibrateOnly is true", () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <FloorplanWorkbench input={makeInput()} calibrateOnly />
      </ToastProvider>,
    );

    expect(html).toContain('role="toolbar"');
    expect(html).toContain("Calibrate scale");
    expect(html).not.toContain("Move pt");
    expect(html).not.toContain("Draw wall");
    expect(html).not.toContain("Add opening");
    expect(html).not.toContain("Trace preset:");
    expect(html).not.toContain("Save changes");
    expect(html).toContain("Uncalibrated");
  });

  it("renders full CAD editing toolbar, presets, undo/redo, and save action when geometry and onGeometryChange are provided", () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <FloorplanWorkbench
          input={makeInput()}
          geometry={makeGeometry()}
          canUndo
          canRedo={false}
          onUndo={vi.fn()}
          onRedo={vi.fn()}
          onReset={vi.fn()}
          onGeometryChange={vi.fn()}
          onSaveChanges={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(html).toContain("Move pt");
    expect(html).toContain("Draw wall");
    expect(html).toContain("Add opening");
    expect(html).toContain("Calibrate scale");
    expect(html).toContain("Grid snap");
    expect(html).toContain("Ortho 45°");
    expect(html).toContain("Trace preset:");
    expect(html).toContain("L-shape");
    expect(html).toContain("Save changes");
    expect(html).toContain('aria-label="Undo"');
    expect(html).toContain('aria-label="Redo"');
    expect(html).toContain("10 × 12 m");
  });

  it("hides mutating CAD controls when readOnly is true", () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <FloorplanWorkbench
          geometry={makeGeometry()}
          readOnly
          onGeometryChange={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(html).not.toContain("Save changes");
    expect(html).not.toContain("Grid snap");
    expect(html).not.toContain("Trace preset:");
  });
});
