import type { ElevationDesign, Material, StructureGeometry } from "@aes/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SAMPLE_DESIGN, SAMPLE_GEOMETRY } from "@/lib/sample-model";
import { CopilotBar } from "./copilot-bar";
import { ElevationFacadePreview2D } from "./facade-preview-2d";
import { GenerateModal } from "./gallery";

vi.mock("@/components/project/context", () => ({
  useProject: () => ({
    project: { id: "proj_1", name: "Chennai Villa" },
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
  { id: "m2", code: "wood_teak", name: "Teak", category: "wood", color_hex: "#8B5A2B", roughness: 0.7, metalness: 0, opacity: 1, texture: "wood", texture_scale: 1, cost_tier: "premium", description: "", is_active: true },
  { id: "m3", code: "metal_black_ms", name: "Black Steel", category: "metal", color_hex: "#1E1F22", roughness: 0.5, metalness: 0.6, opacity: 1, texture: "none", texture_scale: 1, cost_tier: "standard", description: "", is_active: true },
  { id: "m4", code: "glass_clear", name: "Clear Glass", category: "glass", color_hex: "#BFD6E0", roughness: 0.05, metalness: 0.1, opacity: 0.35, texture: "none", texture_scale: 1, cost_tier: "standard", description: "", is_active: true },
];

describe("Live QA polish components", () => {
  it("renders Studio AI · Instant badge with tooltip and multi-line textarea without offline wording", () => {
    const html = renderToStaticMarkup(
      createElement(CopilotBar, {
        prompt: "",
        onPromptChange: () => {},
        scope: "front",
        onScopeChange: () => {},
        budgetTier: "standard",
        onBudgetTierChange: () => {},
        loading: false,
        recentPrompts: [],
        preview: {
          comparingBefore: false,
          proposal: {
            proposed_design: SAMPLE_DESIGN as ElevationDesign,
            summary: "Applied tropical louvers and dusk lighting",
            changes: [{ category: "elements", description: "Added teak louvers" }],
            warnings: [],
            engine: "deterministic_architectural_v1",
            lighting_mood: "dusk",
            source: "copilot",
          },
        },
        onGenerate: () => {},
        onCompareChange: () => {},
        onKeep: () => {},
        onDiscard: () => {},
      }),
    );
    expect(html).toContain("Studio AI · Instant");
    expect(html).toContain("Built-in instant architectural AI engine — works with zero delay");
    expect(html).not.toContain("AI Architect · Offline");
    expect(html).toContain('rows="2"');
  });

  it("renders AI Architect · Live when llm_assisted_v1 engine is active", () => {
    const html = renderToStaticMarkup(
      createElement(CopilotBar, {
        prompt: "Modern white",
        onPromptChange: () => {},
        scope: "all",
        onScopeChange: () => {},
        budgetTier: "premium",
        onBudgetTierChange: () => {},
        loading: false,
        recentPrompts: [],
        preview: {
          comparingBefore: false,
          proposal: {
            proposed_design: SAMPLE_DESIGN as ElevationDesign,
            summary: "LLM refined facade",
            changes: [],
            warnings: [],
            engine: "llm_assisted_v1",
            lighting_mood: null,
            source: "copilot",
          },
        },
        onGenerate: () => {},
        onCompareChange: () => {},
        onKeep: () => {},
        onDiscard: () => {},
      }),
    );
    expect(html).toContain("AI Architect · Live");
  });

  it("renders non-WebGL 2D SVG architectural facade preview with zero canvas tags", () => {
    const html = renderToStaticMarkup(
      createElement(ElevationFacadePreview2D, {
        geometry: SAMPLE_GEOMETRY as StructureGeometry,
        design: SAMPLE_DESIGN as ElevationDesign,
        materials: SAMPLE_MATERIALS,
        view: "front",
      }),
    );
    expect(html).toContain('data-testid="elevation-card-2d-preview"');
    expect(html).toContain("<svg");
    expect(html).not.toContain("<canvas");
  });

  it("pins preliminary confirmation checkbox and helper hint in GenerateModal footer", () => {
    const html = renderToStaticMarkup(
      createElement(GenerateModal, {
        open: true,
        onClose: () => {},
        onDone: () => {},
        styles: [{ key: "modern", label: "Modern", treatments: ["fins"], default_budget: "standard", balcony: "glass" }],
        materials: SAMPLE_MATERIALS,
        isPreliminary: true,
      }),
    );
    expect(html).toContain('data-testid="preliminary-confirmation-bar"');
    expect(html).toContain("Structure dimensions are preliminary estimates — tick below to generate draft concepts.");
    expect(html).toContain('data-testid="generate-disabled-hint"');
    expect(html).toContain("Generate 6 concepts");
  });
});
