import type { PhotoDimensionsPayload, PhotoFacadeBox, PhotoOverlayBox, ScaleReference } from "./types";

export type ConfidenceTier = "High" | "Medium" | "Low";

export function photoConfidenceTier(confidence: number): {
  label: ConfidenceTier;
  tone: "success" | "warning" | "danger";
} {
  if (confidence >= 0.75) return { label: "High", tone: "success" };
  if (confidence >= 0.45) return { label: "Medium", tone: "warning" };
  return { label: "Low", tone: "danger" };
}

export function recalculatePhotoDimensions({
  reference,
  facadeBox,
  boxes,
  floors,
  imageWidth = 800,
  imageHeight = 640,
  hasTiltOrBlur = false,
}: {
  reference: ScaleReference;
  facadeBox: PhotoFacadeBox;
  boxes: PhotoOverlayBox[];
  floors: number;
  imageWidth?: number;
  imageHeight?: number;
  hasTiltOrBlur?: boolean;
}): PhotoDimensionsPayload | null {
  if (!Number.isFinite(reference.value_m) || reference.value_m <= 0 || reference.value_m >= 100) {
    return null;
  }
  const iw = Math.max(100, imageWidth);
  const ih = Math.max(100, imageHeight);
  const facadeW = Math.max(2, (facadeBox.x1_frac - facadeBox.x0_frac) * iw);
  const facadeH = Math.max(2, (facadeBox.y1_frac - facadeBox.y0_frac) * ih);
  const safeFloors = Math.max(1, Math.round(floors));
  const floorBandPx = facadeH / safeFloors;
  const door = boxes.find((b) => b.type === "door");
  const doorPx = door ? Math.max(2, door.h * ih) : null;

  let pxPerM: number | null = null;
  if (reference.kind === "facade_width") pxPerM = facadeW / reference.value_m;
  else if (reference.kind === "building_height") pxPerM = facadeH / reference.value_m;
  else if (reference.kind === "door_height" && doorPx) pxPerM = doorPx / reference.value_m;
  else if (reference.kind === "floor_height") pxPerM = floorBandPx / reference.value_m;

  if (!pxPerM || pxPerM <= 0) return null;

  const isUser = reference.source === "user";
  const errorHint = isUser ? (hasTiltOrBlur ? 15 : 5) : hasTiltOrBlur ? 20 : 10;
  let conf = isUser ? 0.85 : 0.4;
  if (hasTiltOrBlur) conf = Math.max(0.05, conf - 0.2);
  if (!isUser) conf = Math.min(0.4, conf);

  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    width_m: r2(facadeW / pxPerM),
    height_m: r2(facadeH / pxPerM),
    floors: safeFloors,
    floor_height_m: r2(floorBandPx / pxPerM),
    scale_source: reference.source,
    scale_kind: reference.kind,
    scale_value_m: Math.round(reference.value_m * 1000) / 1000,
    provenance: isUser ? "measured" : "inferred",
    confidence: Math.round(conf * 100) / 100,
    error_hint_percent: errorHint,
    depth_m: null,
    depth_note: "needs side photo or floor plan",
    note: isUser ? null : "scale assumed from a standard 2.1 m door",
  };
}
