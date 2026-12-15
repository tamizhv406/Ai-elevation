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

  it("renders editable 'I understood' chips, clarifying question, and AI Intent badge when LLM parsed intent is provided", () => {
    const html = renderToStaticMarkup(
      <CopilotBar
        prompt="balcony venaam, white colour nalla irukkum"
        onPromptChange={vi.fn()}
        scope="front"
        onScopeChange={vi.fn()}
        budgetTier="standard"
        onBudgetTierChange={vi.fn()}
        loading={false}
        recentPrompts={[]}
        preview={null}
        parsedIntentState={{
          source: "llm",
          intent: {
            style: "modern_minimal",
            colour_mood: "light",
            materials: { wall: "white_plaster" },
            balcony_style: null,
            budget_tier: "medium",
            add_elements: [{ symbol_id: "wall_sconce", facade: "front", zone: "entrance" }],
            remove_element_types: ["balcony_railing"],
            notes: "Clean white facade without balcony",
            clarifying_question: "Which exterior finish tone do you prefer?",
            language_detected: "tanglish",
          },
        }}
        onGenerate={vi.fn()}
        onParseIntent={vi.fn()}
        onGenerateWithIntent={vi.fn()}
        onCompareChange={vi.fn()}
        onKeep={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );

    expect(html).toContain('data-testid="ai-understood-card"');
    expect(html).toContain("I understood:");
    expect(html).toContain("AI Intent");
    expect(html).toContain("Tanglish");
    expect(html).toContain('data-testid="intent-chips"');
    expect(html).toContain("Style: modern minimal");
    expect(html).toContain("Mood: light");
    expect(html).toContain("+ wall sconce (front)");
    expect(html).toContain("− balcony railing");
    expect(html).toContain("Generate proposal");
    expect(html).toContain('data-testid="ai-clarifying-question"');
    expect(html).toContain("Which exterior finish tone do you prefer?");
    expect(html).toContain("White minimalist");
  });

  it("renders Studio AI Instant source badge when intent_source is rules", () => {
    const html = renderToStaticMarkup(
      <CopilotBar
        prompt="white minimalist facade"
        onPromptChange={vi.fn()}
        scope="front"
        onScopeChange={vi.fn()}
        budgetTier="standard"
        onBudgetTierChange={vi.fn()}
        loading={false}
        recentPrompts={[]}
        preview={null}
        parsedIntentState={{
          source: "rules",
          intent: {
            style: "modern_minimal",
            colour_mood: "light",
            materials: {},
            balcony_style: null,
            budget_tier: null,
            add_elements: [],
            remove_element_types: [],
            notes: "",
            clarifying_question: null,
            language_detected: "en",
          },
        }}
        onGenerate={vi.fn()}
        onCompareChange={vi.fn()}
        onKeep={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );

    expect(html).toContain('data-testid="ai-understood-card"');
    expect(html).toContain("Studio AI · Instant");
    expect(html).not.toContain("AI Intent");
  });
});
