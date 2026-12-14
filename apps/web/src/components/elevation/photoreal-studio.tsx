"use client";

import {
  clampSplitPercent,
  formatPhotorealFilename,
  nudgeSplitPercent,
  type PhotorealEnvironmentPreset,
  type PhotorealLightingMood,
  type PhotorealRenderOut,
  type PhotorealViewMode,
} from "@aes/shared";
import { Camera, Columns2, Download, Loader2, Lock, MoveHorizontal, SlidersHorizontal, Sparkles, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Field, Input, Modal, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, downloadBlob, errorMessage } from "@/lib/utils";

const MOOD_OPTIONS: { value: PhotorealLightingMood; label: string }[] = [
  { value: "daylight", label: "Daylight" },
  { value: "golden_hour", label: "Golden Hour" },
  { value: "dusk", label: "Dusk" },
];

const ENV_OPTIONS: { value: PhotorealEnvironmentPreset; label: string }[] = [
  { value: "indian_residential", label: "Indian Residential" },
  { value: "tropical_garden", label: "Tropical Garden" },
  { value: "urban_modern", label: "Urban Modern" },
  { value: "minimal_courtyard", label: "Minimal Courtyard" },
];

const VIEW_MODES: { value: PhotorealViewMode; label: string; icon: typeof SlidersHorizontal }[] = [
  { value: "split", label: "Split Slider", icon: SlidersHorizontal },
  { value: "side_by_side", label: "Side-by-Side", icon: Columns2 },
  { value: "photoreal_only", label: "Photoreal Only", icon: Square },
];

function formatEngineLabel(engine: string): string {
  return engine === "stability_control_structure" ? "Stability Control" : "Studio Photoreal Local";
}

