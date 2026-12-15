import type { Elevation, Material } from "@aes/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SAMPLE_DESIGN } from "@/lib/sample-model";
import { ElevationGallery, GenerateModal, scoreElevationCard, type GalleryFilterState } from "./gallery";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
}));

vi.mock("@/components/project/context", () => ({
  useProject: () => ({
    project: { id: "p1", name: "Chennai Villa" },
    canEdit: true,
    reload: async () => {},
  }),
  useMaterials: () => [],
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    user: { id: "u1", role: "designer" },
    refresh: async () => null,
  }),
}));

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
  { id: "m2", code: "paint_charcoal", name: "Charcoal", category: "paint", color_hex: "#2B2E33", roughness: 0.7, metalness: 0, opacity: 1, texture: "none", texture_scale: 1, cost_tier: "standard", description: "", is_active: true },
];

describe("Task 5: 2000+ recipe preferences, ranking, feedback & templates UI", () => {
  it("scores preferred and liked elevations higher than disliked ones", () => {
    const baseElev: Elevation = {
      id: "e1",
      project_id: "p1",
      structure_version_id: "sv1",
      structure_version_number: 1,
      structure_outdated: false,
      name: "Modern Preferred",
      style: "modern",
      status: "draft",
      shared: false,
      is_favorite: false,
      favorite_count: 0,
      user_feedback: "like",
      version_count: 1,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      current_version: {
        id: "v1",
        version_number: 1,
        design: { ...SAMPLE_DESIGN, budget: "premium", balcony_style: "glass" },
        change_summary: "Initial",
        has_snapshot: false,
        has_concept: false,
        created_at: "2026-01-01T00:00:00Z",
        created_by: "u1",
      },
    };
    const dislikedElev: Elevation = {
      ...baseElev,
      id: "e2",
      name: "Disliked Concept",
      user_feedback: "dislike",
      current_version: {
        ...baseElev.current_version!,
        design: { ...SAMPLE_DESIGN, budget: "budget", balcony_style: "solid" },
      },
    };

    const filters: GalleryFilterState = {
      budget: "premium",
      mood: "",
      balcony: "yes",
      stylePack: "modern_indian_minimal",
      facing: "",
    };

    expect(scoreElevationCard(baseElev, filters, SAMPLE_MATERIALS)).toBeGreaterThan(
      scoreElevationCard(dislikedElev, filters, SAMPLE_MATERIALS),
    );
  });

  it("renders new preference filters in GenerateModal cleanly", () => {
    const html = renderToStaticMarkup(
      createElement(GenerateModal, {
        open: true,
        onClose: () => {},
        onDone: () => {},
        styles: [{ key: "modern", label: "Modern", treatments: ["fins"], default_budget: "standard", balcony: "glass" }],
        stylePacks: [
          { id: "tamil_traditional_inspired", name: "Inspired by Tamil Traditional Homes", description: "Traditional" },
        ],
        materials: SAMPLE_MATERIALS,
        isPreliminary: false,
      }),
    );

    expect(html).toContain("Style pack (inspired by)");
    expect(html).toContain("Inspired by Tamil Traditional Homes");
    expect(html).toContain("Colour mood");
    expect(html).toContain("Plot facing");
    expect(html).toContain("Balcony presence");
  });

  it("renders My templates tab in ElevationGallery", () => {
    const html = renderToStaticMarkup(createElement(ElevationGallery));
    expect(html).toContain("My templates");
  });
});
