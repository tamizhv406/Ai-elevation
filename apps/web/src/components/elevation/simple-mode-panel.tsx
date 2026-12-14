"use client";

import type { BalconyStyle, ElevationDesign, Material, Zone } from "@aes/shared";
import { Palette, Sparkles, Wand2 } from "lucide-react";
import type { LightingMood } from "@/components/three/building-viewer";
import { Badge, Button } from "@/components/ui";
import { cn } from "@/lib/utils";

export interface SimpleMakeoverPreset {
  id: string;
  label: string;
  subtitle: string;
  swatches: [string, string, string];
  style: string;
  balconyStyle: BalconyStyle;
  lightingMood: LightingMood;
  colorTempK: number;
  zones: Partial<Record<Zone, string>>;
}

export const SIMPLE_MAKEOVER_PRESETS: SimpleMakeoverPreset[] = [
  {
    id: "modern_villa",
    label: "Modern Villa",
    subtitle: "Charcoal ribs · WPC teak · frosted glass",
    swatches: ["#F4F1EA", "#2B2E33", "#A06D3E"],
    style: "modern",
    balconyStyle: "glass",
    lightingMood: "dusk",
    colorTempK: 2800,
    zones: {
      walls_primary: "paint_warm_white",
      walls_secondary: "cladding_charcoal_ribbed",
      accent: "cladding_wpc_teak_fluted",
      parapet: "paint_charcoal",
      trim: "metal_black_ms",
      glass: "glass_tinted_frosted",
      railing: "glass_tinted_frosted",
      plinth: "stone_kadappa_black",
      roof: "roof_slate_grey",
    },
  },
  {
    id: "chettinad_heritage",
    label: "Chettinad Heritage",
    subtitle: "Athangudi · Mangalore tile · Burma teak",
    swatches: ["#EDE6DA", "#9E4D36", "#8B5A2B"],
    style: "traditional_indian",
    balconyStyle: "jaali",
    lightingMood: "dusk",
    colorTempK: 2700,
    zones: {
      walls_primary: "texture_weather_coat",
      walls_secondary: "tile_athangudi_veranda",
      accent: "wood_teak",
      parapet: "stone_sandstone_beige",
      trim: "wood_teak",
      railing: "tile_terracotta_jaali",
      plinth: "stone_flame_granite",
      roof: "roof_terracotta_mangalore_tile",
    },
  },
  {
    id: "kerala_tropical",
    label: "Kerala Tropical",
    subtitle: "Weather coat · teak louvers · clay roof",
    swatches: ["#EDE6DA", "#A06D3E", "#B25332"],
    style: "tropical",
    balconyStyle: "glass",
    lightingMood: "golden",
    colorTempK: 3000,
    zones: {
      walls_primary: "texture_weather_coat",
      walls_secondary: "cladding_wpc_teak_fluted",
      accent: "wood_teak_louvers_h",
      parapet: "paint_warm_white",
      trim: "wood_teak",
      railing: "glass_clear",
      plinth: "stone_flame_granite",
      roof: "roof_terracotta_mangalore_tile",
    },
  },
  {
    id: "minimalist_timber",
    label: "Minimalist Timber",
    subtitle: "White precast · walnut accent · granite plinth",
    swatches: ["#E4E2DD", "#A06D3E", "#4B4E52"],
    style: "minimalist",
    balconyStyle: "glass",
    lightingMood: "daylight",
    colorTempK: 3100,
    zones: {
      walls_primary: "concrete_white_precast",
      walls_secondary: "cladding_wpc_teak_fluted",
      accent: "wood_hpl_walnut",
      parapet: "paint_warm_white",
      trim: "metal_black_ms",
      railing: "glass_clear",
      plinth: "stone_flame_granite",
      roof: "roof_metal_standing_seam",
    },
  },
  {
    id: "budget_clean",
    label: "Budget Clean",
    subtitle: "Crisp exterior paints · clean steel rail",
    swatches: ["#F4F1EA", "#D8C7AE", "#5B6B7C"],
    style: "budget_friendly",
    balconyStyle: "metal",
    lightingMood: "daylight",
    colorTempK: 3200,
    zones: {
      walls_primary: "paint_warm_white",
      walls_secondary: "paint_sand",
      accent: "paint_slate_blue",
      parapet: "paint_warm_white",
      trim: "paint_cool_grey",
      railing: "metal_black_ms",
      window_frames: "metal_upvc_white",
      plinth: "tile_ceramic_grey",
      roof: "roof_metal_standing_seam",
    },
  },
];

const SIMPLE_MATERIAL_SLOTS: {
  zone: Zone;
  label: string;
  categories: string[];
}[] = [
  { zone: "walls_primary", label: "Outer Walls", categories: ["paint", "texture", "concrete", "stone"] },
  { zone: "accent", label: "Accent Wood / Stone", categories: ["cladding", "wood", "stone", "tile"] },
  { zone: "railing", label: "Balcony Railing", categories: ["glass", "metal", "tile"] },
  { zone: "roof", label: "Roof", categories: ["roofing", "concrete"] },
];

