// Multi-format 3D & 2D CAD Exporters: Wavefront OBJ, Binary STL, AutoCAD DXF, and 2D Orthographic Elevation/Section SVG.
import {
  buildScene,
  facadeLength,
  floorBase,
  neutralDesign,
  resolveSiteBounds,
  structureToHomeScene,
  wallHeight,
  type ElevationDesign,
  type Facade,
  type HomeScene,
  type Material,
  type StructureGeometry,
} from "@aes/shared";
import { OBJExporter } from "three/examples/jsm/exporters/OBJExporter.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import { cloneForExport, type GlbExportMode } from "./glb-exporter";
import { buildHomeThreeScene, lookup } from "./scene-builder";

export type CadView = Facade | "top" | "section";
export type DxfView = CadView | "3d";

export interface CadExportOpts {
  homeScene?: HomeScene;
  geometry: StructureGeometry;
  design: ElevationDesign;
  materials: Material[];
  mode?: GlbExportMode;
  includeHidden?: boolean;
  projectName?: string;
  elevationName?: string;
  versionNumber?: number | null;
}

export interface ObjExportResult {
  blob: Blob;
  filename: string;
  content: string;
  byteLength: number;
  vertexCount: number;
}

export interface StlExportResult {
  blob: Blob;
  filename: string;
  buffer: ArrayBuffer;
  byteLength: number;
}

export interface DxfExportResult {
  blob: Blob;
  filename: string;
  content: string;
  byteLength: number;
  entityCount: number;
}

export interface SvgExportResult {
  blob: Blob;
  filename: string;
  content: string;
  byteLength: number;
  view: CadView;
}

function slugPart(raw: string | undefined | null, fallback: string, maxLen = 48): string {
  const slug = (raw || fallback)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen);
  return slug || fallback;
}

export function buildCadFilename(
  projectName?: string,
  versionNumber?: number | null,
  suffix = "combined",
  ext = "obj",
  elevationName?: string,
): string {
  const projSlug = slugPart(projectName, elevationName ? "project" : "elevation-studio-building", 60);
  const elevSlug = elevationName ? `-${slugPart(elevationName, "elevation", 40)}` : "";
  const ver = typeof versionNumber === "number" ? `-v${versionNumber}` : "";
  return `${projSlug}${elevSlug}${ver}-${suffix}.${ext}`;
}

function buildPreparedExportRoot(opts: CadExportOpts) {
  const mode: GlbExportMode = opts.mode ?? "combined";
  const includeDecoration = mode === "combined";
  const includeHidden = Boolean(opts.includeHidden);
  const designForBuild = includeDecoration ? opts.design : neutralDesign();
  const homeScene =
    opts.homeScene ??
    structureToHomeScene(
      opts.geometry,
      {
        projectName: opts.projectName,
        versionNumber: opts.versionNumber ?? undefined,
      },
      includeDecoration ? designForBuild : null,
    );
  const built = buildHomeThreeScene(homeScene, opts.geometry, designForBuild, lookup(opts.materials), {
    includeHidden,
  });
  const cloned = cloneForExport(built.group, { homeScene, includeHidden });
  if (!includeDecoration) {
    const decor = cloned.root.getObjectByName("ElevationDesign");
    if (decor) cloned.root.remove(decor);
  }
  return {
    root: cloned.root,
    homeScene,
    mode,
    cleanup: () => {
      cloned.cleanup();
      built.dispose();
    },
  };
}

/** Export the 3D building + elevation design as Wavefront OBJ text. */
export function exportElevationToObj(opts: CadExportOpts): ObjExportResult {
  const prep = buildPreparedExportRoot(opts);
  try {
    const exporter = new OBJExporter();
    const content = exporter.parse(prep.root);
    const vertexCount = (content.match(/^v /gm) ?? []).length;
    if (vertexCount === 0) {
      throw new Error("Exported OBJ contains no 3D vertices");
    }
    const filename = buildCadFilename(
      opts.projectName ?? prep.homeScene.project.project_name,
      opts.versionNumber ?? prep.homeScene.project.version_number,
      prep.mode,
      "obj",
      opts.elevationName,
    );
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    return { blob, filename, content, byteLength: blob.size, vertexCount };
  } finally {
    prep.cleanup();
  }
}

