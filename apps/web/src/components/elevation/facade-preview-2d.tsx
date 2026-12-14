"use client";

import {
  facadeLength,
  floorBase,
  wallHeight,
  type ElevationDesign,
  type Facade,
  type Material,
  type StructureGeometry,
  type Zone,
} from "@aes/shared";
import { useId } from "react";
import type { LightingState, ViewPreset } from "@/components/three/building-viewer";
import { cn } from "@/lib/utils";

function resolveFacade(view: ViewPreset | undefined): Facade {
  if (view === "back") return "rear";
  if (view === "left" || view === "right" || view === "front") return view;
  return "front";
}

function zoneColor(
  design: ElevationDesign,
  materials: Material[],
  facade: Facade,
  zone: Zone,
  fallback: string,
): string {
  const override = design.palette?.[zone];
  if (override) return override;
  const code = design.facade_zones?.[facade]?.[zone] ?? design.zones[zone];
  return materials.find((m) => m.code === code)?.color_hex ?? fallback;
}

function elColor(elColorHex: string | null | undefined, matCode: string, materials: Material[], fallback: string): string {
  if (elColorHex) return elColorHex;
  return materials.find((m) => m.code === matCode)?.color_hex ?? fallback;
}

export function ElevationFacadePreview2D({
  geometry,
  design,
  materials,
  view = "front",
  lighting,
  className,
}: {
  geometry: StructureGeometry;
  design: ElevationDesign;
  materials: Material[];
  view?: ViewPreset;
  lighting?: LightingState;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const facade = resolveFacade(view);
  const facW = Math.max(4, facadeLength(geometry, facade));
  const totalWallH = wallHeight(geometry);
  const roofType = design.roof_override?.profile ?? geometry.roof.type;
  const parapetH = design.parapet_config?.height_m ?? geometry.roof.parapet_height ?? 0.9;
  const pitchDeg = design.roof_override?.pitch_deg ?? (geometry.roof.pitch_deg || 22);
  const roofOverhang = design.roof_override?.overhang_m ?? geometry.roof.overhang ?? 0.45;
  const roofRise =
    roofType === "flat"
      ? parapetH
      : Math.min(3.2, Math.max(0.8, Math.tan((Math.min(45, pitchDeg) * Math.PI) / 180) * (facW * 0.28)));
  const topY = totalWallH + roofRise;

  const padX = Math.max(1.2, facW * 0.14);
  const padTop = Math.max(1.0, topY * 0.14);
  const padBot = 0.75;
  const vbW = facW + padX * 2;
  const vbH = topY + padTop + padBot;
  // SVG Y = vbH - padBot - worldY
  const toSvgY = (worldY: number) => vbH - padBot - worldY;
  const toSvgX = (worldX: number) => padX + worldX;

  const isDusk = Boolean(lighting?.night || lighting?.mood === "dusk");
  const isGolden = lighting?.mood === "golden";

  const skyTop = isDusk ? "#151F30" : isGolden ? "#E9C79B" : "#DCE6F0";
  const skyBot = isDusk ? "#25334C" : isGolden ? "#F6E9D6" : "#F3F5F8";
  const groundCol = isDusk ? "#1E2533" : "#DDD8CE";

  const wallPrimary = zoneColor(design, materials, facade, "walls_primary", "#F4F1EA");
  const wallSecondary = zoneColor(design, materials, facade, "walls_secondary", "#E6DEC8");
  const accentCol = zoneColor(design, materials, facade, "accent", "#8B5A2B");
  const plinthCol = zoneColor(design, materials, facade, "plinth", "#4A4E54");
  const parapetCol = zoneColor(design, materials, facade, "parapet", wallPrimary);
  const trimCol = zoneColor(design, materials, facade, "trim", "#2E3238");
  const frameCol = zoneColor(design, materials, facade, "window_frames", "#1E1F22");
  const glassCol = zoneColor(design, materials, facade, "glass", "#9BBCD1");
  const doorCol = zoneColor(design, materials, facade, "door", "#7A4B2A");
  const railCol = zoneColor(design, materials, facade, "railing", "#BFD6E0");
  const roofCol = elColor(null, design.roof_override?.roof_material ?? design.zones.roof, materials, "#7C422B");

  const openings = geometry.openings.filter((o) => o.facade === facade);
  const balconies = geometry.balconies.filter((b) => b.facade === facade);
  const elements = design.elements.filter((el) => el.visible !== false && el.facade === facade);

  const skyGradId = `sky-${uid}`;
  const jaaliId = `jaali-${uid}`;
  const shadowId = `shadow-${uid}`;

  return (
    <div
      data-testid="elevation-card-2d-preview"
      className={cn("relative h-full w-full overflow-hidden select-none", className)}
    >
      <svg
        viewBox={`0 0 ${vbW.toFixed(2)} ${vbH.toFixed(2)}`}
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        role="img"
        aria-label={`${facade} architectural elevation preview`}
      >
        <defs>
          <linearGradient id={skyGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={skyTop} />
            <stop offset="100%" stopColor={skyBot} />
          </linearGradient>
          <pattern id={jaaliId} width="0.28" height="0.28" patternUnits="userSpaceOnUse">
            <rect width="0.28" height="0.28" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="0.045" />
            <circle cx="0.14" cy="0.14" r="0.06" fill="rgba(34,45,61,0.28)" />
          </pattern>
          <filter id={shadowId} x="-5%" y="-5%" width="110%" height="115%">
            <feDropShadow dx="0" dy="0.08" stdDeviation="0.09" floodColor="#18202c" floodOpacity="0.18" />
          </filter>
        </defs>

        {/* Sky & ground */}
        <rect x="0" y="0" width={vbW} height={vbH} fill={`url(#${skyGradId})`} />
        <rect x="0" y={toSvgY(0)} width={vbW} height={padBot + 0.05} fill={groundCol} />
        <line x1="0" y1={toSvgY(0)} x2={vbW} y2={toSvgY(0)} stroke="rgba(34,45,61,0.22)" strokeWidth="0.04" />

        {/* Building mass */}
        <g filter={`url(#${shadowId})`}>
          {/* Plinth */}
          <rect
            x={toSvgX(-0.04)}
            y={toSvgY(geometry.plinth_height)}
            width={facW + 0.08}
            height={geometry.plinth_height}
            fill={plinthCol}
          />

          {/* Floor wall blocks */}
          {geometry.floors.map((fl) => {
            const y0 = floorBase(geometry, fl.index);
            const fill = fl.index === 0 ? wallSecondary : wallPrimary;
            return (
              <g key={fl.index}>
                <rect
                  x={toSvgX(0)}
                  y={toSvgY(y0 + fl.height)}
                  width={facW}
                  height={fl.height}
                  fill={fill}
                  stroke="rgba(34,45,61,0.14)"
                  strokeWidth="0.03"
                />
                {fl.index > 0 && (
                  <rect
                    x={toSvgX(-0.03)}
                    y={toSvgY(y0 + 0.08)}
                    width={facW + 0.06}
                    height={0.14}
                    fill={trimCol}
                    opacity="0.72"
                  />
                )}
              </g>
            );
          })}

          {/* Roof / Parapet */}
          {roofType === "flat" ? (
            <g>
              <rect
                x={toSvgX(0)}
                y={toSvgY(totalWallH + parapetH)}
                width={facW}
                height={parapetH}
                fill={parapetCol}
                stroke="rgba(34,45,61,0.16)"
                strokeWidth="0.03"
              />
              {design.parapet_config?.coping_cap !== false && (
                <rect
                  x={toSvgX(-0.05)}
                  y={toSvgY(totalWallH + parapetH + 0.09)}
                  width={facW + 0.1}
                  height={0.1}
                  fill={trimCol}
                />
              )}
            </g>
          ) : roofType === "shed" ? (
            <polygon
              points={`${toSvgX(-roofOverhang)},${toSvgY(totalWallH)} ${toSvgX(facW + roofOverhang)},${toSvgY(totalWallH + roofRise * 0.85)} ${toSvgX(facW + roofOverhang)},${toSvgY(totalWallH + roofRise)} ${toSvgX(-roofOverhang)},${toSvgY(totalWallH + 0.14)}`}
              fill={roofCol}
              stroke={trimCol}
              strokeWidth="0.04"
            />
          ) : (
            <polygon
              points={`${toSvgX(-roofOverhang)},${toSvgY(totalWallH)} ${toSvgX(facW / 2)},${toSvgY(totalWallH + roofRise)} ${toSvgX(facW + roofOverhang)},${toSvgY(totalWallH)}`}
              fill={roofCol}
              stroke={trimCol}
              strokeWidth="0.05"
            />
          )}
        </g>

        {/* Modular elements (behind or on wall) */}
        {elements.map((el) => {
          const fill = elColor(el.color, el.material, materials, accentCol);
          const x = toSvgX(el.x);
          const y = toSvgY(el.y + el.height);
          const w = Math.max(0.08, el.width);
          const h = Math.max(0.08, el.height);

          if (el.type === "vertical_fins") {
            const count = Math.max(3, Math.min(18, el.count ?? Math.round(w / (el.spacing_m ?? 0.25))));
            const step = w / count;
            return (
              <g key={el.id}>
                {Array.from({ length: count }, (_, idx) => (
                  <rect
                    key={idx}
                    x={x + idx * step}
                    y={y}
                    width={Math.max(0.04, step * 0.42)}
                    height={h}
                    fill={fill}
                  />
                ))}
              </g>
            );
          }

          if (el.type === "horizontal_louvers" || el.type === "pergola") {
            const count = Math.max(3, Math.min(14, el.count ?? Math.round(h / (el.spacing_m ?? 0.2))));
            const step = (el.type === "pergola" ? w : h) / count;
            return (
              <g key={el.id}>
                <rect x={x} y={y} width={w} height={el.type === "pergola" ? 0.14 : h} fill={fill} opacity={el.type === "pergola" ? 0.92 : 0.18} />
                {el.type === "pergola"
                  ? Array.from({ length: count }, (_, idx) => (
                      <rect key={idx} x={x + idx * step} y={y - 0.04} width={0.07} height={0.22} fill={fill} />
                    ))
                  : Array.from({ length: count }, (_, idx) => (
                      <rect key={idx} x={x} y={y + idx * step} width={w} height={Math.max(0.04, step * 0.45)} fill={fill} />
                    ))}
              </g>
            );
          }

          if (el.type === "jaali_screen" || el.type === "cnc_screen") {
            return (
              <g key={el.id}>
                <rect x={x} y={y} width={w} height={h} fill={fill} opacity="0.88" stroke={trimCol} strokeWidth="0.04" />
                <rect x={x} y={y} width={w} height={h} fill={`url(#${jaaliId})`} />
              </g>
            );
          }

          if (el.type === "exterior_light" || el.type === "wall_sconce") {
            return (
              <g key={el.id}>
                {(isDusk || design.lighting.facade_uplights) && (
                  <ellipse cx={x + w / 2} cy={y + h / 2} rx={0.42} ry={0.58} fill="#FDE68A" opacity={isDusk ? 0.48 : 0.22} />
                )}
                <rect x={x} y={y} width={Math.max(0.14, w)} height={Math.max(0.24, h)} rx="0.03" fill={fill} />
                <circle cx={x + Math.max(0.14, w) / 2} cy={y + Math.max(0.24, h) / 2} r="0.06" fill="#FEF3C7" />
              </g>
            );
          }

          if (el.type === "frame_box" || el.type === "arched_portal") {
            return (
              <rect
                key={el.id}
                x={x}
                y={y}
                width={w}
                height={h}
                fill="none"
                stroke={fill}
                strokeWidth={Math.max(0.1, el.frame_thickness ?? 0.14)}
                rx={el.type === "arched_portal" ? Math.min(w * 0.3, 0.35) : 0}
              />
            );
          }

          return (
            <rect
              key={el.id}
              x={x}
              y={y}
              width={w}
              height={h}
              fill={fill}
              opacity={el.type === "canopy" || el.type === "sloped_chajja" ? 0.95 : 0.88}
              stroke="rgba(34,45,61,0.18)"
              strokeWidth="0.025"
            />
          );
        })}

        {/* Openings (never obscured) */}
        {openings.map((op) => {
          const yBot = floorBase(geometry, op.floor) + op.sill;
          const x = toSvgX(op.x);
          const y = toSvgY(yBot + op.height);
          const isDoor = op.type === "door" || op.type === "garage";
          return (
            <g key={op.id}>
              <rect
                x={x}
                y={y}
                width={op.width}
                height={op.height}
                fill={isDoor ? doorCol : isDusk ? "#E9C47C" : glassCol}
                opacity={isDoor ? 0.95 : isDusk ? 0.72 : 0.85}
                stroke={frameCol}
                strokeWidth="0.07"
              />
              {!isDoor && op.width >= 1.0 && (
                <line
                  x1={x + op.width / 2}
                  y1={y}
                  x2={x + op.width / 2}
                  y2={y + op.height}
                  stroke={frameCol}
                  strokeWidth="0.045"
                />
              )}
            </g>
          );
        })}

        {/* Balconies */}
        {balconies.map((bal) => {
          const y0 = floorBase(geometry, bal.floor);
          const railH = 1.0;
          const bx = toSvgX(bal.x);
          const by = toSvgY(y0 + railH);
          const balStyle = design.parapet_config?.terrace_railing_style ?? design.balcony_style;
          return (
            <g key={bal.id}>
              <rect
                x={bx}
                y={by}
                width={bal.width}
                height={railH}
                fill={balStyle === "solid" ? parapetCol : balStyle === "jaali" ? accentCol : railCol}
                opacity={balStyle === "glass" ? 0.48 : 0.88}
                stroke={trimCol}
                strokeWidth="0.05"
              />
              {balStyle === "jaali" && <rect x={bx} y={by} width={bal.width} height={railH} fill={`url(#${jaaliId})`} />}
              <rect x={bx - 0.04} y={toSvgY(y0 + 0.12)} width={bal.width + 0.08} height={0.14} fill={trimCol} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Render the 2D architectural facade preview into a PNG data URL when WebGL is unavailable. */
export async function renderFacade2DSnapshotDataUrl(
  geometry: StructureGeometry,
  design: ElevationDesign,
  materials: Material[],
  view: ViewPreset = "front",
  lighting?: LightingState,
): Promise<string | null> {
  if (typeof document === "undefined") return null;
  const facade = resolveFacade(view);
  const facW = Math.max(4, facadeLength(geometry, facade));
  const totalWallH = wallHeight(geometry);
  const roofType = design.roof_override?.profile ?? geometry.roof.type;
  const parapetH = design.parapet_config?.height_m ?? geometry.roof.parapet_height ?? 0.9;
  const topY = totalWallH + (roofType === "flat" ? parapetH : 1.6);

  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 600;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const isDusk = Boolean(lighting?.night || lighting?.mood === "dusk");
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, isDusk ? "#151F30" : "#DCE6F0");
  grad.addColorStop(1, isDusk ? "#25334C" : "#F3F5F8");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const scale = Math.min((canvas.width * 0.72) / facW, (canvas.height * 0.7) / topY);
  const bW = facW * scale;
  const originX = (canvas.width - bW) / 2;
  const groundY = canvas.height * 0.84;

  ctx.fillStyle = isDusk ? "#1E2533" : "#DDD8CE";
  ctx.fillRect(0, groundY, canvas.width, canvas.height - groundY);

  const plinthColor = zoneColor(design, materials, facade, "plinth", "#4A4E54");
  const plinthH = geometry.plinth_height * scale;
  ctx.fillStyle = plinthColor;
  ctx.fillRect(originX, groundY - plinthH, bW, plinthH);

  for (const fl of geometry.floors) {
    const fy = floorBase(geometry, fl.index) * scale;
    const fh = fl.height * scale;
    ctx.fillStyle = zoneColor(design, materials, facade, fl.index === 0 ? "walls_secondary" : "walls_primary", "#F4F1EA");
    ctx.fillRect(originX, groundY - fy - fh, bW, fh);
    ctx.strokeStyle = "rgba(34,45,61,0.18)";
    ctx.strokeRect(originX, groundY - fy - fh, bW, fh);
  }

  const wallTopY = groundY - totalWallH * scale;
  ctx.fillStyle = zoneColor(design, materials, facade, "parapet", "#EAE6DC");
  ctx.fillRect(originX, wallTopY - parapetH * scale, bW, parapetH * scale);

  const frameColor = zoneColor(design, materials, facade, "window_frames", "#1E1F22");
  const glassColor = zoneColor(design, materials, facade, "glass", "#9BBCD1");
  const doorColor = zoneColor(design, materials, facade, "door", "#7A4B2A");
  for (const op of geometry.openings.filter((o) => o.facade === facade)) {
    const oy = floorBase(geometry, op.floor) + op.sill;
    const rx = originX + op.x * scale;
    const ry = groundY - (oy + op.height) * scale;
    ctx.fillStyle = op.type === "door" || op.type === "garage" ? doorColor : glassColor;
    ctx.fillRect(rx, ry, op.width * scale, op.height * scale);
    ctx.strokeStyle = frameColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(rx, ry, op.width * scale, op.height * scale);
  }

  return canvas.toDataURL("image/png");
}