export function SimpleModePanel({
  design,
  materials,
  photorealDisabled,
  photorealLoading,
  onApplyPreset,
  onPickMaterial,
  onTintZone,
  onRunCopilotPrompt,
  onOpenPhotoreal,
  onSwitchToPro,
}: {
  design: ElevationDesign;
  materials: Material[];
  photorealDisabled: boolean;
  photorealLoading: boolean;
  onApplyPreset: (preset: SimpleMakeoverPreset) => void;
  onPickMaterial: (zone: Zone, code: string) => void;
  onTintZone: (zone: Zone, hex: string | null) => void;
  onRunCopilotPrompt: () => void;
  onOpenPhotoreal: () => void;
  onSwitchToPro: () => void;
}) {
  const knownCodes = new Set(materials.map((m) => m.code));

  return (
    <div data-testid="simple-mode-panel" className="space-y-4 p-4">
      <div className="flex items-center justify-between gap-2 rounded-xl border border-bronze/25 bg-beige-100/35 px-3 py-2">
        <div>
          <p className="text-xs font-semibold text-charcoal">Homeowner Simple Mode</p>
          <p className="text-[11px] text-charcoal-500">3 easy steps — zero complex CAD jargon</p>
        </div>
        <button
          type="button"
          onClick={onSwitchToPro}
          className="text-[11px] font-medium text-bronze hover:underline"
        >
          Pro Studio →
        </button>
      </div>

      {/* Step 1: 1-Tap Full Style Makeover Cards */}
      <section className="space-y-2" data-testid="simple-makeover-cards">
        <div className="flex items-center gap-1.5">
          <Badge tone="bronze">1</Badge>
          <p className="text-xs font-semibold text-charcoal">1-Tap Style Makeover</p>
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          {SIMPLE_MAKEOVER_PRESETS.map((preset) => {
            const active =
              design.style === preset.style &&
              (!preset.zones.walls_primary || design.zones.walls_primary === preset.zones.walls_primary);
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`simple-preset-${preset.id}`}
                aria-pressed={active}
                onClick={() => onApplyPreset(preset)}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors",
                  active
                    ? "border-bronze bg-beige-100/60 ring-1 ring-bronze/40"
                    : "border-line bg-white hover:border-bronze/60 hover:bg-mist/50",
                )}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-charcoal">{preset.label}</p>
                  <p className="truncate text-[11px] text-charcoal-500">{preset.subtitle}</p>
                </div>
                <span className="flex shrink-0 -space-x-1">
                  {preset.swatches.map((hex) => (
                    <span
                      key={hex}
                      className="size-4 rounded-full border border-white shadow-xs"
                      style={{ background: hex }}
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Step 2: Easy Colors & Indian Materials */}
      <section className="space-y-2 border-t border-line pt-3" data-testid="simple-easy-materials">
        <div className="flex items-center gap-1.5">
          <Badge tone="bronze">2</Badge>
          <p className="text-xs font-semibold text-charcoal">Easy Colors &amp; Indian Materials</p>
        </div>
        <div className="space-y-2.5">
          {SIMPLE_MATERIAL_SLOTS.map((slot) => {
            const code = design.zones[slot.zone];
            const current = materials.find((m) => m.code === code);
            const tint = design.palette?.[slot.zone];
            const options = materials
              .filter((m) => slot.categories.includes(m.category) && (knownCodes.size === 0 || knownCodes.has(m.code)))
              .slice(0, 12);
            return (
              <div key={slot.zone} className="rounded-xl border border-line bg-white p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-charcoal">{slot.label}</p>
                    <p className="truncate text-[11px] text-charcoal-500">
                      {current?.name ?? code}
                      {tint ? " · custom tint" : ""}
                    </p>
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] text-charcoal-500">
                    <Palette className="size-3" />
                    <input
                      type="color"
                      aria-label={`${slot.label} custom color`}
                      value={tint ?? current?.color_hex ?? "#E8E2D6"}
                      onChange={(ev) => onTintZone(slot.zone, ev.target.value)}
                      className="h-6 w-7 cursor-pointer rounded border border-line"
                    />
                  </label>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {options.map((m) => (
                    <button
                      key={m.code}
                      type="button"
                      title={m.name}
                      aria-label={`${slot.label}: ${m.name}`}
                      aria-pressed={m.code === code}
                      onClick={() => onPickMaterial(slot.zone, m.code)}
                      className={cn(
                        "size-5.5 rounded-md border transition-transform hover:scale-110",
                        m.code === code ? "border-charcoal ring-2 ring-bronze/50" : "border-line",
                      )}
                      style={{ background: m.color_hex }}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Step 3: AI Copilot & Photoreal Render Quick CTA */}
      <section className="space-y-2 border-t border-line pt-3" data-testid="simple-ai-photoreal-cta">
        <div className="flex items-center gap-1.5">
          <Badge tone="bronze">3</Badge>
          <p className="text-xs font-semibold text-charcoal">AI Copilot &amp; Photoreal Render</p>
        </div>
        <div className="grid grid-cols-1 gap-2">
          <Button size="sm" variant="secondary" icon={<Wand2 className="size-3.5 text-bronze" />} onClick={onRunCopilotPrompt}>
            Suggest Bold Look with AI Copilot
          </Button>
          <Button
            size="sm"
            variant="accent"
            loading={photorealLoading}
            disabled={photorealDisabled}
            icon={<Sparkles className="size-3.5" />}
            onClick={onOpenPhotoreal}
          >
            Render Photoreal Preview
          </Button>
        </div>
      </section>
    </div>
  );
}
