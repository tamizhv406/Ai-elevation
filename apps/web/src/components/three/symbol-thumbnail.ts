"use client";

import {
  INTERIOR_FALLBACK_MATERIALS,
  buildDraftElementFromSpec,
  neutralDesign,
  type ElevationDesign,
  type InteriorDesign,
  type InteriorSymbolSpec,
  type Material,
  type StructureGeometry,
  type SymbolSpec,
} from "@aes/shared";
import * as THREE from "three";
import { buildDecorationSubgroup, buildInteriorSubgroup, lookup, type MaterialLookup } from "./scene-builder";

export const SYMBOL_THUMB_WIDTH = 240;
export const SYMBOL_THUMB_HEIGHT = 180;

const thumbnailCache = new Map<string, string>();
let sharedRenderer: THREE.WebGLRenderer | null = null;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return [184, 152, 114];
  const n = Number.parseInt(clean, 16);
  if (Number.isNaN(n)) return [184, 152, 114];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shadeRgb([r, g, b]: [number, number, number], delta: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v + delta)));
  return `rgb(${c(r)}, ${c(g)}, ${c(b)})`;
}

export function symbolThumbnailKey(spec: Pick<SymbolSpec, "id" | "defaultMaterial">, materialCode?: string): string {
  return `${spec.id}|${materialCode ?? spec.defaultMaterial}`;
}

export function getCachedSymbolThumbnail(spec: Pick<SymbolSpec, "id" | "defaultMaterial">, materialCode?: string): string | undefined {
  return thumbnailCache.get(symbolThumbnailKey(spec, materialCode));
}

export function getSymbolThumbnailCacheSize(): number {
  return thumbnailCache.size;
}

export function clearSymbolThumbnailCache(): void {
  thumbnailCache.clear();
}

export function disposeSymbolThumbnailRenderer(): void {
  if (!sharedRenderer) return;
  try {
    sharedRenderer.dispose();
    sharedRenderer.forceContextLoss();
    sharedRenderer.domElement.width = 0;
    sharedRenderer.domElement.height = 0;
  } catch {
    // Ignore errors when context was already released
  } finally {
    sharedRenderer = null;
  }
}

function getOrCreateSharedRenderer(): THREE.WebGLRenderer | null {
  if (typeof document === "undefined") return null;
  if (sharedRenderer) return sharedRenderer;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = SYMBOL_THUMB_WIDTH;
    canvas.height = SYMBOL_THUMB_HEIGHT;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "low-power",
    });
    renderer.setSize(SYMBOL_THUMB_WIDTH, SYMBOL_THUMB_HEIGHT, false);
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    sharedRenderer = renderer;
    return renderer;
  } catch {
    return null;
  }
}

function encodePurePng24(width: number, height: number, rgbPixels: Uint8Array): string {
  // Minimal deterministic PNG encoder (uncompressed DEFLATE stored blocks) for headless/node fallbacks
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (bytes: Uint8Array): number => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const adler32 = (bytes: Uint8Array): number => {
    let a = 1;
    let b = 0;
    for (let i = 0; i < bytes.length; i += 1) {
      a = (a + bytes[i]) % 65521;
      b = (b + a) % 65521;
    }
    return ((b << 16) | a) >>> 0;
  };

  const stride = 1 + width * 3;
  const raw = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    raw.set(rgbPixels.subarray(y * width * 3, (y + 1) * width * 3), y * stride + 1);
  }

  // Wrap raw scanlines in zlib header + stored DEFLATE blocks + Adler32 trailer
  const blocks: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  for (let off = 0; off < raw.length; off += 65535) {
    const slice = raw.subarray(off, Math.min(raw.length, off + 65535));
    const isFinal = off + slice.length >= raw.length ? 1 : 0;
    const hdr = new Uint8Array(5);
    const len = slice.length;
    const nlen = (~len) & 0xffff;
    hdr[0] = isFinal;
    hdr[1] = len & 0xff;
    hdr[2] = (len >>> 8) & 0xff;
    hdr[3] = nlen & 0xff;
    hdr[4] = (nlen >>> 8) & 0xff;
    blocks.push(hdr, slice);
  }
  const adler = adler32(raw);
  blocks.push(new Uint8Array([(adler >>> 24) & 0xff, (adler >>> 16) & 0xff, (adler >>> 8) & 0xff, adler & 0xff]));

  const idatLen = blocks.reduce((acc, b) => acc + b.length, 0);
  const idatData = new Uint8Array(idatLen);
  let pos = 0;
  for (const b of blocks) {
    idatData.set(b, pos);
    pos += b.length;
  }

  const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = makeChunk("IHDR", ihdr);
  const c2 = makeChunk("IDAT", idatData);
  const c3 = makeChunk("IEND", new Uint8Array(0));
  const png = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let p = 0;
  for (const part of [sig, c1, c2, c3]) {
    png.set(part, p);
    p += part.length;
  }

  if (typeof Buffer !== "undefined") {
    return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
  }
  let bin = "";
  for (let i = 0; i < png.length; i += 1) bin += String.fromCharCode(png[i]);
  return `data:image/png;base64,${btoa(bin)}`;
}

