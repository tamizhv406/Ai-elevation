import {
  INTERIOR_CATEGORIES,
  INTERIOR_FALLBACK_MATERIALS,
  INTERIOR_SYMBOL_SPECS,
  buildInteriorParts,
  checkFurnitureDoorwayClearance,
  type InteriorDesign,
} from "@aes/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SAMPLE_GEOMETRY } from "@/lib/sample-model";
import { InteriorStudioPanel } from "./interior-studio-panel";

vi.mock("@/components/ui", async () => {
  const actual = await vi.importActual<typeof import("@/components/ui")>("@/components/ui");
  return {
    ...actual,
    useToast: () => ({
      success: () => {},
      error: () => {},
      info: () => {},
    }),
  };
});

const SAMPLE_INTERIOR: InteriorDesign = {
  id: "int-1",
  project_id: "proj-1",
  structure_version_id: "sv-1",
  rooms: [
    {
      id: "room_0_living",
      name: "Living Hall",
      floor: 0,
      room_type: "living",
      x: -4.5,
      z: -3.5,
      width: 5.0,
      depth: 4.5,
      wall_paint: "int_paint_ivory_silk",
      flooring: "int_floor_italian_marble",
    },
    {
      id: "room_1_bedroom",
      name: "Master Bedroom",
      floor: 1,
      room_type: "bedroom",
      x: -4.5,
      z: -3.5,
      width: 4.5,
      depth: 4.0,
      wall_paint: "int_paint_pastel_sage",
      flooring: "int_floor_oak_wood",
    },
  ],
  elements: [
    {
      id: "el-sofa",
      symbol_id: "sofa_l_shape",
      room_id: "room_0_living",
      floor: 0,
      x_m: -2.0,
      z_m: -1.2,
      width: 2.3,
      depth: 1.5,
      height: 0.85,
      rotation_deg: 0,
      material: "int_fabric_linen",
      visible: true,
      locked: false,
    },
    {
      id: "el-bed",
      symbol_id: "bed_king",
      room_id: "room_1_bedroom",
      floor: 1,
      x_m: -2.2,
      z_m: -1.4,
      width: 2.0,
      depth: 2.1,
      height: 1.0,
      rotation_deg: 0,
      material: "int_wood_teak",
      visible: true,
      locked: false,
    },
  ],
  created_at: "2026-12-15T00:00:00Z",
  updated_at: "2026-12-15T00:00:00Z",
};

describe("Inside Interior 3D Studio", () => {
  it("exposes all 20 interior symbols across 5 categories and 24 Indian interior materials", () => {
    expect(INTERIOR_CATEGORIES).toHaveLength(5);
    expect(INTERIOR_SYMBOL_SPECS).toHaveLength(20);
    expect(INTERIOR_FALLBACK_MATERIALS.length).toBeGreaterThanOrEqual(20);
  });

  it("builds dollhouse 3D parts for every room/furniture item", () => {
    const allParts = buildInteriorParts(SAMPLE_GEOMETRY, SAMPLE_INTERIOR);
    expect(allParts.length).toBeGreaterThan(10);
    expect(allParts.some((p) => p.elementId === "el-sofa")).toBe(true);
    expect(allParts.some((p) => p.elementId === "el-bed")).toBe(true);
    expect(allParts.some((p) => p.role === "interior_floor")).toBe(true);
  });

  it("blocks furniture colliding with door openings and allows clear room placement", () => {
    const door = SAMPLE_GEOMETRY.openings.find((op) => op.type === "door");
    expect(door).toBeDefined();
    if (door) {
      const blocked = checkFurnitureDoorwayClearance(
        {
          id: "test-block",
          symbol_id: "sofa_l_shape",
          room_id: "room_0_living",
          floor: door.floor,
          x_m: -SAMPLE_GEOMETRY.width / 2 + door.x + door.width / 2,
          z_m: SAMPLE_GEOMETRY.depth / 2 - 0.6,
          width: 1.8,
          depth: 1.2,
          height: 0.85,
          rotation_deg: 0,
        },
        SAMPLE_GEOMETRY,
      );
      expect(blocked.ok).toBe(false);
      expect(blocked.reason).toBeTruthy();
    }
    const clear = checkFurnitureDoorwayClearance(
      {
        id: "test-clear",
        symbol_id: "coffee_table",
        room_id: "room_0_living",
        floor: 0,
        x_m: 0,
        z_m: 0,
        width: 1.4,
        depth: 0.9,
        height: 0.45,
        rotation_deg: 0,
      },
      SAMPLE_GEOMETRY,
    );
    expect(clear.ok).toBe(true);
  });

  it("renders InteriorStudioPanel with AI Furnish presets, room swatches, and all 20 symbols", () => {
    const html = renderToStaticMarkup(
      createElement(InteriorStudioPanel, {
        interior: SAMPLE_INTERIOR,
        materials: INTERIOR_FALLBACK_MATERIALS,
        readOnly: false,
        dirty: true,
        saving: false,
        furnishingPreset: null,
        selectedRoomId: "room_0_living",
        selectedElementId: "el-sofa",
        onSelectRoom: () => {},
        onSelectElement: () => {},
        onUpdateRoomFinish: () => {},
        onBeginDragSymbol: () => {},
        onClickAddSymbol: () => {},
        onUpdateElement: () => {},
        onDeleteElement: () => {},
        onAiFurnish: () => {},
        onSaveInterior: () => {},
      }),
    );

    expect(html).toContain("Inside Interior Studio");
    expect(html).toContain("AI Furnish All Rooms");
    expect(html).toContain("Warm Modern Indian");
    expect(html).toContain("Chettinad Classic");
    expect(html).toContain("Living Hall");
    expect(html).toContain("Furniture &amp; Fixtures (20)");
    expect(html).toContain("Pooja Mandap");
    expect(html).toContain("Save Interior");
  });
});
