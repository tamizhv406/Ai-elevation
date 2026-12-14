import { neutralDesign } from "@aes/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { COPILOT_QUICK_CHIPS, CopilotBar, type CopilotPreviewBanner } from "./copilot-bar";

describe("CopilotBar", () => {
  it("renders prompt input, disabled Generate for short prompts, scope/budget toggles, and quick chips", () => {
    const html = renderToStaticMarkup(
      <CopilotBar
        prompt="hi"
        onPromptChange={vi.fn()}
        scope="front"
        onScopeChange={vi.fn()}
        budgetTier="standard"
        onBudgetTierChange={vi.fn()}
        loading={false}
        recentPrompts={["Modern travertine facade"]}
        preview={null}
        onGenerate={vi.fn()}
        onOpenStyleTransfer={vi.fn()}
        onCompareChange={vi.fn()}
        onKeep={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );

    expect(html).toContain('data-testid="ai-copilot-bar"');
    expect(html).toContain('aria-label="AI Design Copilot prompt"');
    expect(html).toContain('aria-label="Recent prompts"');
    expect(html).toContain("Match Reference Photo");
    expect(html).toContain('aria-label="Copilot scope: Front" aria-pressed="true"');
    expect(html).toContain('aria-label="Copilot scope: All Facades" aria-pressed="false"');
    for (const chip of COPILOT_QUICK_CHIPS) {
      expect(html).toContain(chip.label.replace(/&/g, "&amp;"));
    }
    expect(html).not.toContain('data-testid="ai-proposal-card"');
  });

  it("renders loading label and active proposal preview with Style DNA swatches, changes, and warnings", () => {
    const preview: CopilotPreviewBanner = {
      comparingBefore: true,
      proposal: {
        proposed_design: neutralDesign(),
        lighting_mood: "dusk",
        summary: "Applied warm teak louvers and travertine stone cladding.",
        changes: [{ category: "elements", description: "Added teak vertical fins on front facade", facade: "front" }],
        warnings: ["Verify balcony clearance near upper window"],
        engine: "llm_assisted_v1",
        source: "style_transfer",
        extracted_palette: ["#D8C7AE", "#A67C52"],
        matched_materials: [{ zone: "accent", material_id: "m1", label: "Teak Wood", hex: "#8B5E34" }],
      },
    };

    const html = renderToStaticMarkup(
      <CopilotBar
        prompt="Kerala tropical with teak louvers"
        onPromptChange={vi.fn()}
        scope="all"
        onScopeChange={vi.fn()}
        budgetTier="luxury"
        onBudgetTierChange={vi.fn()}
        loading
        recentPrompts={[]}
        preview={preview}
        onGenerate={vi.fn()}
        onCompareChange={vi.fn()}
        onKeep={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );

    expect(html).toContain("Designing facade...");
    expect(html).toContain('data-testid="ai-proposal-card"');
    expect(html).toContain("Style DNA");
    expect(html).toContain("Showing Before");
    expect(html).toContain("Applied warm teak louvers and travertine stone cladding.");
    expect(html).toContain('data-testid="style-dna-swatches"');
    expect(html).toContain("#D8C7AE");
    expect(html).toContain("Teak Wood");
    expect(html).toContain("Added teak vertical fins on front facade");
    expect(html).toContain("Verify balcony clearance near upper window");
    expect(html).toContain("Hold to Compare (Before)");
    expect(html).toContain("Keep Changes");
  });
});
