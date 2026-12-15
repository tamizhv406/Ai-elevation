"use client";

import type {
  CustomizeZoneId,
  DroppedElementItem,
  Elevation,
  ElevationDesign,
  ElevationVersion,
  Material,
  StructureGeometry,
  Zone,
} from "@aes/shared";
import { AlertTriangle, Check, Loader2, Shuffle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Checkbox, Modal, Select, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, errorMessage } from "@/lib/utils";
import { ElevationFacadePreview2D } from "./facade-preview-2d";

const MIX_ZONE_CHOICES: { id: CustomizeZoneId; label: string; designZones: Zone[] }[] = [
  { id: "ground_floor", label: "Ground Floor", designZones: ["plinth", "walls_primary"] },
  { id: "entrance", label: "Entrance", designZones: ["door"] },
  { id: "windows", label: "Windows", designZones: ["window_frames", "glass"] },
  { id: "balcony", label: "Balcony", designZones: ["railing"] },
  { id: "parapet", label: "Parapet", designZones: ["parapet"] },
  { id: "roof", label: "Roof", designZones: ["roof"] },
  { id: "columns", label: "Columns & Piers", designZones: ["walls_secondary", "accent", "trim"] },
];

/** Compute a quick non-destructive preview of mixing donor zones into the base design. */
export function buildMixPreviewDesign(
  base: ElevationDesign,
  donor: ElevationDesign,
  zones: CustomizeZoneId[],
  facade: "front" | "all",
): ElevationDesign {
  const next: ElevationDesign = JSON.parse(JSON.stringify(base));
  for (const zid of zones) {
    const meta = MIX_ZONE_CHOICES.find((z) => z.id === zid);
    if (!meta) continue;
    for (const slot of meta.designZones) {
      const donorCode = donor.facade_zones?.front?.[slot] ?? donor.zones[slot];
      if (!donorCode) continue;
      if (facade === "all") {
        next.zones[slot] = donorCode;
      } else {
        next.facade_zones = { ...(next.facade_zones ?? {}) };
        next.facade_zones.front = { ...(next.facade_zones.front ?? {}), [slot]: donorCode };
      }
      if (next.palette && donor.palette?.[slot]) {
        next.palette[slot] = donor.palette[slot];
      }
    }
    if (zid === "balcony") next.balcony_style = donor.balcony_style;
    if (zid === "parapet" && donor.parapet_config) {
      next.parapet_config = JSON.parse(JSON.stringify(donor.parapet_config));
    }
    if (zid === "roof" && donor.roof_override) {
      next.roof_override = JSON.parse(JSON.stringify(donor.roof_override));
    }
  }
  return next;
}

interface MixDesignModalProps {
  open: boolean;
  onClose: () => void;
  baseElevation: Elevation;
  baseDesign: ElevationDesign;
  siblings: Elevation[];
  geometry: StructureGeometry;
  materials: Material[];
  onPreviewDesign: (design: ElevationDesign | null) => void;
  onSavedVersion: (version: ElevationVersion) => void;
}

