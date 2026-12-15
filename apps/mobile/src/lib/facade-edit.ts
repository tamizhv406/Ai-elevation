import type { DesignElement, ElementType, Facade, StructureGeometry, SymbolSpec } from "@aes/shared";

export interface FacadeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FacadeOpeningBox extends FacadeRect {
  type: string;
  floor: number;
  facade: Facade;
}

export interface FacadeEditContext {
  facade: Facade;
  width: number;
  height: number;
  plinthHeight: number;
  floors: { index: number; height: number }[];
  openings: FacadeOpeningBox[];
}

export interface EditResult {
  element: DesignElement;
  ok: boolean;
  reason?: string;
}

const FALLBACK_MIN_BOUNDS: Partial<Record<ElementType, { width: number; height: number }>> = {
  vertical_fins: { width: 0.25, height: 0.25 },
  horizontal_louvers: { width: 0.25, height: 0.25 },
  jaali_screen: { width: 0.25, height: 0.25 },
  cnc_screen: { width: 0.25, height: 0.25 },
  sloped_chajja: { width: 0.25, height: 0.25 },
  pergola: { width: 0.5, height: 0.5 },
  frame_box: { width: 0.3, height: 0.3 },
  arched_portal: { width: 0.6, height: 0.8 },
  band: { width: 0.25, height: 0.2 },
  cornice: { width: 0.4, height: 0.2 },
  cladding_panel: { width: 0.25, height: 0.25 },
  feature_wall: { width: 0.25, height: 0.25 },
  pilaster: { width: 0.25, height: 0.25 },
  corner_pilaster: { width: 0.25, height: 0.5 },
  green_wall: { width: 0.35, height: 0.35 },
  exterior_light: { width: 0.2, height: 0.2 },
  wall_sconce: { width: 0.2, height: 0.2 },
  nameplate_plaque: { width: 0.2, height: 0.2 },
  canopy: { width: 0.4, height: 0.2 },
  parapet_decor: { width: 0.4, height: 0.25 },
  planter_box: { width: 0.25, height: 0.25 },
  balcony_planter_greens: { width: 0.4, height: 0.28 },
  compound_wall_gate: { width: 1.8, height: 0.9 },
  parking_pergola: { width: 1.8, height: 2.0 },
  rooftop_solar_array: { width: 1.0, height: 0.4 },
  water_tank_screen: { width: 0.8, height: 0.7 },
  ac_louver_screen: { width: 0.6, height: 0.45 },
  gate_pillar_lamp: { width: 0.28, height: 0.35 },
};

let sharedSpecs: readonly SymbolSpec[] | null = null;
let sharedMinBounds: ((t: ElementType) => { width: number; height: number }) | null = null;

/** Inject canonical SYMBOL_SPECS and minElementBounds from @aes/shared at app startup. */
export function registerSharedSymbolCatalog(
  specs: readonly SymbolSpec[],
  minBoundsFn: (t: ElementType) => { width: number; height: number },
): void {
  sharedSpecs = specs;
  sharedMinBounds = minBoundsFn;
}

function getMinBounds(type: ElementType): { width: number; height: number } {
  if (sharedMinBounds) return sharedMinBounds(type);
  return FALLBACK_MIN_BOUNDS[type] ?? { width: 0.25, height: 0.25 };
}

