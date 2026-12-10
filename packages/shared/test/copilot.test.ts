import { describe, expect, it } from "vitest";
import {
  applyCopilotDiscard,
  applyCopilotKeep,
  createDesignHistory,
  neutralDesign,
  pushRecentCopilotPrompt,
  redoDesignHistory,
  undoDesignHistory,
  type CopilotResponse,
} from "../src";

describe("AI Design Copilot preview, keep/discard & prompt history transitions", () => {
  it("commits AI proposal in 1 single atomic Undo/Redo step on Keep Changes and leaves history untouched on Discard", () => {
    const baseline = neutralDesign();
    const history = createDesignHistory(baseline);

    const proposed = {
      ...neutralDesign(),
      style: "tropical",
      balcony_style: "glass" as const,
      zones: { ...neutralDesign().zones, walls_primary: "texture_sand_finish", accent: "wood_teak" },
      elements: [
        {
          id: "ai_1",
          type: "vertical_fins" as const,
          facade: "front" as const,
          x: 1.0,
          width: 1.5,
          y: 0.45,
          height: 2.5,
          depth: 0.28,
          material: "wood_teak",
          visible: true,
        },
      ],
    };

    const proposal: CopilotResponse = {
      proposed_design: proposed,
      lighting_mood: "dusk",
      summary: "Applied Kerala Tropical direction.",
      changes: [{ category: "style", description: "Style → Tropical", facade: null }],
      warnings: [],
      engine: "deterministic_architectural_v1",
    };

    // Discard leaves history completely unchanged
    const discarded = applyCopilotDiscard(history);
    expect(discarded.past).toHaveLength(0);
    expect(discarded.future).toHaveLength(0);
    expect(discarded.present.style).toBe("neutral");

    // Keep Changes commits 1 single atomic Undo step
    const kept = applyCopilotKeep(history, proposal);
    expect(kept.past).toHaveLength(1);
    expect(kept.present.style).toBe("tropical");
    expect(kept.present.elements).toHaveLength(1);

    // Ctrl+Z (1 step Undo) reverts cleanly to baseline
    const undone = undoDesignHistory(kept);
    expect(undone.present.style).toBe("neutral");
    expect(undone.present.elements).toHaveLength(0);

    // Redo restores the AI proposal
    const redone = redoDesignHistory(undone);
    expect(redone.present.style).toBe("tropical");
    expect(redone.present.elements[0]?.id).toBe("ai_1");
  });

  it("maintains deduplicated recent prompts capped at 5 items", () => {
    let list: string[] = [];
    for (const p of ["p1", "p2", "p3", "p4", "p5", "p6", "p2"]) {
      list = pushRecentCopilotPrompt(list, p);
    }
    expect(list).toEqual(["p2", "p6", "p5", "p4", "p3"]);
  });
});
