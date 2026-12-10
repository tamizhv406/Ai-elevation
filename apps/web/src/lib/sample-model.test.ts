import { buildScene, checkDesign } from "@aes/shared";
import { describe, expect, it } from "vitest";
import { SAMPLE_DESIGN, SAMPLE_GEOMETRY } from "./sample-model";

describe("Material Studio sample model", () => {
  it("respects its own structure (no element over an opening)", () => {
    expect(checkDesign(SAMPLE_GEOMETRY, SAMPLE_DESIGN)).toEqual([]);
  });

  it("builds a renderable scene", () => {
    const scene = buildScene(SAMPLE_GEOMETRY, SAMPLE_DESIGN);
    expect(scene.parts.length).toBeGreaterThan(20);
  });
});
