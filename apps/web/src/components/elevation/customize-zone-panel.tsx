"use client";

import {
  findSymbolSpec,
  type CustomizeZoneId,
  type ElevationDesign,
  type ElevationVersion,
  type Material,
  type Zone,
  type ZoneDefinition,
  type ZoneOption,
} from "@aes/shared";
import { Check, Layers, Loader2, Shuffle, Undo2, Wand2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getCachedSymbolThumbnail, render2DSymbolFallback } from "@/components/three/symbol-thumbnail";
import { Badge, Button, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, errorMessage } from "@/lib/utils";

const BUDGET_BADGE: Record<ZoneOption["budget_tier"], { label: string; cls: string }> = {
  low: { label: "Budget", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  medium: { label: "Standard", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  high: { label: "Signature", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
};

const ZONE_SLOT_BY_CUSTOMIZE_ID: Record<CustomizeZoneId, Zone[]> = {
  ground_floor: ["plinth"],
  entrance: ["door"],
  windows: ["window_frames", "glass"],
  balcony: ["railing"],
  parapet: ["parapet"],
  roof: ["roof"],
  columns: ["walls_secondary", "accent"],
};

/** Create an immediate non-destructive 3D preview design when selecting a zone option card. */
export function buildZonePreviewDesign(
  base: ElevationDesign,
  zoneId: CustomizeZoneId,
  option: ZoneOption,
  facade: "front" | "all",
): ElevationDesign {
  const next: ElevationDesign = JSON.parse(JSON.stringify(base));
  const targetSlots = ZONE_SLOT_BY_CUSTOMIZE_ID[zoneId] ?? [];
  if (facade === "all") {
    next.palette = { ...(next.palette ?? {}) };
    for (const slot of targetSlots) {
      next.palette[slot] = option.preview_swatch;
    }
  } else {
    next.facade_zones = { ...(next.facade_zones ?? {}) };
    next.palette = { ...(next.palette ?? {}) };
    for (const slot of targetSlots) {
      next.palette[slot] = option.preview_swatch;
    }
  }

  if (zoneId === "balcony") {
    if (option.id.includes("glass")) next.balcony_style = "glass";
    else if (option.id.includes("ms")) next.balcony_style = "metal";
    else next.balcony_style = "jaali";
  }

  if (zoneId === "parapet") {
    const style = option.id.includes("glass")
      ? "glass_railing"
      : option.id.includes("louver")
        ? "louvered"
        : option.id.includes("stepped")
          ? "stepped"
          : "solid";
    next.parapet_config = {
      ...(next.parapet_config ?? { style: "solid", height_m: 0.9, coping_cap: true }),
      style,
    };
  }

  if (zoneId === "roof") {
    const profile = option.id.includes("gable")
      ? "gable"
      : option.id.includes("hip")
        ? "hip"
        : "flat";
    next.roof_override = {
      ...(next.roof_override ?? { ridge_trim: true }),
      profile,
      pitch_deg: profile === "flat" ? 0 : 22,
      overhang_m: profile === "flat" ? 0.35 : 0.8,
    };
  }

  return next;
}

function optionPreviewUrl(opt: ZoneOption): string {
  const spec = findSymbolSpec(opt.preview_symbol);
  if (!spec) {
    return "";
  }
  return getCachedSymbolThumbnail(spec) ?? render2DSymbolFallback(spec, opt.preview_swatch);
}

interface CustomizeZonePanelProps {
  elevationId: string;
  design: ElevationDesign;
  materials: Material[];
  readOnly: boolean;
  facadeScope: "front" | "all";
  onFacadeScopeChange: (scope: "front" | "all") => void;
  initialZones?: ZoneDefinition[];
  canUndoApplied: boolean;
  isPreviewActive: boolean;
  onPreviewDesign: (preview: ElevationDesign | null) => void;
  onAppliedVersion: (version: ElevationVersion, prevVersionId: string | null) => void;
  currentVersionId: string | null;
  onUndo: () => void | Promise<void>;
  onOpenMixer: () => void;
  canMix: boolean;
}

export function CustomizeZonePanel({
  elevationId,
  design,
  readOnly,
  facadeScope,
  onFacadeScopeChange,
  initialZones,
  canUndoApplied,
  isPreviewActive,
  onPreviewDesign,
  onAppliedVersion,
  currentVersionId,
  onUndo,
  onOpenMixer,
  canMix,
}: CustomizeZonePanelProps) {
  const toast = useToast();
  const [zones, setZones] = useState<ZoneDefinition[]>(initialZones ?? []);
  const [loading, setLoading] = useState(!initialZones);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeZoneId, setActiveZoneId] = useState<CustomizeZoneId>("balcony");
  const [selectedOption, setSelectedOption] = useState<ZoneOption | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (initialZones && initialZones.length > 0) {
      return;
    }
    let alive = true;
    api.elevations
      .getZoneOptions()
      .then((list) => {
        if (!alive) return;
        setZones(list);
        if (list.length > 0 && !list.some((z) => z.id === activeZoneId)) {
          setActiveZoneId(list[0].id);
        }
        setLoadError(null);
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialZones]);

  const activeZone = useMemo(
    () => zones.find((z) => z.id === activeZoneId) ?? zones[0] ?? null,
    [zones, activeZoneId],
  );

  const handleSelectZone = (zoneId: CustomizeZoneId) => {
    setActiveZoneId(zoneId);
    setSelectedOption(null);
    onPreviewDesign(null);
  };

  const handleSelectOption = (opt: ZoneOption) => {
    if (readOnly || !activeZone) return;
    setSelectedOption(opt);
    onPreviewDesign(buildZonePreviewDesign(design, activeZone.id, opt, facadeScope));
  };

  const handleApply = async () => {
    if (readOnly || !activeZone || !selectedOption) return;
    setApplying(true);
    try {
      const saved = await api.elevations.applyZone(elevationId, {
        zone: activeZone.id,
        option_id: selectedOption.id,
        facade: facadeScope,
      });
      onPreviewDesign(null);
      setSelectedOption(null);
      onAppliedVersion(saved, currentVersionId);
      toast.success(`Applied ${selectedOption.label} (v${saved.version_number})`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setApplying(false);
    }
  };

  const handleUndo = () => {
    if (isPreviewActive) {
      setSelectedOption(null);
      onPreviewDesign(null);
      return;
    }
    void onUndo();
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-line bg-mist/60 p-4 text-xs text-charcoal-500">
        <Loader2 className="size-4 animate-spin text-bronze" />
        Loading architectural zone presets…
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50/70 p-3 text-xs text-red-700">
        Could not load zone presets: {loadError}
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="customize-zone-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-mist/60 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <Wand2 className="size-3.5 text-bronze" />
          <span className="text-xs font-semibold text-charcoal">Zone Customizer</span>
        </div>
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Customize facade scope"
            value={facadeScope}
            disabled={readOnly}
            onChange={(ev) => {
              const nextScope = ev.target.value as "front" | "all";
              onFacadeScopeChange(nextScope);
              if (selectedOption && activeZone) {
                onPreviewDesign(buildZonePreviewDesign(design, activeZone.id, selectedOption, nextScope));
              }
            }}
            className="h-7 rounded-md border border-line bg-white px-2 text-[11px] font-medium text-charcoal"
          >
            <option value="front">Front facade</option>
            <option value="all">All facades</option>
          </select>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={readOnly || !canMix}
            onClick={onOpenMixer}
            title={canMix ? "Blend zones from another concept in this project" : "Generate at least 2 concepts in this project to mix"}
            className="h-7 px-2 text-[11px]"
          >
            <Shuffle className="size-3" />
            Mix with another design
          </Button>
        </div>
      </div>

      {/* Zone chips */}
      <div role="tablist" aria-label="Architecture zones" className="flex flex-wrap gap-1.5">
        {zones.map((z) => {
          const active = activeZone?.id === z.id;
          return (
            <button
              key={z.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSelectZone(z.id)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                active
                  ? "border-bronze bg-beige-100 text-charcoal shadow-xs"
                  : "border-line bg-white text-charcoal-600 hover:border-charcoal-300 hover:bg-mist",
              )}
            >
              {z.label}
            </button>
          );
        })}
      </div>

      {activeZone && (
        <div className="space-y-2.5">
          <p className="text-[11px] leading-relaxed text-charcoal-500">
            {activeZone.description}
          </p>

          {/* Horizontal option carousel */}
          <div
            data-testid="zone-options-carousel"
            className="flex gap-2.5 overflow-x-auto pb-2"
          >
            {activeZone.options.map((opt) => {
              const selected = selectedOption?.id === opt.id;
              const thumbUrl = optionPreviewUrl(opt);
              const tier = BUDGET_BADGE[opt.budget_tier];
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={readOnly}
                  onClick={() => handleSelectOption(opt)}
                  data-testid={`zone-option-${opt.id}`}
                  aria-pressed={selected}
                  className={cn(
                    "flex w-52 shrink-0 flex-col rounded-xl border bg-white p-2.5 text-left transition-all",
                    selected
                      ? "border-bronze ring-2 ring-bronze/30 shadow-sm"
                      : "border-line hover:border-bronze/40 hover:shadow-xs",
                    readOnly && "cursor-not-allowed opacity-70",
                  )}
                >
                  <div className="relative mb-2 flex h-20 w-full items-center justify-center overflow-hidden rounded-lg border border-line/70 bg-mist/50">
                    {thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumbUrl} alt={opt.label} className="h-full w-full object-contain p-1" />
                    ) : (
                      <Layers className="size-6 text-charcoal-400" />
                    )}
                    <span
                      className="absolute bottom-1.5 left-1.5 size-4 rounded-full border border-white shadow-xs"
                      style={{ backgroundColor: opt.preview_swatch }}
                      title={`Finish tone ${opt.preview_swatch}`}
                    />
                    <span
                      className={cn(
                        "absolute right-1.5 top-1.5 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold",
                        tier.cls,
                      )}
                    >
                      {tier.label}
                    </span>
                  </div>
                  <p className="line-clamp-1 text-xs font-semibold text-charcoal">{opt.label}</p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-charcoal-500">
                    {opt.description}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Live preview & Apply/Undo action bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2">
            <div className="min-w-0 text-[11px]">
              {selectedOption ? (
                <span className="font-medium text-charcoal">
                  Previewing: <span className="text-bronze">{selectedOption.label}</span>
                </span>
              ) : (
                <span className="text-charcoal-500">
                  Click any card to preview in 3D, then click Apply.
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={readOnly || (!isPreviewActive && !canUndoApplied) || applying}
                onClick={handleUndo}
              >
                <Undo2 className="size-3.5" />
                Undo
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={readOnly || !selectedOption || applying}
                onClick={() => void handleApply()}
              >
                {applying ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                Apply
              </Button>
            </div>
          </div>

          {selectedOption && (
            <div className="flex items-center gap-1.5 text-[10.5px] text-charcoal-500">
              <Badge tone="neutral" className="text-[10px]">
                {facadeScope === "front" ? "Front facade" : "All facades"}
              </Badge>
              <span>Saves as a new immutable version (respects locked elements & openings).</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