export function MixDesignModal({
  open,
  onClose,
  baseElevation,
  baseDesign,
  siblings,
  geometry,
  materials,
  onPreviewDesign,
  onSavedVersion,
}: MixDesignModalProps) {
  const toast = useToast();
  const candidates = useMemo(
    () =>
      siblings.filter(
        (s) =>
          s.id !== baseElevation.id &&
          Boolean(s.current_version?.design),
      ),
    [siblings, baseElevation.id],
  );

  const compatibleCandidates = useMemo(
    () =>
      candidates.filter(
        (c) => c.structure_version_id === baseElevation.structure_version_id,
      ),
    [candidates, baseElevation.structure_version_id],
  );

  const [donorId, setDonorId] = useState<string>(
    () => compatibleCandidates[0]?.id ?? candidates[0]?.id ?? "",
  );
  const [selectedZones, setSelectedZones] = useState<CustomizeZoneId[]>(["balcony", "parapet"]);
  const [facade, setFacade] = useState<"front" | "all">("front");
  const [compareMode, setCompareMode] = useState<"after" | "before">("after");
  const [saving, setSaving] = useState(false);
  const [droppedResult, setDroppedResult] = useState<DroppedElementItem[] | null>(null);

  const effectiveDonorId = candidates.some((c) => c.id === donorId)
    ? donorId
    : compatibleCandidates[0]?.id ?? candidates[0]?.id ?? "";

  const donorElevation = useMemo(
    () => candidates.find((c) => c.id === effectiveDonorId) ?? null,
    [candidates, effectiveDonorId],
  );

  const previewDesign = useMemo(() => {
    if (!donorElevation?.current_version?.design || selectedZones.length === 0) {
      return baseDesign;
    }
    return buildMixPreviewDesign(baseDesign, donorElevation.current_version.design, selectedZones, facade);
  }, [baseDesign, donorElevation, selectedZones, facade]);

  useEffect(() => {
    if (!open || droppedResult) return;
    onPreviewDesign(compareMode === "after" ? previewDesign : baseDesign);
  }, [open, droppedResult, compareMode, previewDesign, baseDesign, onPreviewDesign]);

  const toggleZone = (zid: CustomizeZoneId, checked: boolean) => {
    setSelectedZones((prev) =>
      checked ? [...prev, zid] : prev.filter((item) => item !== zid),
    );
  };

  const mismatchWarning =
    donorElevation &&
    donorElevation.structure_version_id !== baseElevation.structure_version_id;

  const handleSaveMix = async () => {
    if (!donorElevation || selectedZones.length === 0) return;
    setSaving(true);
    setDroppedResult(null);
    try {
      const res = await api.elevations.mixDesigns({
        base_id: baseElevation.id,
        donor_id: donorElevation.id,
        zones: selectedZones,
        facade,
      });
      onPreviewDesign(null);
      onSavedVersion(res.version);
      if (res.dropped.length > 0) {
        setDroppedResult(res.dropped);
        toast.info(
          `Saved v${res.version.version_number} (${res.dropped.length} colliding element(s) skipped)`,
        );
      } else {
        toast.success(`Mixed zones from “${donorElevation.name}” into v${res.version.version_number}`);
        onClose();
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    setDroppedResult(null);
    setCompareMode("after");
    onPreviewDesign(null);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Mix with another design"
      description={`Blend architectural zones from another concept into “${baseElevation.name}” as a new immutable version.`}
      size="lg"
    >
      {candidates.length === 0 ? (
        <div className="rounded-xl border border-line bg-mist/60 p-4 text-xs text-charcoal-600">
          Generate or save at least one other elevation concept in this project before mixing zones.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-charcoal-700">Copy zones from concept</span>
              <Select
                aria-label="Donor design"
                value={effectiveDonorId}
                onChange={(ev) => {
                  setDonorId(ev.target.value);
                  setDroppedResult(null);
                }}
              >
                {candidates.map((c) => {
                  const sameSv = c.structure_version_id === baseElevation.structure_version_id;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.style.replace(/_/g, " ")})
                      {sameSv ? "" : " — older structure"}
                    </option>
                  );
                })}
              </Select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-charcoal-700">Apply to facade</span>
              <Select
                aria-label="Mix facade scope"
                value={facade}
                onChange={(ev) => setFacade(ev.target.value as "front" | "all")}
              >
                <option value="front">Front facade</option>
                <option value="all">All facades</option>
              </Select>
            </label>
          </div>

          {mismatchWarning && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
              <span>
                This concept belongs to an older structure version. Pick a concept from the same structure version to mix safely.
              </span>
            </div>
          )}

          {/* Zone checkboxes */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-charcoal-700">Select zones to transfer</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {MIX_ZONE_CHOICES.map((z) => {
                const checked = selectedZones.includes(z.id);
                return (
                  <div
                    key={z.id}
                    className={cn(
                      "rounded-xl border px-2.5 py-2 transition-colors",
                      checked ? "border-bronze bg-beige-100/70" : "border-line bg-white",
                    )}
                  >
                    <Checkbox
                      label={z.label}
                      checked={checked}
                      onChange={(val) => toggleZone(z.id, val)}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Before / After toggle + live elevation preview */}
          <div className="space-y-2 rounded-xl border border-line bg-mist/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-charcoal">
                <Shuffle className="size-3.5 text-bronze" />
                <span>Facade preview</span>
                <Badge tone="neutral" className="text-[10px]">
                  {compareMode === "after" ? "After mix" : "Before (Original)"}
                </Badge>
              </div>
              <div
                role="group"
                aria-label="Before and After preview toggle"
                className="inline-flex rounded-lg border border-line bg-white p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setCompareMode("before")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                    compareMode === "before"
                      ? "bg-charcoal text-white"
                      : "text-charcoal-600 hover:bg-mist",
                  )}
                >
                  Before
                </button>
                <button
                  type="button"
                  onClick={() => setCompareMode("after")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                    compareMode === "after"
                      ? "bg-bronze text-white"
                      : "text-charcoal-600 hover:bg-mist",
                  )}
                >
                  After
                </button>
              </div>
            </div>

            <div className="h-44 overflow-hidden rounded-lg border border-line bg-white">
              <ElevationFacadePreview2D
                geometry={geometry}
                design={compareMode === "after" ? previewDesign : baseDesign}
                materials={materials}
                view="front"
              />
            </div>
          </div>

          {/* Explicit dropped elements report */}
          {droppedResult && droppedResult.length > 0 && (
            <div
              data-testid="mix-dropped-warning"
              className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="size-4 text-amber-600" />
                <span>
                  Saved new version, and safely dropped {droppedResult.length} colliding element(s):
                </span>
              </div>
              <ul className="list-inside list-disc space-y-1 text-[11px] text-amber-900">
                {droppedResult.map((d, idx) => {
                  const el = d.element as { id?: string; type?: string; facade?: string };
                  return (
                    <li key={`${el.id ?? "drop"}-${idx}`}>
                      <span className="font-medium">{el.type ?? "Element"}</span>
                      {el.facade ? ` (${el.facade})` : ""}: {d.reason}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" onClick={handleClose}>
              {droppedResult ? "Done" : "Cancel"}
            </Button>
            {!droppedResult && (
              <Button
                type="button"
                disabled={saving || !donorElevation || selectedZones.length === 0 || Boolean(mismatchWarning)}
                onClick={() => void handleSaveMix()}
              >
                {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                Save as new version
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