/** Deterministic 2D shaded architectural illustration fallback (Canvas 2D or pure-PNG in Node). */
export function render2DSymbolFallback(spec: SymbolSpec, materialHex = "#B0895A"): string {
  const w = SYMBOL_THUMB_WIDTH;
  const h = SYMBOL_THUMB_HEIGHT;
  const rgb = hexToRgb(materialHex);

  if (typeof document !== "undefined") {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        // Warm studio wall backdrop + recessed floor shadow
        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0, "#F6F3EC");
        bg.addColorStop(1, "#E7E0D3");
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        // Architectural stucco wall swatch behind element
        ctx.fillStyle = "#EFEAE0";
        ctx.fillRect(18, 14, w - 36, h - 30);
        ctx.strokeStyle = "rgba(44, 42, 38, 0.08)";
        ctx.strokeRect(18, 14, w - 36, h - 30);

        const cx = w / 2;
        const cy = h / 2;
        const ew = Math.max(54, Math.min(148, spec.defaultSize.width * 54));
        const eh = Math.max(42, Math.min(126, spec.defaultSize.height * 42));
        const x0 = cx - ew / 2;
        const y0 = cy - eh / 2;

        // Cast architectural drop shadow
        ctx.fillStyle = "rgba(38, 34, 28, 0.16)";
        ctx.fillRect(x0 + 7, y0 + 7, ew, eh);

        const fillBase = shadeRgb(rgb, 0);
        const fillHi = shadeRgb(rgb, 26);
        const fillDark = shadeRgb(rgb, -28);

        if (spec.type === "vertical_fins" || spec.type === "horizontal_louvers" || spec.type === "pergola") {
          ctx.fillStyle = fillDark;
          ctx.fillRect(x0, y0, ew, eh);
          const count = spec.type === "vertical_fins" ? 7 : spec.type === "horizontal_louvers" ? 8 : 6;
          for (let i = 0; i < count; i += 1) {
            ctx.fillStyle = i % 2 === 0 ? fillHi : fillBase;
            if (spec.type === "vertical_fins") {
              const bx = x0 + 6 + (i * (ew - 12)) / (count - 1) - 4;
              ctx.fillRect(bx, y0 + 4, 8, eh - 8);
            } else if (spec.type === "horizontal_louvers") {
              const by = y0 + 6 + (i * (eh - 12)) / (count - 1) - 3;
              ctx.fillRect(x0 + 4, by, ew - 8, 6);
            } else {
              const bx = x0 + 8 + (i * (ew - 16)) / (count - 1) - 4;
              ctx.fillRect(bx, y0 + 6, 8, eh * 0.55);
            }
          }
          ctx.strokeStyle = fillDark;
          ctx.lineWidth = 2;
          ctx.strokeRect(x0, y0, ew, eh);
        } else if (spec.type === "arched_portal") {
          ctx.fillStyle = fillBase;
          ctx.beginPath();
          ctx.moveTo(x0, y0 + eh);
          ctx.lineTo(x0, y0 + ew * 0.45);
          ctx.arc(cx, y0 + ew * 0.45, ew / 2, Math.PI, 0, false);
          ctx.lineTo(x0 + ew, y0 + eh);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#DDD6C8";
          ctx.beginPath();
          ctx.moveTo(x0 + 16, y0 + eh);
          ctx.lineTo(x0 + 16, y0 + ew * 0.48);
          ctx.arc(cx, y0 + ew * 0.48, Math.max(10, ew / 2 - 16), Math.PI, 0, false);
          ctx.lineTo(x0 + ew - 16, y0 + eh);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = fillHi;
          ctx.fillRect(cx - 7, y0 - 2, 14, 16);
        } else if (spec.type === "jaali_screen" || spec.type === "cnc_screen") {
          ctx.fillStyle = fillDark;
          ctx.fillRect(x0, y0, ew, eh);
          ctx.fillStyle = fillBase;
          ctx.fillRect(x0 + 5, y0 + 5, ew - 10, eh - 10);
          ctx.fillStyle = "#EAE3D4";
          const cols = 4;
          const rows = 5;
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < cols; c += 1) {
              const px = x0 + 14 + (c * (ew - 28)) / (cols - 1);
              const py = y0 + 14 + (r * (eh - 28)) / (rows - 1);
              ctx.beginPath();
              ctx.arc(px, py, 4.5, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        } else if (spec.type === "wall_sconce" || spec.type === "exterior_light") {
          ctx.fillStyle = "#3A3B3E";
          ctx.fillRect(cx - 12, cy - 16, 24, 32);
          const topGlow = ctx.createRadialGradient(cx, cy - 16, 2, cx, cy - 42, 42);
          topGlow.addColorStop(0, "rgba(255, 206, 118, 0.78)");
          topGlow.addColorStop(1, "rgba(255, 206, 118, 0)");
          ctx.fillStyle = topGlow;
          ctx.beginPath();
          ctx.moveTo(cx - 10, cy - 16);
          ctx.lineTo(cx - 32, cy - 66);
          ctx.lineTo(cx + 32, cy - 66);
          ctx.lineTo(cx + 10, cy - 16);
          ctx.fill();
          const botGlow = ctx.createRadialGradient(cx, cy + 16, 2, cx, cy + 44, 44);
          botGlow.addColorStop(0, "rgba(255, 206, 118, 0.82)");
          botGlow.addColorStop(1, "rgba(255, 206, 118, 0)");
          ctx.fillStyle = botGlow;
          ctx.beginPath();
          ctx.moveTo(cx - 10, cy + 16);
          ctx.lineTo(cx - 34, cy + 66);
          ctx.lineTo(cx + 34, cy + 66);
          ctx.lineTo(cx + 10, cy + 16);
          ctx.fill();
        } else if (spec.type === "planter_box" || spec.type === "balcony_planter_greens" || spec.type === "green_wall") {
          ctx.fillStyle = fillBase;
          ctx.fillRect(x0, spec.type === "green_wall" ? y0 : cy + 6, ew, spec.type === "green_wall" ? eh : eh * 0.6);
          ctx.fillStyle = fillDark;
          ctx.fillRect(x0 - 3, spec.type === "green_wall" ? y0 : cy + 4, ew + 6, 7);
          const leafCols = ["#4C7C3E", "#5F934B", "#3C6631"];
          const blobs = spec.type === "green_wall" ? 10 : 5;
          for (let i = 0; i < blobs; i += 1) {
            ctx.fillStyle = leafCols[i % leafCols.length];
            const bx = x0 + 14 + ((i % 5) * (ew - 28)) / 4;
            const by = spec.type === "green_wall" ? y0 + 18 + Math.floor(i / 5) * 32 : cy + 2;
            ctx.beginPath();
            ctx.arc(bx, by, 13, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (spec.type === "rooftop_solar_array") {
          ctx.fillStyle = "#1D283E";
          ctx.fillRect(x0, y0 + 12, ew, eh * 0.72);
          ctx.strokeStyle = "#C9CDD2";
          ctx.lineWidth = 2;
          ctx.strokeRect(x0, y0 + 12, ew, eh * 0.72);
          for (let c = 1; c < 4; c += 1) {
            const gx = x0 + (c * ew) / 4;
            ctx.beginPath();
            ctx.moveTo(gx, y0 + 12);
            ctx.lineTo(gx, y0 + 12 + eh * 0.72);
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.moveTo(x0, y0 + 12 + eh * 0.36);
          ctx.lineTo(x0 + ew, y0 + 12 + eh * 0.36);
          ctx.stroke();
        } else if (spec.type === "compound_wall_gate") {
          ctx.fillStyle = fillBase;
          ctx.fillRect(x0 - 8, cy + 2, 26, eh * 0.55);
          ctx.fillRect(x0 + ew - 18, cy + 2, 26, eh * 0.55);
          ctx.fillStyle = fillDark;
          ctx.fillRect(x0 + 18, y0 + 12, 12, eh - 12);
          ctx.fillRect(x0 + ew - 30, y0 + 12, 12, eh - 12);
          ctx.fillStyle = "#8B5A2B";
          for (let i = 0; i < 6; i += 1) {
            ctx.fillRect(x0 + 34 + i * ((ew - 68) / 6), y0 + 22, 6, eh - 26);
          }
        } else if (spec.type === "parking_pergola") {
          ctx.fillStyle = fillDark;
          ctx.fillRect(x0 + 8, y0 + 12, 8, eh - 12);
          ctx.fillRect(x0 + ew - 16, y0 + 12, 8, eh - 12);
          ctx.fillStyle = fillBase;
          ctx.fillRect(x0, y0 + 6, ew, 12);
          ctx.fillStyle = "rgba(191, 214, 224, 0.75)";
          ctx.fillRect(x0 + 6, y0 + 2, ew - 12, 6);
        } else if (spec.type === "water_tank_screen" || spec.type === "ac_louver_screen") {
          ctx.fillStyle = fillDark;
          ctx.fillRect(x0, y0, ew, eh);
          ctx.fillStyle = fillBase;
          for (let i = 0; i < 6; i += 1) {
            ctx.fillRect(x0 + 6, y0 + 8 + (i * (eh - 18)) / 5, ew - 12, 5);
          }
        } else if (spec.type === "gate_pillar_lamp") {
          ctx.fillStyle = "#2E3238";
          ctx.fillRect(cx - 24, cy + 8, 48, 24);
          ctx.fillStyle = "#FFCE76";
          ctx.fillRect(cx - 14, cy - 30, 28, 30);
          ctx.fillStyle = fillBase;
          ctx.fillRect(cx - 18, cy - 36, 36, 6);
        } else {
          // Architectural block + miter bevel highlight
          ctx.fillStyle = fillBase;
          ctx.fillRect(x0, y0, ew, eh);
          ctx.fillStyle = fillHi;
          ctx.fillRect(x0, y0, ew, 7);
          ctx.fillStyle = fillDark;
          ctx.fillRect(x0, y0 + eh - 7, ew, 7);
          if (spec.type === "frame_box") {
            ctx.fillStyle = "#B8CED9";
            ctx.fillRect(x0 + 12, y0 + 12, ew - 24, eh - 24);
          }
        }

        return canvas.toDataURL("image/png");
      }
    } catch {
      // Fall through to pure PNG generator
    }
  }

  // Pure headless Node fallback: render shaded architectural card PNG directly into Uint8Array
  const px = new Uint8Array(w * h * 3);
  const bx0 = Math.floor(w * 0.25);
  const bx1 = Math.floor(w * 0.75);
  const by0 = Math.floor(h * 0.2);
  const by1 = Math.floor(h * 0.8);
  for (let y = 0; y < h; y += 1) {
    const bgMix = y / h;
    const bgR = Math.round(244 - bgMix * 12);
    const bgG = Math.round(241 - bgMix * 15);
    const bgB = Math.round(234 - bgMix * 20);
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 3;
      const inShadow = x >= bx0 + 6 && x <= bx1 + 6 && y >= by0 + 6 && y <= by1 + 6 && !(x >= bx0 && x <= bx1 && y >= by0 && y <= by1);
      if (x >= bx0 && x <= bx1 && y >= by0 && y <= by1) {
        const ridge = y < by0 + 8 ? 22 : y > by1 - 8 ? -24 : (x % 14 < 4 ? -12 : 0);
        px[i] = Math.max(0, Math.min(255, rgb[0] + ridge));
        px[i + 1] = Math.max(0, Math.min(255, rgb[1] + ridge));
        px[i + 2] = Math.max(0, Math.min(255, rgb[2] + ridge));
      } else if (inShadow) {
        px[i] = bgR - 26;
        px[i + 1] = bgG - 26;
        px[i + 2] = bgB - 24;
      } else {
        px[i] = bgR;
        px[i + 1] = bgG;
        px[i + 2] = bgB;
      }
    }
  }
  return encodePurePng24(w, h, px);
}

function render3DSymbolThumbnail(
  renderer: THREE.WebGLRenderer,
  spec: SymbolSpec,
  matLookup: MaterialLookup,
  baseDesign?: ElevationDesign,
): string | null {
  const width = Math.max(5.0, spec.defaultSize.width + 2.2);
  const height = Math.max(3.4, spec.defaultSize.height + 1.0);
  const g: StructureGeometry = {
    units: "m",
    width,
    depth: 4.0,
    plinth_height: 0.35,
    wall_thickness: 0.23,
    floors: [{ index: 0, label: "Ground", height }],
    roof: { type: "flat", pitch_deg: 0, overhang: 0.2, parapet_height: 0.3 },
    openings: [],
    balconies: [],
    pillars: [],
    porches: [],
    staircase: null,
    footprint_polygon: [],
    courtyards: [],
    walls: [],
    provenance: {},
  };

  const designTemplate = baseDesign ?? neutralDesign();
  const elX = Math.max(0.2, (width - spec.defaultSize.width) / 2);
  const elY = spec.type === "pergola" || spec.type === "parapet_decor" || spec.type === "cornice" ? 0.8 : 0.45;
  const el = buildDraftElementFromSpec(spec, designTemplate, "front", elX, elY, 0, `thumb_${spec.id}`);
  const design: ElevationDesign = {
    ...designTemplate,
    elements: [el],
    roof_override: null,
    parapet_config: null,
  };

  const isLight =
    spec.type === "wall_sconce" ||
    spec.type === "exterior_light" ||
    spec.type === "nameplate_plaque" ||
    spec.type === "gate_pillar_lamp";
  const sub = buildDecorationSubgroup(g, design, matLookup, { night: isLight });

  // Strip zone/roof parts so only the actual architectural symbol meshes remain
  const toRemove: THREE.Object3D[] = [];
  sub.group.traverse((obj) => {
    if (obj === sub.group) return;
    if ((obj as THREE.Mesh).isMesh && !obj.userData?.elementId) {
      toRemove.push(obj);
    }
  });
  for (const r of toRemove) r.removeFromParent();

  const box = new THREE.Box3().setFromObject(sub.group);
  if (box.isEmpty()) {
    sub.dispose();
    return null;
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(isLight ? "#2A2E35" : "#F1ECE2");

  // Architectural wall swatch positioned right behind the front element plane
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const wallGeo = new THREE.BoxGeometry(Math.max(size.x * 2.4, 3.0), Math.max(size.y * 2.0, 2.4), 0.12);
  const wallMat = new THREE.MeshStandardMaterial({
    color: isLight ? "#464950" : "#EAE4D7",
    roughness: 0.9,
    metalness: 0.02,
  });
  const wallMesh = new THREE.Mesh(wallGeo, wallMat);
  wallMesh.position.set(center.x, center.y, box.min.z - 0.065);
  scene.add(wallMesh);
  scene.add(sub.group);

  // Crisp studio architectural lighting
  scene.add(new THREE.HemisphereLight(isLight ? "#8fa8c8" : "#fffcf6", isLight ? "#26282e" : "#cfc6b6", isLight ? 0.55 : 1.05));
  const key = new THREE.DirectionalLight("#fff8ec", isLight ? 0.85 : 1.75);
  key.position.set(center.x + 3.2, center.y + 3.8, box.max.z + 4.5);
  scene.add(key);
  const fill = new THREE.DirectionalLight("#dbeafe", isLight ? 0.35 : 0.68);
  fill.position.set(center.x - 3.6, center.y + 1.2, box.max.z + 2.4);
  scene.add(fill);
  if (isLight) {
    const warmPoint = new THREE.PointLight("#ffbe66", 2.8, 4.0, 1.4);
    warmPoint.position.set(center.x, center.y, box.max.z + 0.35);
    scene.add(warmPoint);
  }

  // Isometric 3/4 framing centered tightly around the symbol bounding box
  const cam = new THREE.PerspectiveCamera(32, SYMBOL_THUMB_WIDTH / SYMBOL_THUMB_HEIGHT, 0.05, 80);
  const fovRad = (32 * Math.PI) / 180;
  const maxDim = Math.max(size.y, size.x / (SYMBOL_THUMB_WIDTH / SYMBOL_THUMB_HEIGHT), size.z * 0.9, 0.45);
  const dist = (maxDim / 2 / Math.tan(fovRad / 2)) * 1.48;
  const az = (26 * Math.PI) / 180;
  const elv = (13 * Math.PI) / 180;
  cam.position.set(
    center.x + dist * Math.sin(az) * Math.cos(elv),
    center.y + dist * Math.sin(elv),
    center.z + dist * Math.cos(az) * Math.cos(elv),
  );
  cam.lookAt(center);
  cam.updateMatrixWorld();

  try {
    renderer.render(scene, cam);
    return renderer.domElement.toDataURL("image/png");
  } catch {
    return null;
  } finally {
    wallGeo.dispose();
    wallMat.dispose();
    sub.dispose();
  }
}

/** Generate and cache realistic PNG thumbnails for a batch of specs using one shared offscreen WebGLRenderer. */
export function generateSymbolThumbnails(
  specs: SymbolSpec[],
  materials: Material[],
  design?: ElevationDesign,
): Record<string, string> {
  const result: Record<string, string> = {};
  const missing: SymbolSpec[] = [];

  for (const spec of specs) {
    const key = symbolThumbnailKey(spec);
    const cached = thumbnailCache.get(key);
    if (cached) {
      result[spec.id] = cached;
    } else {
      missing.push(spec);
    }
  }

  if (missing.length === 0) return result;

  const matHexMap = new Map(materials.map((m) => [m.code, m.color_hex]));
  const matLookup = lookup(materials);
  const renderer = getOrCreateSharedRenderer();

  try {
    for (const spec of missing) {
      const key = symbolThumbnailKey(spec);
      let dataUrl: string | null = null;
      if (renderer) {
        dataUrl = render3DSymbolThumbnail(renderer, spec, matLookup, design);
      }
      if (!dataUrl) {
        dataUrl = render2DSymbolFallback(spec, matHexMap.get(spec.defaultMaterial));
      }
      thumbnailCache.set(key, dataUrl);
      result[spec.id] = dataUrl;
    }
  } finally {
    // Always dispose the single pooled offscreen WebGL context cleanly once the batch completes
    disposeSymbolThumbnailRenderer();
  }

  return result;
}

export function interiorSymbolThumbnailKey(
  spec: Pick<InteriorSymbolSpec, "id" | "default_material">,
  materialCode?: string,
): string {
  return `int|${spec.id}|${materialCode ?? spec.default_material}`;
}

export function getCachedInteriorSymbolThumbnail(
  spec: Pick<InteriorSymbolSpec, "id" | "default_material">,
  materialCode?: string,
): string | undefined {
  return thumbnailCache.get(interiorSymbolThumbnailKey(spec, materialCode));
}

function render2DInteriorSymbolFallback(spec: InteriorSymbolSpec, fillHex = "#9B6738"): string {
  const w = SYMBOL_THUMB_WIDTH;
  const h = SYMBOL_THUMB_HEIGHT;
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const rgb = hexToRgb(fillHex);
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#FAF7F1");
      grad.addColorStop(1, "#EDE5D6");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#DFD2BC";
      ctx.fillRect(14, h * 0.66, w - 28, h * 0.24);
      const bx = w * 0.24;
      const by = h * 0.24;
      const bw = w * 0.52;
      const bh = h * 0.48;
      ctx.fillStyle = shadeRgb(rgb, 0);
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = shadeRgb(rgb, -32);
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, bw, bh);
      return canvas.toDataURL("image/png");
    }
  }
  const rgb = hexToRgb(fillHex);
  const pixels = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 3;
      const inBox = x > 56 && x < w - 56 && y > 40 && y < h - 40;
      pixels[idx] = inBox ? rgb[0] : 244;
      pixels[idx + 1] = inBox ? rgb[1] : 240;
      pixels[idx + 2] = inBox ? rgb[2] : 231;
    }
  }
  return encodePurePng24(w, h, pixels);
}

