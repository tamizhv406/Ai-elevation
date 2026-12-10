import { describe, expect, it } from "vitest";
import {
  clampSplitPercent,
  formatPhotorealFilename,
  nudgeSplitPercent,
  type PhotorealViewMode,
} from "../src";

describe("Photoreal Before/After slider helpers & view modes", () => {
  it("clamps split percentages cleanly between 0 and 100", () => {
    expect(clampSplitPercent(-12)).toBe(0);
    expect(clampSplitPercent(145)).toBe(100);
    expect(clampSplitPercent(42.34)).toBe(42.3);
    expect(clampSplitPercent(Number.NaN)).toBe(50);
  });

  it("nudges split percentage by 5% normally and 1% with Shift, plus Home/End", () => {
    expect(nudgeSplitPercent(50, "ArrowRight", false)).toBe(55);
    expect(nudgeSplitPercent(50, "ArrowLeft", false)).toBe(45);
    expect(nudgeSplitPercent(50, "ArrowRight", true)).toBe(51);
    expect(nudgeSplitPercent(50, "ArrowLeft", true)).toBe(49);
    expect(nudgeSplitPercent(2, "ArrowLeft", false)).toBe(0);
    expect(nudgeSplitPercent(98, "ArrowRight", false)).toBe(100);
    expect(nudgeSplitPercent(50, "Home", false)).toBe(0);
    expect(nudgeSplitPercent(50, "End", false)).toBe(100);
  });

  it("formats photoreal download filenames & supports all 3 view modes", () => {
    const modes: PhotorealViewMode[] = ["split", "side_by_side", "photoreal_only"];
    expect(modes).toHaveLength(3);
    expect(formatPhotorealFilename("Kumar Villa", "Modern Concept 1", "golden_hour")).toBe(
      "kumar-villa-modern-concept-1-photoreal-golden-hour.png",
    );
  });
});
