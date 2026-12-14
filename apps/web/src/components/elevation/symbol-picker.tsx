"use client";

import {
  ELEMENT_LABEL,
  SYMBOL_CATEGORIES,
  SYMBOL_SPECS,
  type ElementType,
  type ElevationDesign,
  type Facade,
  type Material,
  type SymbolCategory,
  type SymbolSpec,
} from "@aes/shared";
import { GripVertical, LayoutGrid, List, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { generateSymbolThumbnails, getCachedSymbolThumbnail } from "@/components/three/symbol-thumbnail";
import { cn } from "@/lib/utils";

export function ArchitecturalSymbolSvg({ type, className = "size-6 text-charcoal-700" }: { type: ElementType; className?: string }) {
  switch (type) {
    case "frame_box":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="1" />
          <rect x="7" y="7" width="10" height="10" />
          <path d="M4 4l3 3M20 4l-3 3M4 20l3-3M20 20l-3-3" />
        </svg>
      );
    case "arched_portal":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M5 20V11a7 7 0 0 1 14 0v9" />
          <path d="M8 20v-8.5a4 4 0 0 1 8 0V20" />
          <path d="M10.5 4.2h3l-.4 2.5h-2.2z" />
          <path d="M4 20h4M16 20h4" />
        </svg>
      );
    case "vertical_fins":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M4 5h16M4 19h16M6 5v14M10 5v14M14 5v14M18 5v14" />
        </svg>
      );
    case "horizontal_louvers":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="1" />
          <path d="M4 8h16M4 12h16M4 16h16" />
        </svg>
      );
    case "jaali_screen":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className} aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="1" />
          <path d="M9 4v16M15 4v16M4 9h16M4 15h16" />
          <circle cx="12" cy="12" r="1.5" />
        </svg>
      );
    case "cnc_screen":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className} aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="1" />
          <path d="M12 6l4 6-4 6-4-6 4-6z" />
          <path d="M6 12h2M16 12h2M12 4v2M12 18v2" />
        </svg>
      );
    case "sloped_chajja":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M4 8h14l3 5H7L4 8z" />
          <path d="M4 8v6M18 8v3M7 13v2.5" />
        </svg>
      );
    case "canopy":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M3 8h18l-2 4H5L3 8z" />
          <path d="M5 12v7M19 12v7M9 12l-1.5 2M15 12l1.5 2" />
        </svg>
      );
    case "pergola":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M3 7h18M6 7v12M18 7v12M8 4v3M12 4v3M16 4v3M6 10h12" />
        </svg>
      );
    case "feature_wall":
    case "cladding_panel":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="5" y="4" width="14" height="16" rx="1" />
          <path d="M8.5 6v12M12 6v12M15.5 6v12" />
        </svg>
      );
    case "corner_pilaster":
    case "pilaster":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M7 4h10v2H7zM7 18h10v2H7z" />
          <rect x="8.5" y="6" width="7" height="12" />
          <path d="M8.5 10h7M8.5 14h7" />
        </svg>
      );
    case "green_wall":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className} aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="1" />
          <circle cx="9" cy="9" r="2" />
          <circle cx="15" cy="9" r="1.8" />
          <circle cx="9.5" cy="15" r="1.8" />
          <circle cx="15" cy="14.5" r="2.1" />
        </svg>
      );
    case "planter_box":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M4 13h16v5.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V13z" />
          <path d="M3 13h18" />
          <path d="M7.5 13c0-2.2 1.8-3.5 3-2 .6-2.5 3.8-2.5 4.2.2 1.2-1 2.8.3 2.8 1.8" />
        </svg>
      );
    case "exterior_light":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="9" y="8" width="6" height="8" rx="1" />
          <path d="M9 6l-2-3M15 6l2-3M9 18l-2 3M15 18l2 3" />
        </svg>
      );
    case "wall_sconce":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="8.5" y="9" width="7" height="6" rx="1" />
          <path d="M9.5 9L7 4h10l-2.5 5M9.5 15L7 20h10l-2.5-5" />
        </svg>
      );
    case "nameplate_plaque":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="3" y="7" width="18" height="10" rx="1.5" />
          <path d="M7 11h10M9 14h6" />
          <circle cx="5.5" cy="9.5" r="0.6" fill="currentColor" />
          <circle cx="18.5" cy="9.5" r="0.6" fill="currentColor" />
          <circle cx="5.5" cy="14.5" r="0.6" fill="currentColor" />
          <circle cx="18.5" cy="14.5" r="0.6" fill="currentColor" />
        </svg>
      );
    case "parapet_decor":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M3 9h18M3 17h18M5 9v8M9.5 9v8M14.5 9v8M19 9v8" />
        </svg>
      );
    case "compound_wall_gate":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M2 19h20M3 12h4v7H3zM17 12h4v7h-4zM7 9h2v10H7zM15 9h2v10h-2zM9 13h6M9 17h6M11 13v4M13 13v4" />
        </svg>
      );
    case "parking_pergola":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M3 7h18l-1.5 2.5H4.5L3 7zM5 9.5V19M19 9.5V19M7 16h10v2H7zM9 14l1-2h4l1 2" />
        </svg>
      );
    case "rooftop_solar_array":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M4 15l3-7h10l3 7H4zM8 8v7M12 8v7M16 8v7M5.5 11.5h13M6 19h12M9 15v4M15 15v4" />
        </svg>
      );
    case "water_tank_screen":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="5" y="5" width="14" height="14" rx="1" />
          <path d="M5 9h14M5 12h14M5 15h14M4 5h16" />
        </svg>
      );
    case "ac_louver_screen":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="4" y="6" width="16" height="12" rx="1.5" />
          <path d="M6 10h12M6 13h12M6 16h12" />
        </svg>
      );
    case "balcony_planter_greens":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <path d="M4 14h16v5H4zM3 14h18" />
          <path d="M7 14c0-2 1.8-3.2 3-1.8.8-2.4 3.6-2.4 4.2.2 1.2-1.2 2.8.2 2.8 1.6" />
        </svg>
      );
    case "gate_pillar_lamp":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="6" y="13" width="12" height="7" rx="1" />
          <path d="M8.5 16.5h7" />
          <rect x="8.5" y="6" width="7" height="5" rx="0.8" />
          <path d="M7 6h10M12 3v1" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
          <rect x="4" y="6" width="16" height="12" rx="1" />
          <path d="M4 12h16" />
        </svg>
      );
  }
}

