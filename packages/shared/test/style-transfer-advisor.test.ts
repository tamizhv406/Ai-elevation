import { describe, expect, it } from "vitest";
import {
  advisorScoreTone,
  applyCopilotDiscard,
  applyCopilotKeep,
  createDesignHistory,
  neutralDesign,
  redoDesignHistory,
  sortAdvisorRecommendations,
  styleTransferToPreviewProposal,
  undoDesignHistory,
  type AdvisorRecommendation,
  type StyleTransferResponse,
} from "../src";

describe("Style DNA preview state & Facade Advisor helpers", () => {
  it("adapts StyleTransferResponse cleanly to live 1-step Undo / Discard preview transitions", () => {
    const base = neutralDesign();
    const history = createDesignHistory(base);

    const dnaResponse: StyleTransferResponse = {
      extracted_palette: ["#EEE8DA", "#8E582C", "#30343A"],
      inferred_style: "tropical",
      matched_materials: [
        { zone: "walls_primary", material_id: "paint_warm_white", label: "Warm White Emulsion", hex: "#F4F1EA" },
        { zone: "accent", material_id: "wood_teak", label: "Teak", hex: "#8B5A2B" },
      ],
      proposed_design: {
        ...base,
        style: "tropical",
        zones: { ...base.zones, walls_primary: "paint_warm_white", accent: "wood_teak" },
      },
      lighting_mood: "golden_hour",
      summary: "Extracted 3-colour Tropical Style DNA (balanced blend, 2 updates).",
      changes: [{ category: "style", description: "Style → Tropical", facade: null }],
      warnings: [],
      engine: "style_dna_local_v1",
    };

    const preview = styleTransferToPreviewProposal(dnaResponse);
    expect(preview.source).toBe("style_transfer");
    expect(preview.extracted_palette).toEqual(["#EEE8DA", "#8E582C", "#30343A"]);

    // Discard leaves history untouched
    const discarded = applyCopilotDiscard(history);
    expect(discarded.past).toHaveLength(0);
    expect(discarded.present.style).toBe("neutral");

    // Keep commits cleanly as 1 Undo step and supports Ctrl+Z -> Ctrl+Y
    const kept = applyCopilotKeep(history, preview);
    expect(kept.past).toHaveLength(1);
    expect(kept.present.style).toBe("tropical");

    const undone = undoDesignHistory(kept);
    expect(undone.present.style).toBe("neutral");
    const redone = redoDesignHistory(undone);
    expect(redone.present.style).toBe("tropical");
  });

  it("maps advisor KPI scores to semantic tones and prioritizes warnings first", () => {
    expect(advisorScoreTone(85)).toBe("success");
    expect(advisorScoreTone(62)).toBe("warning");
    expect(advisorScoreTone(38)).toBe("danger");

    const unsorted: AdvisorRecommendation[] = [
      { id: "i1", severity: "info", title: "Parapet", reason: "Info", quick_fix_prompt: null },
      { id: "w1", severity: "warning", title: "West glare", reason: "Hot sun", quick_fix_prompt: "Add chajja" },
      { id: "t1", severity: "tip", title: "Sconces", reason: "Evening glow", quick_fix_prompt: "Add sconces" },
    ];
    const sorted = sortAdvisorRecommendations(unsorted);
    expect(sorted.map((r) => r.severity)).toEqual(["warning", "tip", "info"]);
  });
});
