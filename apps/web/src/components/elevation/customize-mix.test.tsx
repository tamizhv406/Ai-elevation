import type { Elevation, Material, ZoneDefinition, ZoneOption } from "@aes/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SAMPLE_DESIGN, SAMPLE_GEOMETRY } from "@/lib/sample-model";
import { CustomizeZonePanel, buildZonePreviewDesign } from "./customize-zone-panel";
import { MixDesignModal, buildMixPreviewDesign } from "./mix-design-modal";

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

const SAMPLE_MATERIALS: Material[] = [
  { id: "m1", code: "paint_warm_white", name: "Warm White", category: "paint", color_hex: "#F4F1EA", roughness: 0.85, metalness: 0, opacity: 1, texture: "none", texture_scale: 1, cost_tier: "budget", description: "", is_active: true },
  { id: "m2", code: "wood_teak", name: "Teak", category: "wood", color_hex: "#8B5A2B", roughness: 0.7, metalness: 0, opacity: 1, texture: "wood", texture_scale: 1, cost_tier: "premium", description: "", is_active: true },
  { id: "m3", code: "metal_black_ms", name: "Black Steel", category: "metal", color_hex: "#1E1F22", roughness: 0.5, metalness: 0.6, opacity: 1, texture: "none", texture_scale: 1, cost_tier: "standard", description: "", is_active: true },
  { id: "m4", code: "glass_tinted_frosted", name: "Frosted Glass", category: "glass", color_hex: "#6FA0B8", roughness: 0.1, metalness: 0.1, opacity: 0.5, texture: "none", texture_scale: 1, cost_tier: "standard", description: "", is_active: true },
  { id: "m5", code: "roof_terracotta_mangalore_tile", name: "Mangalore Tile", category: "roofing", color_hex: "#B25332", roughness: 0.75, metalness: 0, opacity: 1, texture: "none", texture_scale: 1, cost_tier: "standard", description: "", is_active: true },
];

const SAMPLE_ZONE_DEFINITIONS: ZoneDefinition[] = [
  {
    id: "balcony",
    label: "Balcony",
    description: "Balcony railings and planter bays",
    band_rule: "upper_floor_band",
    design_zones: ["railing"],
    controlled_types: ["balcony_planter_greens", "jaali_screen"],
    options: [
      {
        id: "bal_frosted_glass",
        label: "Tinted Frosted Glass & Balcony Greens",
        description: "Frameless glass railing with planter boxes.",
        budget_tier: "medium",
        preview_symbol: "balcony_planter_greens",
        preview_swatch: "#6FA0B8",
      },
      {
        id: "bal_terracotta_jaali",
        label: "Breathable Terracotta Jaali Privacy Screen",
        description: "Perforated terracotta lattice screen.",
        budget_tier: "high",
        preview_symbol: "jaali_screen",
        preview_swatch: "#B85D43",
      },
    ],
  },
  {
    id: "roof",
    label: "Roof",
    description: "Roof shape & solar",
    band_rule: "roof_band",
    design_zones: ["roof"],
    controlled_types: ["pergola"],
    options: [
      {
        id: "roof_mangalore_gable",
        label: "Sloped Mangalore Terracotta Gable",
        description: "Sloped clay tiles.",
        budget_tier: "medium",
        preview_symbol: "sloped_chajja",
        preview_swatch: "#B25332",
      },
    ],
  },
];