/** Export the 3D building + elevation design as a binary STL mesh. */
export function exportElevationToStl(opts: CadExportOpts): StlExportResult {
  const prep = buildPreparedExportRoot(opts);
  try {
    const exporter = new STLExporter();
    const parsed = exporter.parse(prep.root, { binary: true });
    const buffer: ArrayBuffer =
      parsed instanceof DataView
        ? (parsed.buffer as ArrayBuffer).slice(parsed.byteOffset, parsed.byteOffset + parsed.byteLength)
        : new TextEncoder().encode(String(parsed)).buffer;
    if (buffer.byteLength <= 84) {
      throw new Error("Exported STL contains no triangles");
    }
    const filename = buildCadFilename(
      opts.projectName ?? prep.homeScene.project.project_name,
      opts.versionNumber ?? prep.homeScene.project.version_number,
      prep.mode,
      "stl",
      opts.elevationName,
    );
    const blob = new Blob([buffer], { type: "model/stl" });
    return { blob, filename, buffer, byteLength: buffer.byteLength };
  } finally {
    prep.cleanup();
  }
}

interface Line2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: "STRUCTURE" | "OPENINGS" | "DECORATION" | "SITE" | "DIMENSIONS";
  kind?: "solid" | "dashed" | "cut";
  fill?: string;
}

interface Rect2D {
  x: number;
  y: number;
  w: number;
  h: number;
  layer: Line2D["layer"];
  fill?: string;
  stroke?: string;
  dashed?: boolean;
  label?: string;
}

interface Label2D {
  x: number;
  y: number;
  text: string;
  layer: Line2D["layer"];
  anchor?: "start" | "middle" | "end";
}

interface Projected2DDrawing {
  title: string;
  widthM: number;
  heightM: number;
  originX: number;
  originY: number;
  rects: Rect2D[];
  lines: Line2D[];
  labels: Label2D[];
}

function effectiveRoofFor2D(g: StructureGeometry, design: ElevationDesign) {
  const ro = design.roof_override;
  const pc = design.parapet_config;
  const profile = ro?.profile ?? g.roof.type;
  return {
    type: profile,
    pitchDeg: profile === "flat" ? 0 : (ro?.pitch_deg ?? (g.roof.pitch_deg > 0 ? g.roof.pitch_deg : 22)),
    overhang: ro?.overhang_m ?? g.roof.overhang,
    parapetHeight: pc?.height_m ?? g.roof.parapet_height,
  };
}