function render3DInteriorSymbolThumbnail(
  renderer: THREE.WebGLRenderer,
  spec: InteriorSymbolSpec,
  matLookup: MaterialLookup,
): string | null {
  const stageGeom: StructureGeometry = {
    units: "m",
    width: Math.max(4, spec.width + 2.2),
    depth: Math.max(4, spec.depth + 2.2),
    plinth_height: 0.2,
    floors: [{ index: 0, height: Math.max(2.9, spec.height + 0.8), label: "Room" }],
    roof: { type: "flat", pitch_deg: 0, overhang: 0.2, parapet_height: 0.4 },
    openings: [],
    balconies: [],
    porches: [],
    pillars: [],
    walls: [],
    staircase: null,
    provenance: { width: "user_confirmed", depth: "user_confirmed", floor_height: "user_confirmed" },
  };
  const interior: InteriorDesign = {
    id: "thumb",
    project_id: "thumb",
    structure_version_id: "thumb",
    rooms: [],
    elements: [
      {
        id: `int_thumb_${spec.id}`,
        symbol_id: spec.id,
        floor: 0,
        x_m: 0,
        z_m: 0,
        width: spec.width,
        depth: spec.depth,
        height: spec.height,
        rotation_deg: 0,
        material: spec.default_material,
        visible: true,
        locked: false,
      },
    ],
    created_at: "",
    updated_at: "",
  };
  const sub = buildInteriorSubgroup(stageGeom, interior, matLookup);
  const box = new THREE.Box3().setFromObject(sub.group);
  if (box.isEmpty()) {
    sub.dispose();
    return null;
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#F4EFE6");
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());

  const floorGeo = new THREE.PlaneGeometry(Math.max(size.x * 2.4, 3.2), Math.max(size.z * 2.4, 3.2));
  const floorMat = new THREE.MeshStandardMaterial({ color: "#DFD2BC", roughness: 0.72 });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(center.x, box.min.y - 0.01, center.z);
  scene.add(floorMesh);
  scene.add(sub.group);

  scene.add(new THREE.HemisphereLight("#fffcf6", "#cfc6b6", 1.1));
  const key = new THREE.DirectionalLight("#fff8ec", 1.65);
  key.position.set(center.x + 3.5, center.y + 4.5, center.z + 3.8);
  scene.add(key);

  const cam = new THREE.PerspectiveCamera(34, SYMBOL_THUMB_WIDTH / SYMBOL_THUMB_HEIGHT, 0.05, 80);
  const maxDim = Math.max(size.y, size.x * 0.85, size.z * 0.85, 0.75);
  const dist = (maxDim / 2 / Math.tan((34 * Math.PI) / 360)) * 1.62;
  cam.position.set(center.x + dist * 0.62, center.y + dist * 0.56, center.z + dist * 0.72);
  cam.lookAt(center);
  cam.updateMatrixWorld();

  try {
    renderer.render(scene, cam);
    return renderer.domElement.toDataURL("image/png");
  } catch {
    return null;
  } finally {
    floorGeo.dispose();
    floorMat.dispose();
    sub.dispose();
  }
}