describe("CustomizeZonePanel & MixDesignModal", () => {
  it("builds immediate non-destructive zone preview designs cleanly", () => {
    const balconyOpt: ZoneOption = SAMPLE_ZONE_DEFINITIONS[0].options[0];
    const previewBal = buildZonePreviewDesign(SAMPLE_DESIGN, "balcony", balconyOpt, "front");
    expect(previewBal.balcony_style).toBe("glass");
    expect(previewBal.palette?.railing).toBe("#6FA0B8");
    expect(previewBal).not.toBe(SAMPLE_DESIGN);

    const roofOpt: ZoneOption = SAMPLE_ZONE_DEFINITIONS[1].options[0];
    const previewRoof = buildZonePreviewDesign(SAMPLE_DESIGN, "roof", roofOpt, "all");
    expect(previewRoof.roof_override?.profile).toBe("gable");
    expect(previewRoof.palette?.roof).toBe("#B25332");
  });

  it("renders zone chips and horizontal option carousel with budget tiers", () => {
    const html = renderToStaticMarkup(
      createElement(CustomizeZonePanel, {
        elevationId: "el_1",
        design: SAMPLE_DESIGN,
        materials: SAMPLE_MATERIALS,
        readOnly: false,
        facadeScope: "front",
        onFacadeScopeChange: () => {},
        initialZones: SAMPLE_ZONE_DEFINITIONS,
        canUndoApplied: false,
        isPreviewActive: false,
        currentVersionId: "v1",
        onPreviewDesign: () => {},
        onAppliedVersion: () => {},
        onUndo: () => {},
        onOpenMixer: () => {},
        canMix: true,
      }),
    );

    expect(html).toContain("Balcony");
    expect(html).toContain("Roof");
    expect(html).toContain("Tinted Frosted Glass &amp; Balcony Greens");
    expect(html).toContain("Breathable Terracotta Jaali Privacy Screen");
    expect(html).toContain("Standard");
    expect(html).toContain("Signature");
    expect(html).toContain("Mix with another design");
  });

  it("builds non-destructive mix preview merging donor zone materials and parapet/roof settings", () => {
    const donorDesign = {
      ...SAMPLE_DESIGN,
      balcony_style: "jaali" as const,
      zones: { ...SAMPLE_DESIGN.zones, roof: "roof_terracotta_mangalore_tile" },
      roof_override: { profile: "gable" as const, pitch_deg: 24, overhang_m: 0.75, ridge_trim: true },
    };

    const mixed = buildMixPreviewDesign(SAMPLE_DESIGN, donorDesign, ["balcony", "roof"], "all");
    expect(mixed.balcony_style).toBe("jaali");
    expect(mixed.zones.roof).toBe("roof_terracotta_mangalore_tile");
    expect(mixed.roof_override?.profile).toBe("gable");
    // Unselected zone in base remains unchanged
    expect(mixed.zones.walls_primary).toBe(SAMPLE_DESIGN.zones.walls_primary);
  });

  it("renders MixDesignModal donor picker, zone checkboxes, and Before/After toggle", () => {
    const baseElev: Elevation = {
      id: "e1",
      project_id: "p1",
      structure_version_id: "sv1",
      structure_version_number: 1,
      structure_outdated: false,
      name: "Modern Villa",
      style: "modern",
      status: "draft",
      shared: false,
      is_favorite: false,
      favorite_count: 0,
      version_count: 1,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      current_version: {
        id: "v1",
        version_number: 1,
        design: SAMPLE_DESIGN,
        change_summary: "Initial",
        has_snapshot: false,
        has_concept: false,
        created_at: "2026-01-01T00:00:00Z",
        created_by: "u1",
      },
    };
    const donorElev: Elevation = {
      ...baseElev,
      id: "e2",
      name: "Chettinad Heritage",
      style: "traditional_indian",
    };

    const html = renderToStaticMarkup(
      createElement(MixDesignModal, {
        open: true,
        onClose: () => {},
        baseElevation: baseElev,
        baseDesign: SAMPLE_DESIGN,
        siblings: [baseElev, donorElev],
        geometry: SAMPLE_GEOMETRY,
        materials: SAMPLE_MATERIALS,
        onPreviewDesign: () => {},
        onSavedVersion: () => {},
      }),
    );

    expect(html).toContain("Mix with another design");
    expect(html).toContain("Chettinad Heritage");
    expect(html).toContain("Before");
    expect(html).toContain("After");
    expect(html).toContain("Save as new version");
  });
});
