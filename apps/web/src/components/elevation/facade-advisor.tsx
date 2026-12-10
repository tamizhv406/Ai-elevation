"use client";

import {
  advisorScoreTone,
  sortAdvisorRecommendations,
  type ClimateZone,
  type ElevationDesign,
  type FacadeAdvisorResponse,
  type FacingDirection,
  type StructureGeometry,
} from "@aes/shared";
import { AlertTriangle, Compass, Info, Lightbulb, Loader2, RefreshCw, Sparkles, Sun, Wind } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, errorMessage } from "@/lib/utils";

export const FACING_OPTIONS: { short: string; value: FacingDirection }[] = [
  { short: "N", value: "North" },
  { short: "NE", value: "North-East" },
  { short: "E", value: "East" },
  { short: "SE", value: "South-East" },
  { short: "S", value: "South" },
  { short: "SW", value: "South-West" },
  { short: "W", value: "West" },
  { short: "NW", value: "North-West" },
];

export const CLIMATE_OPTIONS: { value: ClimateZone; label: string }[] = [
  { value: "hot_humid", label: "Hot & Humid" },
  { value: "hot_dry", label: "Hot & Dry" },
  { value: "composite", label: "Composite" },
  { value: "moderate", label: "Moderate" },
];

export function FacadeAdvisorPanel({
  elevationId,
  design,
  geometry,
  facing,
  onFacingChange,
  climate,
  onClimateChange,
  copilotLoading,
  onApplyFix,
}: {
  elevationId: string;
  design: ElevationDesign;
  geometry: StructureGeometry;
  facing: FacingDirection;
  onFacingChange: (dir: FacingDirection) => void;
  climate: ClimateZone;
  onClimateChange: (zone: ClimateZone) => void;
  copilotLoading: boolean;
  onApplyFix: (quickFixPrompt: string) => void;
}) {
  const toast = useToast();
  const [report, setReport] = useState<FacadeAdvisorResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // Key off structural & visible element fields so debounced audit runs automatically without stale state
  const auditFingerprint = JSON.stringify({
    elevationId,
    facing,
    climate,
    refreshTick,
    style: design.style,
    budget: design.budget,
    zones: design.zones,
    roof: design.roof_override,
    parapet: design.parapet_config,
    lighting: design.lighting,
    elements: design.elements.map((el) => `${el.id}:${el.type}:${el.facade}:${el.visible !== false}`),
    openings: geometry.openings.length,
  });

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      api.elevations
        .advisor(elevationId, {
          current_design: design,
          facing_direction: facing,
          climate_zone: climate,
        })
        .then((res) => {
          if (alive) setReport(res);
        })
        .catch((err) => {
          if (alive) toast.error(errorMessage(err));
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 150);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auditFingerprint]);

  const sortedRecs = sortAdvisorRecommendations(report?.recommendations ?? []);

  return (
    <div className="space-y-3" data-testid="facade-advisor-panel">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Compass className="size-4 text-bronze" />
          <p className="text-xs font-semibold uppercase tracking-wider text-charcoal-500">Indian Climate Advisor</p>
        </div>
        <button
          type="button"
          onClick={() => setRefreshTick((t) => t + 1)}
          disabled={loading}
          title="Re-run facade audit"
          aria-label="Re-run facade audit"
          className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2 py-1 text-[11px] font-medium text-charcoal-600 hover:bg-mist disabled:opacity-50"
        >
          <RefreshCw className={cn("size-3", loading && "animate-spin")} />
          Audit
        </button>
      </div>

      {/* Facing & Climate controls */}
      <div className="space-y-2.5 rounded-xl border border-line bg-warm p-2.5">
        <div>
          <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-charcoal-600">
            <Sun className="size-3 text-bronze" />
            Facing Direction
          </p>
          <div role="group" aria-label="Facing direction" className="grid grid-cols-4 gap-1">
            {FACING_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-label={opt.value}
                aria-pressed={facing === opt.value}
                onClick={() => onFacingChange(opt.value)}
                className={cn(
                  "rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors",
                  facing === opt.value
                    ? "border-charcoal bg-charcoal text-white"
                    : "border-line bg-white text-charcoal-600 hover:bg-mist",
                )}
              >
                {opt.short}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="advisor-climate-select" className="mb-1 flex items-center gap-1 text-[11px] font-medium text-charcoal-600">
            <Wind className="size-3 text-bronze" />
            Climate Zone
          </label>
          <select
            id="advisor-climate-select"
            aria-label="Climate zone"
            value={climate}
            onChange={(ev) => onClimateChange(ev.target.value as ClimateZone)}
            className="h-8 w-full rounded-lg border border-line bg-white px-2.5 text-xs font-medium text-charcoal"
          >
            {CLIMATE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPI Badges */}
      {loading && !report ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-line bg-mist/40 py-6 text-xs text-charcoal-500">
          <Loader2 className="size-4 animate-spin text-bronze" />
          Auditing facade orientation &amp; materials...
        </div>
      ) : report ? (
        <>
          <div className="grid grid-cols-3 gap-1.5" data-testid="advisor-kpis">
            <div className="rounded-lg border border-line bg-white p-2 text-center">
              <p className="text-[10px] font-medium text-charcoal-400">Sun Shading</p>
              <Badge tone={advisorScoreTone(report.sun_shading_score)} className="mt-1 font-semibold">
                {report.sun_shading_score}/100
              </Badge>
            </div>
            <div className="rounded-lg border border-line bg-white p-2 text-center">
              <p className="text-[10px] font-medium text-charcoal-400">Visual Balance</p>
              <Badge tone={advisorScoreTone(report.visual_balance_score)} className="mt-1 font-semibold">
                {report.visual_balance_score}/100
              </Badge>
            </div>
            <div className="rounded-lg border border-line bg-white p-2 text-center">
              <p className="text-[10px] font-medium text-charcoal-400">Finish Tier</p>
              <Badge tone="bronze" className="mt-1 font-semibold">
                {report.finish_tier}
              </Badge>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-charcoal-600">{report.summary}</p>

          {/* Recommendations */}
          <div className="space-y-2" data-testid="advisor-recommendations">
            {sortedRecs.map((rec) => {
              const sevTone = rec.severity === "warning" ? "warning" : rec.severity === "tip" ? "bronze" : "info";
              const SevIcon = rec.severity === "warning" ? AlertTriangle : rec.severity === "tip" ? Lightbulb : Info;
              return (
                <div
                  key={rec.id}
                  data-testid={`advisor-rec-${rec.id}`}
                  className="space-y-1.5 rounded-xl border border-line bg-white p-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Badge tone={sevTone} className="capitalize">
                        <SevIcon className="size-3" />
                        {rec.severity}
                      </Badge>
                    </div>
                  </div>
                  <p className="font-semibold text-charcoal">{rec.title}</p>
                  <p className="leading-relaxed text-charcoal-500">{rec.reason}</p>
                  {rec.quick_fix_prompt && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={copilotLoading}
                      loading={copilotLoading}
                      icon={<Sparkles className="size-3 text-bronze" />}
                      onClick={() => onApplyFix(rec.quick_fix_prompt!)}
                    >
                      Apply Fix
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}