function resolveSpec(symbolId: string): SymbolSpec | null {
  if (sharedSpecs) {
    return sharedSpecs.find((s) => s.id === symbolId || s.type === symbolId) ?? null;
  }
  return null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function facadeContextFromGeometry(g: StructureGeometry, facade: Facade): FacadeEditContext {
  const width = facade === "front" || facade === "rear" ? g.width : g.depth;
  let totalH = g.plinth_height;
  const bases: Record<number, number> = {};
  for (const fl of g.floors) {
    bases[fl.index] = totalH;
    totalH += fl.height;
  }
  const openings: FacadeOpeningBox[] = g.openings
    .filter((o) => o.facade === facade)
    .map((o) => ({
      x: o.x,
      y: (bases[o.floor] ?? g.plinth_height) + o.sill,
      width: o.width,
      height: o.height,
      type: o.type,
      floor: o.floor,
      facade: o.facade,
    }));
  return {
    facade,
    width,
    height: totalH,
    plinthHeight: g.plinth_height,
    floors: g.floors.map((f) => ({ index: f.index, height: f.height })),
    openings,
  };
}

export function snapToGrid(value: number, step = 0.05): number {
  if (!(step > 0)) return r3(value);
  return r3(Math.round(value / step) * step);
}

export function isOverlapping(a: FacadeRect, b: FacadeRect, eps = 1e-4): boolean {
  return (
    a.x < b.x + b.width - eps &&
    a.x + a.width > b.x + eps &&
    a.y < b.y + b.height - eps &&
    a.y + a.height > b.y + eps
  );
}

export function clampToFacade(el: DesignElement, facade: FacadeEditContext): EditResult {
  const minB = getMinBounds(el.type);
  const w = r3(Math.max(minB.width, Math.min(facade.width, el.width)));
  const h = r3(Math.max(minB.height, Math.min(facade.height + 1.5, el.height)));
  const x = r3(Math.max(0, Math.min(Math.max(0, facade.width - w), el.x)));
  const y = r3(Math.max(0, Math.min(Math.max(0, facade.height + 1.5 - h), el.y)));
  const clamped: DesignElement = { ...el, x, y, width: w, height: h };
  const changed = Math.abs(x - el.x) > 1e-4 || Math.abs(y - el.y) > 1e-4 || Math.abs(w - el.width) > 1e-4 || Math.abs(h - el.height) > 1e-4;
  return changed ? { element: clamped, ok: true, reason: "Clamped inside facade bounds" } : { element: clamped, ok: true };
}

function validatePlacement(
  candidate: DesignElement,
  facade: FacadeEditContext,
  others: readonly DesignElement[],
): string | null {
  if (candidate.x < -1e-4 || candidate.x + candidate.width > facade.width + 1e-4) {
    return `Cannot move outside ${facade.facade} facade width (${facade.width.toFixed(2)} m)`;
  }
  const maxY = facade.height + 1.5;
  if (candidate.y < -1e-4 || candidate.y + candidate.height > maxY + 1e-4) {
    return `Cannot move outside facade height (${maxY.toFixed(2)} m)`;
  }
  const allowOpeningOverlap =
    candidate.type === "frame_box" ||
    candidate.type === "arched_portal" ||
    candidate.type === "canopy" ||
    candidate.type === "sloped_chajja" ||
    candidate.type === "cornice" ||
    candidate.type === "band";
  if (!allowOpeningOverlap) {
    for (const op of facade.openings) {
      if (isOverlapping(candidate, op)) {
        return `Cannot overlap the ${op.type}`;
      }
    }
  }
  for (const other of others) {
    if (other.id === candidate.id || other.facade !== candidate.facade || other.visible === false) continue;
    if (other.locked && isOverlapping(candidate, other)) {
      return "Cannot overlap a locked element";
    }
  }
  return null;
}

export function nudgeElement(
  el: DesignElement,
  dxMetres: number,
  dyMetres: number,
  facade: FacadeEditContext,
  others: readonly DesignElement[],
): EditResult {
  if (el.locked) {
    return { element: el, ok: false, reason: "Element is locked — unlock to move" };
  }
  const candidate: DesignElement = {
    ...el,
    x: r3(el.x + dxMetres),
    y: r3(el.y + dyMetres),
  };
  const err = validatePlacement(candidate, facade, others);
  if (err) {
    return { element: el, ok: false, reason: err };
  }
  return { element: candidate, ok: true };
}

export function resizeElement(
  el: DesignElement,
  dw: number,
  dh: number,
  facade: FacadeEditContext,
  others: readonly DesignElement[],
): EditResult {
  if (el.locked) {
    return { element: el, ok: false, reason: "Element is locked — unlock to resize" };
  }
  const minB = getMinBounds(el.type);
  const nextW = r3(el.width + dw);
  const nextH = r3(el.height + dh);
  if (nextW < minB.width - 1e-4 || nextH < minB.height - 1e-4) {
    return {
      element: el,
      ok: false,
      reason: `Minimum size is ${minB.width.toFixed(2)} m × ${minB.height.toFixed(2)} m`,
    };
  }
  const candidate: DesignElement = { ...el, width: nextW, height: nextH };
  const err = validatePlacement(candidate, facade, others);
  if (err) {
    return { element: el, ok: false, reason: err };
  }
  return { element: candidate, ok: true };
}

let dupSeq = 0;

export function duplicateElement(el: DesignElement, offset = 0.25): EditResult {
  dupSeq += 1;
  const copy: DesignElement = {
    ...el,
    id: `${el.id}_copy_${Date.now().toString(36)}_${dupSeq}`,
    x: r3(el.x + offset),
    locked: false,
  };
  return { element: copy, ok: true };
}

export function changeVariant(el: DesignElement, symbolId: string): EditResult {
  const spec = resolveSpec(symbolId);
  const nextType = (spec?.type ?? (symbolId as ElementType));
  const minB = spec?.minSize ?? getMinBounds(nextType);
  const next: DesignElement = {
    ...el,
    type: nextType,
    width: r3(Math.max(minB.width, el.width)),
    height: r3(Math.max(minB.height, el.height)),
    material: spec?.defaultMaterial ?? el.material,
    variant: spec?.preset?.variant ?? spec?.id ?? el.variant,
    count: spec?.preset?.count ?? el.count,
    spacing_m: spec?.preset?.spacing_m ?? el.spacing_m,
  };
  return { element: next, ok: true };
}

export function findFreeSlot(
  symbolId: string,
  facade: FacadeEditContext,
  existingElements: readonly DesignElement[],
  openings?: readonly FacadeOpeningBox[],
): DesignElement {
  const spec = resolveSpec(symbolId);
  const elType = spec?.type ?? (symbolId as ElementType);
  const minB = spec?.minSize ?? getMinBounds(elType);
  const w = r3(Math.min(Math.max(minB.width, spec?.defaultSize.width ?? 1.0), Math.max(minB.width, facade.width - 0.2)));
  const h = r3(Math.min(Math.max(minB.height, spec?.defaultSize.height ?? 1.2), Math.max(minB.height, facade.height - 0.2)));
  const d = spec?.defaultSize.depth ?? 0.16;
  const opens = openings ?? facade.openings;
  const ctx: FacadeEditContext = { ...facade, openings: [...opens] };

  dupSeq += 1;
  const id = `el_mob_${Date.now().toString(36)}_${dupSeq}`;
  const baseEl: DesignElement = {
    id,
    type: elType,
    facade: facade.facade,
    x: 0.2,
    y: facade.plinthHeight + 0.1,
    width: w,
    height: h,
    depth: d,
    material: spec?.defaultMaterial ?? "wood_teak",
    visible: true,
    locked: false,
    floor: 0,
    ...(spec?.preset ?? {}),
  };

  const step = 0.2;
  const maxX = Math.max(0, facade.width - w);
  const floorYs = facade.floors.length
    ? facade.floors.map((fl) => {
        let fy = facade.plinthHeight;
        for (let i = 0; i < fl.index; i++) fy += facade.floors[i]?.height ?? 3.0;
        return r3(fy + 0.1);
      })
    : [r3(facade.plinthHeight + 0.1)];

  for (let fi = 0; fi < floorYs.length; fi++) {
    const cy = Math.min(floorYs[fi], Math.max(0, facade.height - h));
    for (let cx = 0.15; cx <= maxX + 1e-4; cx = r3(cx + step)) {
      const cand: DesignElement = { ...baseEl, x: r3(Math.min(maxX, cx)), y: r3(cy), floor: fi };
      if (validatePlacement(cand, ctx, existingElements) === null) {
        const overlapsExisting = existingElements.some(
          (o) => o.facade === facade.facade && o.visible !== false && isOverlapping(cand, o),
        );
        if (!overlapsExisting) return cand;
      }
    }
  }
  return clampToFacade(baseEl, ctx).element;
}
