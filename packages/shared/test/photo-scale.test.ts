import { photoConfidenceTier, recalculatePhotoDimensions, type PhotoOverlayBox } from "../src";
import { describe, expect, it } from "vitest";

const SAMPLE_BOXES: PhotoOverlayBox[] = [
  { id: "d1", x: 0.45, y: 0.56, w: 0.1, h: 0.25, type: "door", floor: 0, provenance: "IMAGE_DERIVED" },
  { id: "w1", x: 0.2, y: 0.2, w: 0.14, h: 0.15, type: "window", floor: 1, provenance: "IMAGE_DERIVED" },
];

describe("shared photo scale and confidence helpers", () => {
  it("computes px_per_m dimensions cleanly across scale reference kinds with depth_m null", () => {
    const facadeBox = { x0_frac: 0.1, y0_frac: 0.1, x1_frac: 0.9, y1_frac: 0.9 }; // 640x512 px at 800x640
    const frontWidthDims = recalculatePhotoDimensions({
      reference: { kind: "facade_width", value_m: 10.0, source: "user" },
      facadeBox,
      boxes: SAMPLE_BOXES,
      floors: 2,
    });
    expect(frontWidthDims?.width_m).toBe(10);
    expect(frontWidthDims?.height_m).toBe(8);
    expect(frontWidthDims?.floor_height_m).toBe(4);
    expect(frontWidthDims?.error_hint_percent).toBe(5);
    expect(frontWidthDims?.depth_m).toBeNull();

    // Door height 160 px (0.25 * 640) at 2.0 m => 80 px/m -> 640 / 80 = 8.0 m facade width
    const doorDims = recalculatePhotoDimensions({
      reference: { kind: "door_height", value_m: 2.0, source: "user" },
      facadeBox,
      boxes: SAMPLE_BOXES,
      floors: 2,
    });
    expect(doorDims?.width_m).toBe(8);
    expect(doorDims?.depth_m).toBeNull();
  });

  it("classifies High, Medium, Low confidence badge thresholds", () => {
    expect(photoConfidenceTier(0.85)).toEqual({ label: "High", tone: "success" });
    expect(photoConfidenceTier(0.75)).toEqual({ label: "High", tone: "success" });
    expect(photoConfidenceTier(0.6)).toEqual({ label: "Medium", tone: "warning" });
    expect(photoConfidenceTier(0.45)).toEqual({ label: "Medium", tone: "warning" });
    expect(photoConfidenceTier(0.35)).toEqual({ label: "Low", tone: "danger" });
  });
});