export function PhotorealStudioModal({
  open,
  onClose,
  elevationId,
  elevationName,
  projectName,
  initialMood,
  sourceDataUrl,
  depthImageBase64,
  normalImageBase64,
  onRecapture,
  onRecaptureMaps,
}: {
  open: boolean;
  onClose: () => void;
  elevationId: string;
  elevationName: string;
  projectName: string;
  initialMood: PhotorealLightingMood;
  sourceDataUrl: string | null;
  depthImageBase64?: string | null;
  normalImageBase64?: string | null;
  onRecapture: () => Promise<string | null>;
  onRecaptureMaps?: () => Promise<{
    snapshotDataUrl: string;
    depthImageBase64?: string | null;
    normalImageBase64?: string | null;
  } | null>;
}) {
  const toast = useToast();
  const [mood, setMood] = useState<PhotorealLightingMood>(initialMood);
  const [envPreset, setEnvPreset] = useState<PhotorealEnvironmentPreset>("indian_residential");
  const [controlStrength, setControlStrength] = useState<number>(82);
  const [notes, setNotes] = useState("");
  const [rendering, setRendering] = useState(false);
  const [recapturing, setRecapturing] = useState(false);
  const [history, setHistory] = useState<PhotorealRenderOut[]>([]);
  const [activeRender, setActiveRender] = useState<PhotorealRenderOut | null>(null);
  const [viewMode, setViewMode] = useState<PhotorealViewMode>("split");
  const [split, setSplit] = useState(50);
  const [downloading, setDownloading] = useState(false);
  const sliderBoxRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api.elevations
      .photorealRenders(elevationId)
      .then((items) => {
        if (!alive) return;
        setHistory(items);
        if (items.length > 0) {
          setActiveRender((cur) => cur ?? items[0]);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, elevationId]);

  useEffect(() => () => dragCleanupRef.current?.(), []);

  const handleRender = async () => {
    if (rendering) return;
    let snapshot = sourceDataUrl;
    let depthMap = depthImageBase64 ?? null;
    let normalMap = normalImageBase64 ?? null;
    if (!snapshot) {
      if (onRecaptureMaps) {
        const captured = await onRecaptureMaps();
        snapshot = captured?.snapshotDataUrl ?? null;
        depthMap = captured?.depthImageBase64 ?? depthMap;
        normalMap = captured?.normalImageBase64 ?? normalMap;
      } else {
        snapshot = await onRecapture();
      }
    }
    if (!snapshot) {
      toast.error("Could not capture a clean 3D snapshot");
      return;
    }
    setRendering(true);
    try {
      const res = await api.elevations.photorealRender(elevationId, {
        snapshot_data_url: snapshot,
        ...(depthMap ? { depth_image_base64: depthMap } : {}),
        ...(normalMap ? { normal_image_base64: normalMap } : {}),
        lighting_mood: mood,
        environment_preset: envPreset,
        control_strength: controlStrength / 100,
        custom_notes: notes.trim() || null,
      });
      setActiveRender(res);
      setHistory((prev) => [res, ...prev.filter((x) => x.id !== res.id)]);
      setSplit(50);
      toast.success("Photorealistic render ready");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRendering(false);
    }
  };

  const handleRecapture = async () => {
    if (recapturing) return;
    setRecapturing(true);
    try {
      const nextUrl = onRecaptureMaps ? (await onRecaptureMaps())?.snapshotDataUrl ?? null : await onRecapture();
      if (nextUrl) {
        setActiveRender(null);
        toast.info("Captured current 3D camera angle");
      }
    } finally {
      setRecapturing(false);
    }
  };

  const handleDownload = async () => {
    if (!activeRender || downloading) return;
    setDownloading(true);
    try {
      const resp = await fetch(activeRender.photoreal_url, { credentials: "same-origin" });
      if (!resp.ok) throw new Error("Could not download photoreal PNG");
      const blob = await resp.blob();
      downloadBlob(blob, formatPhotorealFilename(projectName, elevationName, activeRender.lighting_mood));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const box = sliderBoxRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const pct = ((clientX - box.left) / box.width) * 100;
    setSplit(clampSplitPercent(pct));
  }, []);

  const startSliderDrag = (ev: React.PointerEvent<HTMLElement>) => {
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    ev.preventDefault();
    dragCleanupRef.current?.();
    updateSplitFromClientX(ev.clientX);

    let rafId: number | null = null;
    let pendingX = ev.clientX;

    const onMove = (mev: PointerEvent) => {
      pendingX = mev.clientX;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        updateSplitFromClientX(pendingX);
      });
    };

    const cleanup = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", cleanup, { passive: true });
    window.addEventListener("pointercancel", cleanup, { passive: true });
  };

  const beforeSrc = activeRender?.source_snapshot_url ?? sourceDataUrl;
  const afterSrc = activeRender?.photoreal_url ?? null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Photorealistic Render Studio"
      description="Structure-locked architectural visualisation from your exact 3D camera angle."
      size="xl"
    >
      <div className="space-y-4" data-testid="photoreal-studio-modal">
        {/* Controls */}
        <div className="grid gap-3 rounded-xl border border-line bg-warm p-3 lg:grid-cols-2">
          <div className="space-y-2.5">
            <div>
              <p className="mb-1 text-xs font-medium text-charcoal-600">Lighting Mood</p>
              <div role="group" aria-label="Photoreal lighting mood" className="flex flex-wrap gap-1.5">
                {MOOD_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={mood === opt.value}
                    onClick={() => setMood(opt.value)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                      mood === opt.value
                        ? "border-charcoal bg-charcoal text-white"
                        : "border-line bg-white text-charcoal-600 hover:bg-mist",
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1 text-xs font-medium text-charcoal-600">Environment Backdrop</p>
              <div role="group" aria-label="Environment backdrop" className="flex flex-wrap gap-1.5">
                {ENV_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={envPreset === opt.value}
                    onClick={() => setEnvPreset(opt.value)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                      envPreset === opt.value
                        ? "border-bronze bg-beige-100 text-charcoal"
                        : "border-line bg-white text-charcoal-600 hover:bg-mist",
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <label htmlFor="photoreal_lock_slider" className="block text-xs text-charcoal-600">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 font-medium" title="Higher lock preserves every wall, door & window edge strictly">
                  <Lock className="size-3 text-bronze" aria-hidden="true" />
                  Structure Lock Strength
                </span>
                <b className="font-semibold text-charcoal">{controlStrength}%</b>
              </div>
              <input
                id="photoreal_lock_slider"
                type="range"
                min={65}
                max={95}
                step={1}
                value={controlStrength}
                title="Higher lock preserves every wall, door & window edge strictly"
                onChange={(ev) => setControlStrength(Number(ev.target.value))}
                className="mt-1.5 w-full accent-bronze"
              />
              <span className="mt-0.5 block text-[11px] text-charcoal-400">
                Higher lock preserves every wall, door &amp; window edge strictly
              </span>
            </label>

            <Field label="Optional styling notes" htmlFor="photoreal_notes">
              <Input
                id="photoreal_notes"
                placeholder="e.g. soft morning shadows, lush tropical palms"
                value={notes}
                onChange={(ev) => setNotes(ev.target.value)}
                className="h-9"
              />
            </Field>
          </div>
        </div>

        {/* Action Bar + View Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="accent"
              disabled={rendering}
              onClick={handleRender}
              icon={rendering ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            >
              {rendering ? "Locking 3D structure edges → Rendering photoreal view..." : "Render Photoreal View"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={recapturing}
              disabled={rendering}
              onClick={handleRecapture}
              icon={<Camera className="size-3.5" />}
            >
              Re-capture Current 3D Angle
            </Button>
            {activeRender && (
              <Button
                size="sm"
                variant="secondary"
                loading={downloading}
                onClick={handleDownload}
                icon={<Download className="size-3.5" />}
              >
                Download PNG
              </Button>
            )}
          </div>

          {activeRender && (
            <div role="group" aria-label="Photoreal view mode" className="flex rounded-lg border border-line bg-mist/70 p-0.5 text-xs">
              {VIEW_MODES.map((vm) => (
                <button
                  key={vm.value}
                  type="button"
                  aria-pressed={viewMode === vm.value}
                  onClick={() => setViewMode(vm.value)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
                    viewMode === vm.value ? "bg-white text-charcoal shadow-xs" : "text-charcoal-500 hover:text-charcoal",
                  )}
                >
                  <vm.icon className="size-3.5" />
                  {vm.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Interactive Comparison / Preview Stage */}
        {activeRender && beforeSrc && afterSrc ? (
          <div className="space-y-2">
            {viewMode === "split" && (
              <div
                ref={sliderBoxRef}
                data-testid="photoreal-split-stage"
                onPointerDown={startSliderDrag}
                className="relative aspect-[16/10] w-full cursor-ew-resize overflow-hidden rounded-xl border border-line bg-charcoal/5 select-none"
              >
                {/* After: Photoreal Render */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={afterSrc}
                  alt="Photorealistic elevation render"
                  data-testid="photoreal-after-img"
                  draggable={false}
                  className="absolute inset-0 h-full w-full object-contain"
                />

                {/* Before: 3D Model (Structure Locked) */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={beforeSrc}
                  alt="3D model structure-locked snapshot"
                  data-testid="photoreal-before-img"
                  draggable={false}
                  className="absolute inset-0 h-full w-full object-contain"
                  style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
                />

                {/* Corner Badges */}
                <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-charcoal/85 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm backdrop-blur-xs">
                  3D Model (Structure Locked)
                </span>
                <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-bronze/95 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm backdrop-blur-xs">
                  Photoreal Render · {formatEngineLabel(activeRender.engine)}
                </span>

                {/* Vertical Split Divider & Grab Handle */}
                <div
                  className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.45)]"
                  style={{ left: `${split}%` }}
                />
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Before and after comparison slider"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(split)}
                  data-testid="photoreal-split-handle"
                  onPointerDown={startSliderDrag}
                  onKeyDown={(ev) => {
                    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
                      ev.preventDefault();
                      setSplit((cur) => nudgeSplitPercent(cur, ev.key, ev.shiftKey));
                    }
                  }}
                  style={{ left: `${split}%` }}
                  className="absolute top-1/2 z-10 flex size-9 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border-2 border-white bg-charcoal text-white shadow-lg focus:outline-none focus:ring-2 focus:ring-bronze"
                >
                  <MoveHorizontal className="size-4" aria-hidden="true" />
                </div>
              </div>
            )}

            {viewMode === "side_by_side" && (
              <div data-testid="photoreal-side-by-side" className="grid gap-3 sm:grid-cols-2">
                <div className="relative overflow-hidden rounded-xl border border-line bg-mist">
                  <span className="absolute left-2.5 top-2.5 rounded-full bg-charcoal/85 px-2 py-0.5 text-[10px] font-semibold text-white">
                    3D Model (Structure Locked)
                  </span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={beforeSrc} alt="3D model structure-locked snapshot" className="aspect-[16/10] w-full object-contain" />
                </div>
                <div className="relative overflow-hidden rounded-xl border border-line bg-mist">
                  <span className="absolute left-2.5 top-2.5 rounded-full bg-bronze/95 px-2 py-0.5 text-[10px] font-semibold text-white">
                    Photoreal Render · {formatEngineLabel(activeRender.engine)}
                  </span>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={afterSrc} alt="Photorealistic elevation render" className="aspect-[16/10] w-full object-contain" />
                </div>
              </div>
            )}

            {viewMode === "photoreal_only" && (
              <div data-testid="photoreal-only-stage" className="relative overflow-hidden rounded-xl border border-line bg-mist">
                <span className="absolute right-3 top-3 rounded-full bg-bronze/95 px-2.5 py-1 text-[11px] font-semibold text-white">
                  Photoreal Render · {formatEngineLabel(activeRender.engine)}
                </span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={afterSrc} alt="Photorealistic elevation render" className="aspect-[16/10] w-full object-contain" />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-charcoal-500">
              <span className="flex items-center gap-1.5">
                <Badge tone="bronze">{formatEngineLabel(activeRender.engine)}</Badge>
                {activeRender.conditioning_maps && activeRender.conditioning_maps.length > 0 && (
                  <Badge tone="info" className="capitalize">
                    {activeRender.conditioning_maps.join(" + ")} lock
                  </Badge>
                )}
                <span>{activeRender.structure_lock_note}</span>
              </span>
              <span className="capitalize">
                {activeRender.lighting_mood.replace("_", " ")} · {activeRender.environment_preset.replace("_", " ")}
              </span>
            </div>
          </div>
        ) : beforeSrc ? (
          <div className="relative overflow-hidden rounded-xl border border-line bg-mist">
            <span className="absolute left-3 top-3 rounded-full bg-charcoal/85 px-2.5 py-1 text-[11px] font-semibold text-white">
              Captured 3D Camera Angle (Ready to Render)
            </span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={beforeSrc} alt="Captured 3D model snapshot" className="aspect-[16/10] w-full object-contain" />
          </div>
        ) : null}

        {/* Render History Strip */}
        {history.length > 0 && (
          <div className="space-y-1.5 border-t border-line pt-3" data-testid="photoreal-history-strip">
            <p className="text-xs font-semibold text-charcoal-600">Render History ({history.length})</p>
            <div className="scroll-thin flex gap-2 overflow-x-auto pb-1">
              {history.map((item) => {
                const isSelected = activeRender?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveRender(item);
                      setSplit(50);
                    }}
                    className={cn(
                      "w-32 shrink-0 overflow-hidden rounded-lg border text-left transition-all",
                      isSelected ? "border-bronze ring-2 ring-bronze/35" : "border-line hover:border-charcoal-300",
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.photoreal_url} alt={`${item.lighting_mood} render`} className="h-16 w-full object-cover" />
                    <div className="px-2 py-1 text-[10px]">
                      <p className="truncate font-semibold capitalize text-charcoal">{item.lighting_mood.replace("_", " ")}</p>
                      <p className="truncate text-charcoal-400">{Math.round(item.control_strength * 100)}% lock</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
