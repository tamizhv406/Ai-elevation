import type { ElevationDesign, Material, StructureGeometry } from "@aes/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SAMPLE_DESIGN, SAMPLE_GEOMETRY } from "@/lib/sample-model";
import { CopilotBar } from "./copilot-bar";
import { ElevationFacadePreview2D } from "./facade-preview-2d";
import { GenerateModal } from "./gallery";
import { SimpleModePanel } from "./simple-mode-panel";
import { PhotoDetectionOverlay, applyPhotoBoxDrag } from "../project/photo-detection-overlay";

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

  it("renders Bold Architectural Copilot toggle and Chettinad/Cantilever quick chips", () => {
    const html = renderToStaticMarkup(
      createElement(CopilotBar, {
        prompt: "",
        onPromptChange: () => {},
        scope: "front",
        onScopeChange: () => {},
        budgetTier: "standard",
        onBudgetTierChange: () => {},
        creativityLevel: "bold",
        onCreativityLevelChange: () => {},
        loading: false,
        recentPrompts: [],
        preview: null,
        onGenerate: () => {},
        onCompareChange: () => {},
        onKeep: () => {},
        onDiscard: () => {},
      }),
    );
    expect(html).toContain('aria-label="Copilot creativity level"');
    expect(html).toContain("Bold Architectural");
    expect(html).toContain("Chettinad Heritage");
    expect(html).toContain("Cantilevered Timber Villa");
    expect(html).toContain("Backlit CNC Jaali");
    expect(html).toContain("Resort Tropical");
  });

  it("renders Homeowner Simple Mode 3-step guided panel", () => {
    const html = renderToStaticMarkup(
      createElement(SimpleModePanel, {
        design: SAMPLE_DESIGN as ElevationDesign,
        materials: SAMPLE_MATERIALS,
        photorealDisabled: false,
        photorealLoading: false,
        onApplyPreset: () => {},
        onPickMaterial: () => {},
        onTintZone: () => {},
        onRunCopilotPrompt: () => {},
        onOpenPhotoreal: () => {},
        onSwitchToPro: () => {},
      }),
    );
    expect(html).toContain('data-testid="simple-mode-panel"');
    expect(html).toContain("1-Tap Style Makeover");
    expect(html).toContain("Chettinad Heritage");
    expect(html).toContain("Outer Walls");
    expect(html).toContain("Accent Wood / Stone");
    expect(html).toContain("Balcony Railing");
    expect(html).toContain("Render Photoreal Preview");
  });

  it("renders Tap-to-Fix Photo Overlay with color-coded detections and action toolbar", () => {
    const html = renderToStaticMarkup(
      createElement(PhotoDetectionOverlay, {
        imageUrl: "/sample.png",
        input: {
          id: "inp_1",
          project_id: "proj_1",
          kind: "photo",
          view: "front",
          original_filename: "facade.png",
          mime_type: "image/png",
          file_format: "png",
          size_bytes: 12000,
          status: "analyzed",
          error: null,
          created_at: new Date().toISOString(),
          analysis: {
            method: "opencv_photo_v5",
            summary: "2 openings detected",
            findings: {
              confidence_score: 0.52,
              quality_warnings: ["Angled shot corrected"],
              detected_facade_box: { x0_frac: 0.1, y0_frac: 0.1, x1_frac: 0.9, y1_frac: 0.9 },
              overlay_boxes: [
                { id: "pb_1", x: 0.2, y: 0.25, w: 0.14, h: 0.16, type: "window", floor: 1, provenance: "IMAGE_DERIVED" },
                { id: "pb_2", x: 0.45, y: 0.55, w: 0.12, h: 0.28, type: "door", floor: 0, provenance: "USER_ENTERED" },
                { id: "pb_3", x: 0.62, y: 0.22, w: 0.2, h: 0.16, type: "balcony", floor: 1, provenance: "IMAGE_DERIVED" },
              ],
            },
          },
        },
      }),
    );
    expect(html).toContain('data-testid="photo-detection-overlay"');
    expect(html).toContain("+ Add Window");
    expect(html).toContain("+ Add Door");
    expect(html).toContain("+ Add Balcony");
    expect(html).toContain("Re-Sync 3D Structure");
    expect(html).toContain("Angled shot corrected");
    expect(html).toContain("2 AI derived");
    expect(html).toContain("Engine: Line-Grid + Occlusion OpenCV v6");
  });

  it("renders SegFormer-B0 engine badge and dashed Occluded guess boxes when inferred behind foliage", () => {
    const html = renderToStaticMarkup(
      createElement(PhotoDetectionOverlay, {
        imageUrl: "/sample.png",
        input: {
          id: "inp_2",
          project_id: "proj_1",
          kind: "photo",
          view: "front",
          original_filename: "occluded.png",
          mime_type: "image/png",
          file_format: "png",
          size_bytes: 12000,
          status: "analyzed",
          error: null,
          created_at: new Date().toISOString(),
          analysis: {
            method: "segformer_b0_line_grid_v6",
            summary: "1 opening + 1 occluded bay",
            findings: {
              analysis_engine: "segformer_b0_line_grid_v6",
              overlay_boxes: [
                { id: "pb_1", x: 0.2, y: 0.25, w: 0.14, h: 0.16, type: "window", floor: 1, provenance: "IMAGE_DERIVED" },
                { id: "pb_2", x: 0.65, y: 0.25, w: 0.14, h: 0.16, type: "window", floor: 1, provenance: "IMAGE_DERIVED", occluded_inferred: true },
              ],
            },
          },
        },
      }),
    );
    expect(html).toContain("Engine: SegFormer-B0 + Line Grid");
    expect(html).toContain('data-occluded-inferred="true"');
    expect(html).toContain("Occluded guess");
    expect(html).toContain("border-dashed");
  });

  it("updates normalized box fractions on drag, renders Tell me one real size panel, confidence tiers, and depth guard", () => {
    const moved = applyPhotoBoxDrag(
      { id: "pb_1", x: 0.2, y: 0.25, w: 0.14, h: 0.16, type: "window", floor: 1, provenance: "IMAGE_DERIVED" },
      0.1,
      -0.05,
      { kind: "move" },
    );
    expect(moved.x).toBe(0.3);
    expect(moved.y).toBe(0.2);
    expect(moved.provenance).toBe("USER_ENTERED");

    const htmlLow = renderToStaticMarkup(
      createElement(PhotoDetectionOverlay, {
        imageUrl: "/sample.png",
        onUploadSidePhoto: () => {},
        onEnterDepth: () => {},
        input: {
          id: "inp_3",
          project_id: "proj_1",
          kind: "photo",
          view: "front",
          original_filename: "door.png",
          mime_type: "image/png",
          file_format: "png",
          size_bytes: 12000,
          status: "analyzed",
          error: null,
          created_at: new Date().toISOString(),
          analysis: {
            method: "opencv_photo_v6",
            summary: "Door assumed",
            findings: {
              confidence_score: 0.35,
              dimensions: {
                width_m: 8.8,
                height_m: 6.4,
                floors: 2,
                floor_height_m: 3.2,
                scale_source: "assumed_standard_door",
                confidence: 0.35,
                error_hint_percent: 10,
                depth_m: null,
                depth_note: "needs side photo or floor plan",
              },
              overlay_boxes: [
                { id: "pb_1", x: 0.45, y: 0.55, w: 0.12, h: 0.28, type: "door", floor: 0, provenance: "IMAGE_DERIVED" },
              ],
            },
          },
        },
      }),
    );
    expect(htmlLow).toContain("Confidence: Low · about ±10%");
    expect(htmlLow).toContain("Assumed from a standard 2.1 m door. Enter a real size for exact numbers.");
    expect(htmlLow).toContain("Tell me one real size");
    expect(htmlLow).toContain("Depth (front to back): not available from this photo");
    expect(htmlLow).toContain("Upload side photo");
    expect(htmlLow).toContain("Enter depth");
  });
});
