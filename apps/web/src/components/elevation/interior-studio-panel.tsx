"use client";

import {
  INTERIOR_CATEGORIES,
  INTERIOR_FALLBACK_MATERIALS,
  INTERIOR_SYMBOL_BY_ID,
  INTERIOR_SYMBOL_SPECS,
  type InteriorDesign,
  type InteriorElement,
  type InteriorRoom,
  type InteriorSymbolCategory,
  type InteriorSymbolSpec,
  type Material,
} from "@aes/shared";
import {
  Armchair,
  Check,
  Lock,
  Paintbrush,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Unlock,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { generateInteriorSymbolThumbnails } from "@/components/three/symbol-thumbnail";
import { Button, Input } from "@/components/ui";
import { cn } from "@/lib/utils";

const AI_FURNISH_PRESETS = [
  { id: "Warm Modern Indian", label: "Warm Modern Indian", subtitle: "Teak, ivory silk & warm cove brass" },
  { id: "Chettinad Classic", label: "Chettinad Classic", subtitle: "Athangudi tiles, teakwood & pooja" },
  { id: "Minimalist Studio", label: "Minimalist Studio", subtitle: "Charcoal slate, oak & clean lines" },
] as const;

export type InteriorFurnishPreset = (typeof AI_FURNISH_PRESETS)[number]["id"];

export interface InteriorStudioPanelProps {
  interior: InteriorDesign;
  materials: Material[];
  readOnly: boolean;
  dirty: boolean;
  saving: boolean;
  furnishingPreset: string | null;
  selectedRoomId: string | null;
  selectedElementId: string | null;
  onSelectRoom: (roomId: string) => void;
  onSelectElement: (elementId: string | null) => void;
  onUpdateRoomFinish: (roomId: string, patch: Partial<Pick<InteriorRoom, "wall_paint" | "flooring">>) => void;
  onBeginDragSymbol: (spec: InteriorSymbolSpec, clientX: number, clientY: number) => void;
  onClickAddSymbol: (spec: InteriorSymbolSpec) => void;
  onUpdateElement: (elementId: string, patch: Partial<InteriorElement>) => void;
  onDeleteElement: (elementId: string) => void;
  onAiFurnish: (preset: InteriorFurnishPreset) => void;
  onSaveInterior: () => void;
}

export function InteriorStudioPanel({
  interior,
  materials,
  readOnly,
  dirty,
  saving,
  furnishingPreset,
  selectedRoomId,
  selectedElementId,
  onSelectRoom,
  onSelectElement,
  onUpdateRoomFinish,
  onBeginDragSymbol,
  onClickAddSymbol,
  onUpdateElement,
  onDeleteElement,
  onAiFurnish,
  onSaveInterior,
}: InteriorStudioPanelProps) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"All" | InteriorSymbolCategory>("All");
  const dragThresholdRef = useRef<{
    spec: InteriorSymbolSpec;
    startX: number;
    startY: number;
    started: boolean;
  } | null>(null);

  const mergedMaterials = useMemo(() => {
    const byCode = new Map<string, Material>();
    for (const m of INTERIOR_FALLBACK_MATERIALS) byCode.set(m.code, m);
    for (const m of materials) byCode.set(m.code, m);
    return Array.from(byCode.values());
  }, [materials]);

  const wallSwatches = useMemo(
    () =>
      mergedMaterials
        .filter((m) => m.code.startsWith("int_paint_") || m.category === "paint")
        .slice(0, 10),
    [mergedMaterials],
  );

  const floorSwatches = useMemo(
    () =>
      mergedMaterials
        .filter(
          (m) =>
            m.code.startsWith("int_floor_") ||
            m.code.startsWith("int_wood_") ||
            ["tile", "wood", "stone"].includes(m.category),
        )
        .slice(0, 10),
    [mergedMaterials],
  );

  const thumbnails = useMemo(
    () => generateInteriorSymbolThumbnails(INTERIOR_SYMBOL_SPECS, mergedMaterials),
    [mergedMaterials],
  );

  const filteredSpecs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return INTERIOR_SYMBOL_SPECS.filter((s) => {
      if (category !== "All" && s.category !== category) return false;
      if (!q) return true;
      return (
        s.label.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
      );
    });
  }, [category, search]);

  const activeRoom =
    interior.rooms.find((r) => r.id === selectedRoomId) ?? interior.rooms[0] ?? null;

  const selectedElement =
    interior.elements.find((el) => el.id === selectedElementId) ?? null;

  const handleCardPointerDown = (
    spec: InteriorSymbolSpec,
    ev: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (readOnly || ev.button !== 0) return;
    const startX = ev.clientX;
    const startY = ev.clientY;
    dragThresholdRef.current = { spec, startX, startY, started: false };

    const onMove = (mev: PointerEvent) => {
      const cur = dragThresholdRef.current;
      if (!cur || cur.started) return;
      const dist = Math.hypot(mev.clientX - cur.startX, mev.clientY - cur.startY);
      if (dist >= 6) {
        cur.started = true;
        cleanup();
        onBeginDragSymbol(cur.spec, mev.clientX, mev.clientY);
      }
    };
    const onUp = () => {
      const cur = dragThresholdRef.current;
      cleanup();
      if (cur && !cur.started) {
        onClickAddSymbol(cur.spec);
      }
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cleanup);
      dragThresholdRef.current = null;
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", cleanup, { passive: true });
  };

  return (
    <div data-testid="interior-studio-panel" className="space-y-4 p-4 text-xs">
      {/* Header & Save */}
      <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-semibold text-charcoal">
            <Armchair className="size-4 text-bronze" />
            Inside Interior Studio
          </p>
          <p className="text-[11px] text-charcoal-500">
            {interior.rooms.length} room{interior.rooms.length === 1 ? "" : "s"} ·{" "}
            {interior.elements.length} item{interior.elements.length === 1 ? "" : "s"}
          </p>
        </div>
        {!readOnly && (
          <Button
            size="sm"
            data-testid="save-interior-btn"
            loading={saving}
            disabled={!dirty || saving}
            icon={<Save className="size-3.5" />}
            onClick={onSaveInterior}
          >
            Save Interior
          </Button>
        )}
      </div>

      {/* AI Furnish All Rooms */}
      {!readOnly && (
        <div className="space-y-2 rounded-xl border border-bronze/25 bg-beige-100/40 p-3">
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-1.5 font-semibold text-charcoal">
              <Sparkles className="size-3.5 text-bronze" />
              AI Furnish All Rooms
            </p>
            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-charcoal-600">
              $0 Instant
            </span>
          </div>
          <div className="grid gap-1.5">
            {AI_FURNISH_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-testid={`ai-furnish-${preset.id.toLowerCase().replace(/\s+/g, "-")}`}
                disabled={Boolean(furnishingPreset)}
                onClick={() => onAiFurnish(preset.id)}
                className="flex items-center justify-between rounded-lg border border-line bg-white px-2.5 py-2 text-left transition-colors hover:border-bronze disabled:opacity-60"
              >
                <span className="min-w-0">
                  <span className="block font-semibold text-charcoal">{preset.label}</span>
                  <span className="block truncate text-[10.5px] text-charcoal-500">
                    {preset.subtitle}
                  </span>
                </span>
                <span className="ml-2 shrink-0 rounded-md bg-mist px-2 py-0.5 text-[10.5px] font-medium text-charcoal-700">
                  {furnishingPreset === preset.id ? "Furnishing…" : "Apply"}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Room Paint & Flooring Editor */}
      {activeRoom && (
        <div className="space-y-2.5 rounded-xl border border-line bg-white p-3">
          <p className="flex items-center gap-1.5 font-semibold text-charcoal">
            <Paintbrush className="size-3.5 text-bronze" />
            Room Finishes
          </p>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Interior rooms">
            {interior.rooms.map((rm) => (
              <button
                key={rm.id}
                type="button"
                role="tab"
                aria-selected={activeRoom.id === rm.id}
                data-testid={`room-pill-${rm.id}`}
                onClick={() => onSelectRoom(rm.id)}
                className={cn(
                  "rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors",
                  activeRoom.id === rm.id
                    ? "border-bronze bg-beige-100/70 text-charcoal"
                    : "border-line bg-mist/60 text-charcoal-600 hover:bg-mist",
                )}
              >
                {rm.name} · F{rm.floor}
              </button>
            ))}
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-charcoal-600">
              <span>Wall paint</span>
              <span className="font-medium text-charcoal">
                {mergedMaterials.find((m) => m.code === activeRoom.wall_paint)?.name ??
                  activeRoom.wall_paint}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {wallSwatches.map((m) => {
                const active = activeRoom.wall_paint === m.code;
                return (
                  <button
                    key={m.code}
                    type="button"
                    disabled={readOnly}
                    title={m.name}
                    aria-label={`Wall paint ${m.name}`}
                    onClick={() =>
                      onUpdateRoomFinish(activeRoom.id, { wall_paint: m.code })
                    }
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full border transition-transform hover:scale-110 disabled:opacity-50",
                      active ? "border-charcoal ring-2 ring-bronze/50" : "border-line",
                    )}
                    style={{ background: m.color_hex }}
                  >
                    {active && <Check className="size-3 text-charcoal drop-shadow" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11px] text-charcoal-600">
              <span>Flooring</span>
              <span className="font-medium text-charcoal">
                {mergedMaterials.find((m) => m.code === activeRoom.flooring)?.name ??
                  activeRoom.flooring}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {floorSwatches.map((m) => {
                const active = activeRoom.flooring === m.code;
                return (
                  <button
                    key={m.code}
                    type="button"
                    disabled={readOnly}
                    title={m.name}
                    aria-label={`Flooring ${m.name}`}
                    data-testid={`floor-swatch-${m.code}`}
                    onClick={() =>
                      onUpdateRoomFinish(activeRoom.id, { flooring: m.code })
                    }
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full border transition-transform hover:scale-110 disabled:opacity-50",
                      active ? "border-charcoal ring-2 ring-bronze/50" : "border-line",
                    )}
                    style={{ background: m.color_hex }}
                  >
                    {active && <Check className="size-3 text-white drop-shadow" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Selected Interior Item Quick Details */}
      {selectedElement && !readOnly && (
        <div className="space-y-2 rounded-xl border border-bronze/40 bg-beige-100/30 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate font-semibold text-charcoal">
              Selected:{" "}
              {INTERIOR_SYMBOL_BY_ID[selectedElement.symbol_id]?.label ??
                selectedElement.symbol_id.replace(/_/g, " ")}
            </p>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={selectedElement.locked ? "Unlock furniture" : "Lock furniture"}
                onClick={() =>
                  onUpdateElement(selectedElement.id, { locked: !selectedElement.locked })
                }
                className="rounded-md border border-line bg-white p-1 text-charcoal-600 hover:bg-mist"
              >
                {selectedElement.locked ? (
                  <Lock className="size-3.5 text-amber-700" />
                ) : (
                  <Unlock className="size-3.5" />
                )}
              </button>
              <button
                type="button"
                aria-label="Delete selected furniture"
                disabled={Boolean(selectedElement.locked)}
                onClick={() => onDeleteElement(selectedElement.id)}
                className="rounded-md border border-line bg-white p-1 text-[#DC2626] hover:bg-red-50 disabled:opacity-40"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-[11px] text-charcoal-600">
            <div className="rounded bg-white px-2 py-1">
              <span className="block text-[10px] text-charcoal-400">Width</span>
              <b>{selectedElement.width.toFixed(2)} m</b>
            </div>
            <div className="rounded bg-white px-2 py-1">
              <span className="block text-[10px] text-charcoal-400">Depth</span>
              <b>{selectedElement.depth.toFixed(2)} m</b>
            </div>
            <div className="rounded bg-white px-2 py-1">
              <span className="block text-[10px] text-charcoal-400">Rotate</span>
              <b>{Math.round(selectedElement.rotation_deg)}°</b>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectElement(null)}
            className="text-[11px] font-medium text-charcoal-500 underline hover:text-charcoal"
          >
            Deselect item
          </button>
        </div>
      )}

      {/* Visual Furniture & Fixture Picker */}
      {!readOnly && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="font-semibold text-charcoal">
              Furniture &amp; Fixtures ({INTERIOR_SYMBOL_SPECS.length})
            </p>
            <span className="text-[10.5px] text-charcoal-500">Drag onto room or click</span>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-charcoal-400" />
            <Input
              aria-label="Search interior furniture"
              placeholder="Search sofa, bed, pooja, chandelier…"
              value={search}
              onChange={(ev) => setSearch(ev.target.value)}
              className="h-8 pl-8 text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {(["All", ...INTERIOR_CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors",
                  category === cat
                    ? "border-charcoal bg-charcoal text-white"
                    : "border-line bg-white text-charcoal-600 hover:bg-mist",
                )}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2">
            {filteredSpecs.map((spec) => {
              const thumb = thumbnails[spec.id];
              return (
                <div
                  key={spec.id}
                  role="button"
                  tabIndex={0}
                  data-testid={`interior-symbol-${spec.id}`}
                  onPointerDown={(ev) => handleCardPointerDown(spec, ev)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      onClickAddSymbol(spec);
                    }
                  }}
                  className="group cursor-grab select-none overflow-hidden rounded-xl border border-line bg-white text-left transition-all hover:border-bronze hover:shadow-sm active:cursor-grabbing"
                >
                  <div className="relative aspect-[4/3] w-full bg-mist">
                    {thumb && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={thumb}
                        alt={spec.label}
                        draggable={false}
                        className="h-full w-full object-cover"
                      />
                    )}
                    <span className="absolute right-1.5 top-1.5 inline-flex size-5 items-center justify-center rounded-full bg-white/90 text-charcoal shadow-xs opacity-0 transition-opacity group-hover:opacity-100">
                      <Plus className="size-3" />
                    </span>
                  </div>
                  <div className="p-2">
                    <p className="truncate text-[11.5px] font-semibold text-charcoal">
                      {spec.label}
                    </p>
                    <p className="text-[10px] text-charcoal-500">
                      {spec.width.toFixed(1)}×{spec.depth.toFixed(1)} m
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
          {filteredSpecs.length === 0 && (
            <p className="rounded-lg bg-mist px-3 py-4 text-center text-xs text-charcoal-500">
              No interior items match &ldquo;{search}&rdquo;.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