function project2DView(
  geometry: StructureGeometry,
  design: ElevationDesign,
  view: CadView,
  includeHidden = false,
): Projected2DDrawing {
  const rects: Rect2D[] = [];
  const lines: Line2D[] = [];
  const labels: Label2D[] = [];
  const wh = wallHeight(geometry);
  const roof = effectiveRoofFor2D(geometry, design);
  const site = resolveSiteBounds(geometry);
  const slabH = 0.15;

  if (view === "top") {
    const W = geometry.width;
    const D = geometry.depth;
    const padW = site ? site.siteWidth : W + 4;
    const padD = site ? site.siteDepth : D + 4;
    const ox = -padW / 2;
    const oy = -padD / 2;

    if (site) {
      rects.push({
        x: -site.siteWidth / 2,
        y: -site.siteDepth / 2,
        w: site.siteWidth,
        h: site.siteDepth,
        layer: "SITE",
        dashed: true,
      });
      labels.push({
        x: 0,
        y: site.siteDepth / 2 + 0.45,
        text: `Site ${site.siteWidth.toFixed(2)} × ${site.siteDepth.toFixed(2)} m`,
        layer: "SITE",
        anchor: "middle",
      });
      if (site.frontSetback > 0.05) {
        lines.push({ x1: 0, y1: D / 2, x2: 0, y2: site.siteDepth / 2, layer: "SITE", kind: "dashed" });
        labels.push({ x: 0.2, y: (D / 2 + site.siteDepth / 2) / 2, text: `Front ${site.frontSetback.toFixed(2)}m`, layer: "DIMENSIONS", anchor: "start" });
      }
      if (site.rearSetback > 0.05) {
        lines.push({ x1: 0, y1: -D / 2, x2: 0, y2: -site.siteDepth / 2, layer: "SITE", kind: "dashed" });
        labels.push({ x: 0.2, y: -(D / 2 + site.siteDepth / 2) / 2, text: `Rear ${site.rearSetback.toFixed(2)}m`, layer: "DIMENSIONS", anchor: "start" });
      }
      if (site.leftSetback > 0.05) {
        lines.push({ x1: -W / 2, y1: 0, x2: -site.siteWidth / 2, y2: 0, layer: "SITE", kind: "dashed" });
        labels.push({ x: -(W / 2 + site.siteWidth / 2) / 2, y: 0.25, text: `L ${site.leftSetback.toFixed(2)}m`, layer: "DIMENSIONS", anchor: "middle" });
      }
      if (site.rightSetback > 0.05) {
        lines.push({ x1: W / 2, y1: 0, x2: site.siteWidth / 2, y2: 0, layer: "SITE", kind: "dashed" });
        labels.push({ x: (W / 2 + site.siteWidth / 2) / 2, y: 0.25, text: `R ${site.rightSetback.toFixed(2)}m`, layer: "DIMENSIONS", anchor: "middle" });
      }
    }

    rects.push({ x: -W / 2, y: -D / 2, w: W, h: D, layer: "STRUCTURE", fill: "#f4f1ea" });
    for (const wseg of geometry.walls ?? []) {
      lines.push({
        x1: wseg.x1 - W / 2,
        y1: wseg.z1 - D / 2,
        x2: wseg.x2 - W / 2,
        y2: wseg.z2 - D / 2,
        layer: "STRUCTURE",
      });
    }
    labels.push({ x: 0, y: 0, text: `Footprint ${W.toFixed(2)} × ${D.toFixed(2)} m`, layer: "DIMENSIONS", anchor: "middle" });
    return {
      title: "2D Site & Roof Plan",
      widthM: padW,
      heightM: padD,
      originX: ox,
      originY: oy,
      rects,
      lines,
      labels,
    };
  }

  if (view === "section") {
    const W = geometry.width;
    const wt = geometry.wall_thickness ?? 0.23;
    const rise =
      roof.type === "flat"
        ? slabH + roof.parapetHeight
        : Math.max(0.4, (geometry.depth / 2 + roof.overhang) * Math.tan((roof.pitchDeg * Math.PI) / 180));
    const totalH = wh + rise;

    // Ground datum
    lines.push({ x1: -1.5, y1: 0, x2: W + 1.5, y2: 0, layer: "SITE", kind: "dashed" });
    labels.push({ x: -1.3, y: 0.15, text: "GL 0.00 m", layer: "DIMENSIONS", anchor: "start" });

    // Plinth & foundation
    rects.push({ x: -0.17, y: 0, w: W + 0.34, h: Math.min(0.08, geometry.plinth_height || 0.08), layer: "STRUCTURE", fill: "#9ca3af" });
    if (geometry.plinth_height > 0.08) {
      rects.push({ x: -0.05, y: 0.08, w: W + 0.1, h: geometry.plinth_height - 0.08, layer: "STRUCTURE", fill: "#d1d5db" });
    }

    // Cut exterior walls + floor slabs + interior walls
    for (const fl of geometry.floors) {
      const y0 = floorBase(geometry, fl.index);
      rects.push({ x: 0, y: y0, w: wt, h: fl.height, layer: "STRUCTURE", fill: "#374151" });
      rects.push({ x: W - wt, y: y0, w: wt, h: fl.height, layer: "STRUCTURE", fill: "#374151" });
      rects.push({ x: 0, y: y0 - slabH / 2, w: W, h: slabH, layer: "STRUCTURE", fill: "#6b7280" });
      labels.push({ x: W + 0.35, y: y0, text: `FL+${fl.index} ${y0.toFixed(2)}m`, layer: "DIMENSIONS", anchor: "start" });
      lines.push({ x1: W, y1: y0, x2: W + 0.3, y2: y0, layer: "DIMENSIONS", kind: "dashed" });
    }

    const midZ = geometry.depth / 2;
    for (const wseg of geometry.walls ?? []) {
      if (wseg.kind === "exterior") continue;
      const minZ = Math.min(wseg.z1, wseg.z2);
      const maxZ = Math.max(wseg.z1, wseg.z2);
      if (midZ >= minZ - 0.1 && midZ <= maxZ + 0.1 && wseg.floor < geometry.floors.length) {
        const y0 = floorBase(geometry, wseg.floor);
        const cx = (wseg.x1 + wseg.x2) / 2;
        rects.push({
          x: Math.max(wt, Math.min(W - wt - wseg.thickness, cx - wseg.thickness / 2)),
          y: y0,
          w: wseg.thickness,
          h: wseg.height ?? geometry.floors[wseg.floor].height,
          layer: "STRUCTURE",
          fill: "#4b5563",
        });
      }
    }

    // Roof section
    if (roof.type === "flat") {
      rects.push({ x: 0, y: wh, w: W, h: slabH, layer: "STRUCTURE", fill: "#6b7280" });
      if (roof.parapetHeight > 0) {
        rects.push({ x: 0, y: wh + slabH, w: 0.15, h: roof.parapetHeight, layer: "STRUCTURE", fill: "#374151" });
        rects.push({ x: W - 0.15, y: wh + slabH, w: 0.15, h: roof.parapetHeight, layer: "STRUCTURE", fill: "#374151" });
      }
    } else {
      rects.push({ x: 0, y: wh - 0.04, w: W, h: 0.08, layer: "STRUCTURE", fill: "#6b7280" });
      lines.push({ x1: -roof.overhang, y1: wh, x2: W / 2, y2: totalH, layer: "STRUCTURE" });
      lines.push({ x1: W / 2, y1: totalH, x2: W + roof.overhang, y2: wh, layer: "STRUCTURE" });
      lines.push({ x1: -roof.overhang, y1: wh, x2: W + roof.overhang, y2: wh, layer: "STRUCTURE" });
    }

    labels.push({ x: W / 2, y: -0.6, text: `Section Width ${W.toFixed(2)} m · Height ${totalH.toFixed(2)} m`, layer: "DIMENSIONS", anchor: "middle" });
    return {
      title: "2D Cross-Section AA'",
      widthM: W,
      heightM: totalH,
      originX: 0,
      originY: 0,
      rects,
      lines,
      labels,
    };
  }

  // Orthographic Elevation (front | rear | left | right)
  const f = view;
  const L = facadeLength(geometry, f);
  const rise =
    roof.type === "flat"
      ? slabH + roof.parapetHeight
      : Math.max(0.4, (L / 2 + roof.overhang) * Math.tan((roof.pitchDeg * Math.PI) / 180));
  const totalH = wh + rise;

  // Ground line + plinth + main wall volume
  lines.push({ x1: -1.2, y1: 0, x2: L + 1.2, y2: 0, layer: "SITE", kind: "dashed" });
  rects.push({ x: -0.05, y: 0, w: L + 0.1, h: geometry.plinth_height, layer: "STRUCTURE", fill: "#d6d3cd" });
  for (const fl of geometry.floors) {
    const y0 = floorBase(geometry, fl.index);
    rects.push({ x: 0, y: y0, w: L, h: fl.height, layer: "STRUCTURE", fill: "#f7f5f0" });
    lines.push({ x1: L, y1: y0, x2: L + 0.35, y2: y0, layer: "DIMENSIONS", kind: "dashed" });
    labels.push({ x: L + 0.4, y: y0, text: `+${y0.toFixed(2)}m`, layer: "DIMENSIONS", anchor: "start" });
  }

  // Openings
  for (const op of geometry.openings) {
    if (op.facade !== f) continue;
    const y0 = floorBase(geometry, op.floor) + op.sill;
    rects.push({
      x: op.x,
      y: y0,
      w: op.width,
      h: op.height,
      layer: "OPENINGS",
      fill: op.type === "door" || op.type === "garage" ? "#cbb89d" : "#dbeafe",
    });
  }

  // Balconies & porches
  for (const b of geometry.balconies) {
    if (b.facade !== f) continue;
    const y0 = floorBase(geometry, b.floor);
    rects.push({ x: b.x, y: y0 - slabH, w: b.width, h: slabH, layer: "STRUCTURE", fill: "#9ca3af" });
    rects.push({ x: b.x, y: y0, w: b.width, h: 1.05, layer: "STRUCTURE", fill: "none" });
  }
  for (const p of geometry.porches ?? []) {
    if (p.facade !== f) continue;
    const ph = p.height ?? geometry.floors[0]?.height ?? 3.0;
    rects.push({ x: p.x, y: geometry.plinth_height, w: p.width, h: ph, layer: "STRUCTURE", dashed: true });
  }

  // Roof & parapet
  if (roof.type === "flat") {
    rects.push({ x: 0, y: wh, w: L, h: slabH, layer: "STRUCTURE", fill: "#cbd5e1" });
    if (roof.parapetHeight > 0) {
      rects.push({ x: 0, y: wh + slabH, w: L, h: roof.parapetHeight, layer: "STRUCTURE", fill: "#f4f1ea" });
    }
  } else if (roof.type === "shed") {
    lines.push({ x1: -roof.overhang, y1: wh, x2: L + roof.overhang, y2: totalH, layer: "STRUCTURE" });
    lines.push({ x1: -roof.overhang, y1: wh, x2: L + roof.overhang, y2: wh, layer: "STRUCTURE" });
  } else {
    lines.push({ x1: -roof.overhang, y1: wh, x2: L / 2, y2: totalH, layer: "STRUCTURE" });
    lines.push({ x1: L / 2, y1: totalH, x2: L + roof.overhang, y2: wh, layer: "STRUCTURE" });
    lines.push({ x1: -roof.overhang, y1: wh, x2: L + roof.overhang, y2: wh, layer: "STRUCTURE" });
  }

  // Facade decoration elements
  for (const el of design.elements) {
    if (el.facade !== f) continue;
    if (!includeHidden && el.visible === false) continue;
    rects.push({
      x: el.x,
      y: el.y,
      w: el.width,
      h: el.height,
      layer: "DECORATION",
      stroke: "#8b5a2b",
      fill: "rgba(166,124,82,0.14)",
    });
  }

  // Overall width dimension
  lines.push({ x1: 0, y1: -0.45, x2: L, y2: -0.45, layer: "DIMENSIONS" });
  labels.push({ x: L / 2, y: -0.75, text: `${f.toUpperCase()} ELEVATION · ${L.toFixed(2)} m × ${totalH.toFixed(2)} m`, layer: "DIMENSIONS", anchor: "middle" });

  return {
    title: `${f.charAt(0).toUpperCase() + f.slice(1)} Orthographic Elevation`,
    widthM: L,
    heightM: totalH,
    originX: 0,
    originY: 0,
    rects,
    lines,
    labels,
  };
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Export a 2D orthographic architectural elevation, site/roof plan, or cross-section as SVG. */
export function exportElevationToSvg(
  opts: CadExportOpts & { view?: CadView },
): SvgExportResult {
  const view: CadView = opts.view ?? "front";
  const includeDecoration = (opts.mode ?? "combined") === "combined";
  const effectiveDesign = includeDecoration ? opts.design : neutralDesign();
  const drawing = project2DView(opts.geometry, effectiveDesign, view, Boolean(opts.includeHidden));

  const pxPerM = 48;
  const padPx = 72;
  const wPx = Math.max(480, Math.round(drawing.widthM * pxPerM + padPx * 2));
  const hPx = Math.max(360, Math.round(drawing.heightM * pxPerM + padPx * 2 + 44));

  const sx = (x: number) => padPx + (x - drawing.originX) * pxPerM;
  const sy = (y: number) => hPx - padPx - 28 - (y - drawing.originY) * pxPerM;

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${wPx}" height="${hPx}" viewBox="0 0 ${wPx} ${hPx}">`);
  out.push(`<rect width="100%" height="100%" fill="#ffffff"/>`);
  out.push(`<g stroke-linecap="square" stroke-linejoin="miter">`);

  for (const r of drawing.rects) {
    const x = sx(r.x);
    const y = sy(r.y + r.h);
    const w = Math.max(1, r.w * pxPerM);
    const h = Math.max(1, r.h * pxPerM);
    const stroke = r.stroke ?? (r.layer === "SITE" ? "#8b5a2b" : r.layer === "OPENINGS" ? "#1d4ed8" : "#1f2937");
    const fill = r.fill ?? "none";
    const dash = r.dashed ? ` stroke-dasharray="6 4"` : "";
    const sw = r.layer === "STRUCTURE" ? 1.5 : 1.1;
    out.push(
      `  <rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}/>`,
    );
  }

  for (const ln of drawing.lines) {
    const stroke =
      ln.layer === "SITE" ? "#8b5a2b" : ln.layer === "DIMENSIONS" ? "#2563eb" : "#1f2937";
    const dash = ln.kind === "dashed" ? ` stroke-dasharray="5 4"` : "";
    out.push(
      `  <line x1="${sx(ln.x1).toFixed(2)}" y1="${sy(ln.y1).toFixed(2)}" x2="${sx(ln.x2).toFixed(2)}" y2="${sy(ln.y2).toFixed(2)}" stroke="${stroke}" stroke-width="1.2"${dash}/>`,
    );
  }

  for (const lb of drawing.labels) {
    const fill = lb.layer === "SITE" ? "#8b5a2b" : "#1f2937";
    out.push(
      `  <text x="${sx(lb.x).toFixed(2)}" y="${sy(lb.y).toFixed(2)}" text-anchor="${lb.anchor ?? "start"}" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11" font-weight="600" fill="${fill}">${escapeXml(lb.text)}</text>`,
    );
  }

  const titleText = `${opts.projectName ? `${opts.projectName} · ` : ""}${drawing.title} (Scale 1:${Math.round(1000 / pxPerM)} approx · Metres)`;
  out.push(
    `  <text x="${padPx}" y="${hPx - 16}" font-family="ui-sans-serif, system-ui, sans-serif" font-size="12" font-weight="700" fill="#111827">${escapeXml(titleText)}</text>`,
  );
  out.push(`</g>`);
  out.push(`</svg>`);

  const content = out.join("\n");
  const filename = buildCadFilename(
    opts.projectName,
    opts.versionNumber,
    view,
    "svg",
    opts.elevationName,
  );
  const blob = new Blob([content], { type: "image/svg+xml;charset=utf-8" });
  return { blob, filename, content, byteLength: blob.size, view };
}

/** Export 2D orthographic CAD linework or 3D faces to AutoCAD-compatible ASCII DXF (units = metres). */
export function exportElevationToDxf(
  opts: CadExportOpts & { view?: DxfView },
): DxfExportResult {
  const view: DxfView = opts.view ?? "front";
  const includeDecoration = (opts.mode ?? "combined") === "combined";
  const effectiveDesign = includeDecoration ? opts.design : neutralDesign();

  const linesOut: string[] = [
    "0", "SECTION",
    "2", "HEADER",
    "9", "$ACADVER", "1", "AC1009",
    "9", "$INSUNITS", "70", "6",
    "0", "ENDSEC",
    "0", "SECTION",
    "2", "TABLES",
    "0", "TABLE",
    "2", "LAYER",
    "70", "5",
    "0", "LAYER", "2", "STRUCTURE", "70", "0", "62", "7", "6", "CONTINUOUS",
    "0", "LAYER", "2", "OPENINGS", "70", "0", "62", "5", "6", "CONTINUOUS",
    "0", "LAYER", "2", "DECORATION", "70", "0", "62", "30", "6", "CONTINUOUS",
    "0", "LAYER", "2", "SITE", "70", "0", "62", "3", "6", "CONTINUOUS",
    "0", "LAYER", "2", "DIMENSIONS", "70", "0", "62", "1", "6", "CONTINUOUS",
    "0", "ENDTAB",
    "0", "ENDSEC",
    "0", "SECTION",
    "2", "ENTITIES",
  ];

  let entityCount = 0;
  const pushLine = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, layer: string) => {
    linesOut.push(
      "0", "LINE",
      "8", layer,
      "10", x1.toFixed(4), "20", y1.toFixed(4), "30", z1.toFixed(4),
      "11", x2.toFixed(4), "21", y2.toFixed(4), "31", z2.toFixed(4),
    );
    entityCount += 1;
  };
  const pushText = (x: number, y: number, text: string, layer: string, height = 0.25) => {
    linesOut.push(
      "0", "TEXT",
      "8", layer,
      "10", x.toFixed(4), "20", y.toFixed(4), "30", "0.0000",
      "40", height.toFixed(3),
      "1", text.replace(/[\r\n]+/g, " "),
    );
    entityCount += 1;
  };

  if (view === "3d") {
    const model = buildScene(opts.geometry, effectiveDesign, { includeHidden: Boolean(opts.includeHidden) });
    for (const part of model.parts) {
      if (!includeDecoration && part.category === "decoration") continue;
      const layer =
        part.category === "decoration" ? "DECORATION" : part.category === "opening" ? "OPENINGS" : "STRUCTURE";
      if (part.kind === "box") {
        const [cx, cy, cz] = part.center;
        const [sx, sy, sz] = part.size;
        const x0 = cx - sx / 2, x1 = cx + sx / 2;
        const y0 = cy - sy / 2, y1 = cy + sy / 2;
        const z0 = cz - sz / 2, z1 = cz + sz / 2;
        // 12 edges of box in Z-up CAD convention (X, Z_plan, Y_up)
        pushLine(x0, z0, y0, x1, z0, y0, layer);
        pushLine(x1, z0, y0, x1, z1, y0, layer);
        pushLine(x1, z1, y0, x0, z1, y0, layer);
        pushLine(x0, z1, y0, x0, z0, y0, layer);
        pushLine(x0, z0, y1, x1, z0, y1, layer);
        pushLine(x1, z0, y1, x1, z1, y1, layer);
        pushLine(x1, z1, y1, x0, z1, y1, layer);
        pushLine(x0, z1, y1, x0, z0, y1, layer);
        pushLine(x0, z0, y0, x0, z0, y1, layer);
        pushLine(x1, z0, y0, x1, z0, y1, layer);
        pushLine(x1, z1, y0, x1, z1, y1, layer);
        pushLine(x0, z1, y0, x0, z1, y1, layer);
      } else {
        for (let i = 0; i + 8 < part.positions.length; i += 9) {
          const ax = part.positions[i], ay = part.positions[i + 1], az = part.positions[i + 2];
          const bx = part.positions[i + 3], by = part.positions[i + 4], bz = part.positions[i + 5];
          const cx = part.positions[i + 6], cy = part.positions[i + 7], cz = part.positions[i + 8];
          linesOut.push(
            "0", "3DFACE",
            "8", layer,
            "10", ax.toFixed(4), "20", az.toFixed(4), "30", ay.toFixed(4),
            "11", bx.toFixed(4), "21", bz.toFixed(4), "31", by.toFixed(4),
            "12", cx.toFixed(4), "22", cz.toFixed(4), "32", cy.toFixed(4),
            "13", cx.toFixed(4), "23", cz.toFixed(4), "33", cy.toFixed(4),
          );
          entityCount += 1;
        }
      }
    }
    const site = resolveSiteBounds(opts.geometry);
    if (site) {
      const sw = site.siteWidth / 2;
      const sd = site.siteDepth / 2;
      pushLine(-sw, -sd, 0, sw, -sd, 0, "SITE");
      pushLine(sw, -sd, 0, sw, sd, 0, "SITE");
      pushLine(sw, sd, 0, -sw, sd, 0, "SITE");
      pushLine(-sw, sd, 0, -sw, -sd, 0, "SITE");
    }
  } else {
    const drawing = project2DView(opts.geometry, effectiveDesign, view, Boolean(opts.includeHidden));
    for (const r of drawing.rects) {
      pushLine(r.x, r.y, 0, r.x + r.w, r.y, 0, r.layer);
      pushLine(r.x + r.w, r.y, 0, r.x + r.w, r.y + r.h, 0, r.layer);
      pushLine(r.x + r.w, r.y + r.h, 0, r.x, r.y + r.h, 0, r.layer);
      pushLine(r.x, r.y + r.h, 0, r.x, r.y, 0, r.layer);
    }
    for (const ln of drawing.lines) {
      pushLine(ln.x1, ln.y1, 0, ln.x2, ln.y2, 0, ln.layer);
    }
    for (const lb of drawing.labels) {
      pushText(lb.x, lb.y, lb.text, lb.layer);
    }
  }

  linesOut.push("0", "ENDSEC", "0", "EOF");
  const content = linesOut.join("\n") + "\n";
  const filename = buildCadFilename(
    opts.projectName,
    opts.versionNumber,
    view === "3d" ? `${opts.mode ?? "combined"}-3d` : view,
    "dxf",
    opts.elevationName,
  );
  const blob = new Blob([content], { type: "application/dxf" });
  return { blob, filename, content, byteLength: blob.size, entityCount };
}