export function ArchitecturalSymbolPicker({
  targetFacade,
  draggingSpecId,
  materials = [],
  design,
  onAdd,
  onStartDrag,
}: {
  targetFacade: Facade;
  draggingSpecId?: string | null;
  materials?: Material[];
  design?: ElevationDesign;
  onAdd: (typeOrSpec: ElementType | SymbolSpec) => void;
  onStartDrag?: (spec: SymbolSpec, clientX: number, clientY: number) => void;
}) {
  const [hovered, setHovered] = useState<SymbolSpec | null>(null);
  const [category, setCategory] = useState<SymbolCategory>("All");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [thumbnails, setThumbnails] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const spec of SYMBOL_SPECS) {
      const cached = getCachedSymbolThumbnail(spec);
      if (cached) initial[spec.id] = cached;
    }
    return initial;
  });
  const suppressClickRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  const facLabel = targetFacade.charAt(0).toUpperCase() + targetFacade.slice(1);

  useEffect(() => () => cleanupRef.current?.(), []);

  useEffect(() => {
    const hasMissing = SYMBOL_SPECS.some((spec) => !getCachedSymbolThumbnail(spec));
    if (!hasMissing && Object.keys(thumbnails).length >= SYMBOL_SPECS.length) return;
    let cancelled = false;
    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const generated = generateSymbolThumbnails(SYMBOL_SPECS, materials, design);
      if (!cancelled) setThumbnails(generated);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [materials, design, thumbnails]);

  const filteredSpecs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return SYMBOL_SPECS.filter((s) => {
      if (category !== "All" && s.category !== category) return false;
      if (!q) return true;
      const label = (ELEMENT_LABEL[s.type] ?? s.title).toLowerCase();
      return (
        s.title.toLowerCase().includes(q) ||
        label.includes(q) ||
        s.tag.toLowerCase().includes(q) ||
        s.hint.toLowerCase().includes(q)
      );
    });
  }, [category, search]);

  const handleCardPointerDown = (spec: SymbolSpec, ev: React.PointerEvent<HTMLButtonElement>) => {
    if (!onStartDrag) return;
    if (ev.pointerType === "mouse" && ev.button !== 0) return;

    cleanupRef.current?.();
    suppressClickRef.current = false;
    const startX = ev.clientX;
    const startY = ev.clientY;
    let lastX = startX;
    let lastY = startY;
    const isTouch = ev.pointerType === "touch";
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      if (cleanupRef.current === cleanup) cleanupRef.current = null;
    };

    const startDrag = (cx: number, cy: number) => {
      cleanup();
      suppressClickRef.current = true;
      onStartDrag(spec, cx, cy);
    };

    const onMove = (mev: PointerEvent) => {
      lastX = mev.clientX;
      lastY = mev.clientY;
      const dist = Math.hypot(mev.clientX - startX, mev.clientY - startY);
      if (isTouch) {
        if (dist > 8) cleanup();
      } else if (dist > 5) {
        startDrag(mev.clientX, mev.clientY);
      }
    };

    const onEnd = () => {
      cleanup();
    };

    if (isTouch) {
      timer = setTimeout(() => startDrag(lastX, lastY), 220);
    }

    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onEnd, { passive: true });
    window.addEventListener("pointercancel", onEnd, { passive: true });
  };

  return (
    <div className="space-y-2.5" data-testid="architectural-symbol-picker">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-charcoal-600">Architectural Front Symbols ({filteredSpecs.length})</p>
        <div className="flex items-center gap-1.5">
          <span className="rounded bg-beige-100 px-1.5 py-0.5 text-[10px] font-medium text-bronze">
            {facLabel} facade
          </span>
          <div role="group" aria-label="Symbol view mode" className="flex rounded-lg border border-line bg-mist/60 p-0.5">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={viewMode === "grid"}
              title="Grid visual previews"
              onClick={() => setViewMode("grid")}
              className={cn(
                "rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                viewMode === "grid" ? "bg-white text-charcoal shadow-xs" : "text-charcoal-500 hover:text-charcoal",
              )}
            >
              <LayoutGrid className="size-3" />
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={viewMode === "list"}
              title="Compact list view"
              onClick={() => setViewMode("list")}
              className={cn(
                "rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                viewMode === "list" ? "bg-white text-charcoal shadow-xs" : "text-charcoal-500 hover:text-charcoal",
              )}
            >
              <List className="size-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Search bar */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-charcoal-400" aria-hidden="true" />
        <input
          type="search"
          aria-label="Search architectural symbols"
          placeholder="Search symbols..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-full rounded-lg border border-line bg-white pl-8 pr-7 text-xs text-charcoal placeholder:text-charcoal-400 focus:border-bronze focus:outline-none"
        />
        {search && (
          <button
            type="button"
            aria-label="Clear symbol search"
            onClick={() => setSearch("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-charcoal-400 hover:text-charcoal"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {/* Category filter pills */}
      <div role="group" aria-label="Symbol categories" className="scroll-thin flex gap-1 overflow-x-auto pb-0.5">
        {SYMBOL_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            aria-pressed={category === cat}
            onClick={() => setCategory(cat)}
            className={cn(
              "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors",
              category === cat
                ? "border-charcoal bg-charcoal text-white"
                : "border-line bg-white text-charcoal-600 hover:border-bronze hover:bg-mist",
            )}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-line bg-mist/70 px-2.5 py-1.5 text-[11px] text-charcoal-600">
        {hovered
          ? `Places on ${facLabel} · ${hovered.hint}`
          : `Click to quick-place or drag onto ${facLabel} facade in 3D · respects clearances`}
      </div>

      <div className={cn(viewMode === "grid" ? "grid grid-cols-2 gap-2" : "space-y-1.5")}>
        {filteredSpecs.map((spec) => {
          const isDraggingThis = draggingSpecId === spec.id;
          const thumbUrl = thumbnails[spec.id] ?? getCachedSymbolThumbnail(spec);
          const dimsLabel = `${spec.defaultSize.width.toFixed(2)} × ${spec.defaultSize.height.toFixed(2)} m`;

          if (viewMode === "list") {
            return (
              <button
                key={spec.id}
                type="button"
                data-symbol-id={spec.id}
                data-symbol-type={spec.type}
                onMouseEnter={() => setHovered(spec)}
                onFocus={() => setHovered(spec)}
                onMouseLeave={() => setHovered((cur) => (cur?.id === spec.id ? null : cur))}
                onPointerDown={(ev) => handleCardPointerDown(spec, ev)}
                onClick={() => {
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  onAdd(spec);
                }}
                className={cn(
                  "group relative flex w-full cursor-grab items-center gap-2.5 rounded-xl border bg-white p-1.5 text-left transition-all duration-150 select-none",
                  isDraggingThis
                    ? "border-dashed border-bronze opacity-45"
                    : "border-line hover:border-bronze hover:bg-beige-100/25 hover:shadow-xs active:cursor-grabbing",
                )}
              >
                <div className="relative h-10 w-14 shrink-0 overflow-hidden rounded-lg bg-gradient-to-b from-[#F4F1EA] to-[#E8E2D6]">
                  {thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={thumbUrl}
                      alt={spec.title}
                      draggable={false}
                      className="pointer-events-none h-full w-full object-cover transition-transform duration-150 ease-out group-hover:scale-[1.06]"
                    />
                  ) : (
                    <div className="h-full w-full animate-pulse bg-[#EBE5D9]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-semibold text-charcoal">{spec.title}</p>
                  <p className="truncate text-[10px] text-charcoal-400">
                    {dimsLabel} · {spec.tag}
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-bronze/30 bg-white px-2 py-0.5 text-[10px] font-medium text-bronze opacity-85 group-hover:bg-beige-100 group-hover:opacity-100">
                  <Plus className="size-2.5" aria-hidden="true" />
                  Add
                </span>
              </button>
            );
          }

          return (
            <button
              key={spec.id}
              type="button"
              data-symbol-id={spec.id}
              data-symbol-type={spec.type}
              onMouseEnter={() => setHovered(spec)}
              onFocus={() => setHovered(spec)}
              onMouseLeave={() => setHovered((cur) => (cur?.id === spec.id ? null : cur))}
              onPointerDown={(ev) => handleCardPointerDown(spec, ev)}
              onClick={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                onAdd(spec);
              }}
              className={cn(
                "group relative flex cursor-grab flex-col overflow-hidden rounded-xl border bg-white text-left transition-all duration-150 select-none",
                isDraggingThis
                  ? "border-dashed border-bronze opacity-45"
                  : "border-line hover:-translate-y-[1px] hover:border-bronze hover:shadow-sm active:translate-y-0 active:cursor-grabbing",
              )}
            >
              {/* Canva-style 4:3 visual architectural preview stage */}
              <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-line/60 bg-gradient-to-b from-[#F4F1EA] to-[#E8E2D6]">
                {thumbUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={thumbUrl}
                    alt={spec.title}
                    draggable={false}
                    className="pointer-events-none h-full w-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.06]"
                  />
                ) : (
                  <div className="h-full w-full animate-pulse bg-[#EAE3D5]" />
                )}

                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1.5 top-1.5 inline-flex size-5 items-center justify-center rounded-md bg-white/90 text-charcoal-500 opacity-0 shadow-xs backdrop-blur-xs transition-opacity duration-150 group-hover:opacity-100"
                >
                  <GripVertical className="size-3" />
                </span>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-full border border-bronze/35 bg-white/95 px-1.5 py-0.5 text-[10px] font-semibold text-bronze opacity-0 shadow-xs backdrop-blur-xs transition-opacity duration-150 group-hover:opacity-100"
                >
                  <Plus className="size-2.5" />
                  Add
                </span>
              </div>

              {/* Bottom metadata bar */}
              <div className="w-full space-y-1 p-2">
                <p className="truncate text-[11px] font-semibold text-charcoal">{spec.title}</p>
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="truncate font-medium text-charcoal-500">{dimsLabel}</span>
                  <span className="truncate rounded bg-mist px-1.5 py-0.5 text-[9px] font-medium text-charcoal-600">
                    {spec.tag}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {filteredSpecs.length === 0 && (
        <p className="py-4 text-center text-xs text-charcoal-400">No symbols match &ldquo;{search}&rdquo;.</p>
      )}
    </div>
  );
}