export function generateInteriorSymbolThumbnails(
  specs: InteriorSymbolSpec[],
  materials: Material[],
): Record<string, string> {
  const result: Record<string, string> = {};
  const missing: InteriorSymbolSpec[] = [];
  for (const spec of specs) {
    const key = interiorSymbolThumbnailKey(spec);
    const cached = thumbnailCache.get(key);
    if (cached) result[spec.id] = cached;
    else missing.push(spec);
  }
  if (missing.length === 0) return result;

  const mergedMats = [...INTERIOR_FALLBACK_MATERIALS, ...materials];
  const matHexMap = new Map(mergedMats.map((m) => [m.code, m.color_hex]));
  const matLookup = lookup(mergedMats);
  const renderer = getOrCreateSharedRenderer();
  try {
    for (const spec of missing) {
      const key = interiorSymbolThumbnailKey(spec);
      let dataUrl = renderer ? render3DInteriorSymbolThumbnail(renderer, spec, matLookup) : null;
      if (!dataUrl) {
        dataUrl = render2DInteriorSymbolFallback(spec, matHexMap.get(spec.default_material));
      }
      thumbnailCache.set(key, dataUrl);
      result[spec.id] = dataUrl;
    }
  } finally {
    disposeSymbolThumbnailRenderer();
  }
  return result;
}
