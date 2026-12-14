"use client";

import type {
  BuildingInput,
  PhotoBoxType,
  PhotoDetectionsPatchResponse,
  PhotoFacadeBox,
  PhotoOverlayBox,
} from "@aes/shared";
import { Plus, RefreshCw, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, errorMessage } from "@/lib/utils";

type DragMode =
  | { kind: "move"; boxId: string; startX: number; startY: number; orig: PhotoOverlayBox }
  | { kind: "resize"; boxId: string; handle: "nw" | "ne" | "sw" | "se"; startX: number; startY: number; orig: PhotoOverlayBox };

const BOX_STYLES: Record<PhotoBoxType, { border: string; badge: string; label: string }> = {
  window: {
    border: "border-cyan-500 bg-cyan-400/15 hover:bg-cyan-400/25",
    badge: "bg-cyan-600 text-white",
    label: "Window",
  },
  door: {
    border: "border-amber-500 bg-amber-400/15 hover:bg-amber-400/25",
    badge: "bg-amber-600 text-white",
    label: "Door",
  },
  balcony: {
    border: "border-emerald-500 bg-emerald-400/15 hover:bg-emerald-400/25",
    badge: "bg-emerald-600 text-white",
    label: "Balcony",
  },
};

function clamp01(n: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, n));
}

function deriveBoxesFromInput(input: BuildingInput): PhotoOverlayBox[] {
  const f = input.analysis?.findings;
  if (Array.isArray(f?.overlay_boxes) && f.overlay_boxes.length > 0) {
    return f.overlay_boxes.map((b, idx) => ({
      id: b.id || `pb_${idx + 1}`,
      x: clamp01(Number(b.x ?? 0.1), 0, 0.96),
      y: clamp01(Number(b.y ?? 0.2), 0, 0.96),
      w: clamp01(Number(b.w ?? 0.12), 0.03, 0.96),
      h: clamp01(Number(b.h ?? 0.16), 0.03, 0.96),
      type: b.type === "door" || b.type === "balcony" ? b.type : "window",
      floor: Number(b.floor ?? 0),
      provenance: b.provenance === "USER_ENTERED" ? "USER_ENTERED" : "IMAGE_DERIVED",
      confidence: typeof b.confidence === "number" ? b.confidence : 0.45,
      modified: Boolean(b.modified),
      occluded_inferred: Boolean(b.occluded_inferred),
    }));
  }
  const fbox = f?.detected_facade_box;
  const x0 = Number(fbox?.x0_frac ?? 0.12);
  const y0 = Number(fbox?.y0_frac ?? 0.14);
  const x1 = Number(fbox?.x1_frac ?? 0.88);
  const y1 = Number(fbox?.y1_frac ?? 0.88);
  const spanX = Math.max(0.2, x1 - x0);
  const spanY = Math.max(0.2, y1 - y0);
  const openings = (f?.openings ?? []) as { floor?: number; type?: string; x_frac?: number; width_frac?: number; confidence?: number }[];
  const floors = Math.max(1, Number((f?.floor_count as { value?: number } | undefined)?.value ?? 1));
  return openings.map((o, idx) => {
    const fl = Number(o.floor ?? 0);
    const ty: PhotoBoxType = o.type === "door" ? "door" : o.type === "balcony" ? "balcony" : "window";
    const bx = clamp01(x0 + Number(o.x_frac ?? 0.1) * spanX, 0.02, 0.92);
    const bw = clamp01(Number(o.width_frac ?? 0.12) * spanX, 0.04, 0.85);
    const bh = ty === "door" ? clamp01(spanY / Math.max(1.2, floors * 1.15), 0.1, 0.45) : clamp01(spanY / Math.max(2.0, floors * 1.9), 0.06, 0.35);
    const by = clamp01(y1 - ((fl + 0.5) / floors) * spanY - bh * 0.5, 0.04, 0.95 - bh);
    return {
      id: `pb_${idx + 1}`,
      x: Math.round(bx * 10000) / 10000,
      y: Math.round(by * 10000) / 10000,
      w: Math.round(bw * 10000) / 10000,
      h: Math.round(bh * 10000) / 10000,
      type: ty,
      floor: fl,
      provenance: "IMAGE_DERIVED",
      confidence: typeof o.confidence === "number" ? o.confidence : 0.42,
    };
  });
}

function deriveFacadeBox(input: BuildingInput): PhotoFacadeBox {
  const fbox = input.analysis?.findings?.detected_facade_box;
  return {
    x0_frac: clamp01(Number(fbox?.x0_frac ?? 0.1), 0, 0.8),
    y0_frac: clamp01(Number(fbox?.y0_frac ?? 0.1), 0, 0.8),
    x1_frac: clamp01(Number(fbox?.x1_frac ?? 0.9), 0.2, 1),
    y1_frac: clamp01(Number(fbox?.y1_frac ?? 0.9), 0.2, 1),
  };
}

export function PhotoDetectionOverlay({
  input,
  imageUrl,
  readOnly = false,
  onSynced,
}: {
  input: BuildingInput;
  imageUrl: string;
  readOnly?: boolean;
  onSynced?: (res: PhotoDetectionsPatchResponse) => void;
}) {
  const toast = useToast();
  const canvasRef = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<PhotoOverlayBox[]>(() => deriveBoxesFromInput(input));
  const [facadeBox] = useState<PhotoFacadeBox>(() => deriveFacadeBox(input));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [imgError, setImgError] = useState(false);

  const selected = useMemo(() => boxes.find((b) => b.id === selectedId) ?? null, [boxes, selectedId]);
  const confidenceScore = typeof input.analysis?.findings?.confidence_score === "number"
    ? Math.round(input.analysis.findings.confidence_score * 100)
    : null;
  const warnings = input.analysis?.findings?.quality_warnings ?? input.analysis?.warnings ?? [];

  useEffect(() => {
    if (!drag) return;
    const onMove = (ev: PointerEvent) => {
      const el = canvasRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) return;
      const dx = (ev.clientX - drag.startX) / rect.width;
      const dy = (ev.clientY - drag.startY) / rect.height;

      setBoxes((prev) =>
        prev.map((b) => {
          if (b.id !== drag.boxId) return b;
          const o = drag.orig;
          if (drag.kind === "move") {
            const nx = clamp01(o.x + dx, 0, 1 - o.w);
            const ny = clamp01(o.y + dy, 0, 1 - o.h);
            return { ...b, x: +nx.toFixed(4), y: +ny.toFixed(4), provenance: "USER_ENTERED", modified: true, occluded_inferred: false };
          }
          let { x, y, w, h } = o;
          const minS = 0.04;
          if (drag.handle.includes("w")) {
            const nx = clamp01(o.x + dx, 0, o.x + o.w - minS);
            w = o.x + o.w - nx;
            x = nx;
          }
          if (drag.handle.includes("e")) {
            w = clamp01(o.w + dx, minS, 1 - o.x);
          }
          if (drag.handle.includes("n")) {
            const ny = clamp01(o.y + dy, 0, o.y + o.h - minS);
            h = o.y + o.h - ny;
            y = ny;
          }
          if (drag.handle.includes("s")) {
            h = clamp01(o.h + dy, minS, 1 - o.y);
          }
          return {
            ...b,
            x: +x.toFixed(4),
            y: +y.toFixed(4),
            w: +w.toFixed(4),
            h: +h.toFixed(4),
            provenance: "USER_ENTERED",
            modified: true,
            occluded_inferred: false,
          };
        }),
      );
    };
    const onUp = () => setDrag(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [drag]);

  function addBox(type: PhotoBoxType) {
    const id = `pb_u_${Date.now().toString(36)}_${boxes.length + 1}`;
    const size = type === "door"
      ? { w: 0.11, h: 0.28, y: 0.58 }
      : type === "balcony"
        ? { w: 0.28, h: 0.18, y: 0.28 }
        : { w: 0.14, h: 0.16, y: 0.28 + ((boxes.length % 3) * 0.14) };
    const next: PhotoOverlayBox = {
      id,
      x: +(clamp01(0.2 + ((boxes.length % 4) * 0.15), 0.05, 0.9 - size.w)).toFixed(4),
      y: +(clamp01(size.y, 0.08, 0.92 - size.h)).toFixed(4),
      w: size.w,
      h: size.h,
      type,
      floor: type === "door" ? 0 : size.y < 0.45 ? 1 : 0,
      provenance: "USER_ENTERED",
      confidence: 0.95,
      modified: true,
    };
    setBoxes((prev) => [...prev, next]);
    setSelectedId(id);
  }

  function updateBoxType(boxId: string, nextType: PhotoBoxType) {
    setBoxes((prev) =>
      prev.map((b) => (b.id === boxId ? { ...b, type: nextType, provenance: "USER_ENTERED", modified: true, occluded_inferred: false } : b)),
    );
  }

  function deleteBox(boxId: string) {
    setBoxes((prev) => prev.filter((b) => b.id !== boxId));
    if (selectedId === boxId) setSelectedId(null);
  }

  async function syncStructure() {
    setBusy(true);
    try {
      const res = await api.uploads.updatePhotoDetections(input.id, {
        boxes: boxes.map((b) => ({
          id: b.id,
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          type: b.type,
          floor: b.floor,
          provenance: b.provenance,
          confidence: b.confidence,
          modified: Boolean(b.modified || b.provenance === "USER_ENTERED"),
          occluded_inferred: Boolean(b.occluded_inferred && b.provenance !== "USER_ENTERED"),
        })),
        facade_box: facadeBox,
        resync_structure: true,
      });
      if (res.input.analysis?.findings?.overlay_boxes) {
        setBoxes(deriveBoxesFromInput(res.input));
      }
      toast.success(
        res.structure_version
          ? `Re-synced 3D structure (v${res.structure_version.version_number}) from photo overlay`
          : "Photo detections updated",
      );
      onSynced?.(res);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const aiCount = boxes.filter((b) => b.provenance === "IMAGE_DERIVED").length;
  const userCount = boxes.length - aiCount;
  const rawEngine = String(input.analysis?.findings?.analysis_engine ?? input.analysis?.method ?? "");
  const engineLabel = rawEngine.includes("segformer")
    ? "Engine: SegFormer-B0 + Line Grid"
    : "Engine: Line-Grid + Occlusion OpenCV v6";

  return (
    <div data-testid="photo-detection-overlay" className="space-y-2.5 rounded-xl border border-line bg-warm p-3">
      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="secondary" icon={<Plus className="size-3.5 text-cyan-600" />} onClick={() => addBox("window")}>
              + Add Window
            </Button>
            <Button size="sm" variant="secondary" icon={<Plus className="size-3.5 text-amber-600" />} onClick={() => addBox("door")}>
              + Add Door
            </Button>
            <Button size="sm" variant="secondary" icon={<Plus className="size-3.5 text-emerald-600" />} onClick={() => addBox("balcony")}>
              + Add Balcony
            </Button>
          </div>
          <Button size="sm" variant="accent" loading={busy} icon={<RefreshCw className="size-3.5" />} onClick={() => void syncStructure()}>
            Re-Sync 3D Structure
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-charcoal-600">
        <Badge data-testid="photo-engine-badge" tone={rawEngine.includes("segformer") ? "success" : "info"}>
          {engineLabel}
        </Badge>
        {confidenceScore !== null && (
          <Badge tone="info">
            <Sparkles className="size-3" /> Confidence {confidenceScore}%
          </Badge>
        )}
        <span className="inline-flex items-center gap-1 rounded-full bg-cyan-50 px-2 py-0.5 font-medium text-cyan-800">
          <span className="size-2 rounded-full bg-cyan-500" /> Windows
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
          <span className="size-2 rounded-full bg-amber-500" /> Doors
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800">
          <span className="size-2 rounded-full bg-emerald-500" /> Balconies
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-800">
          Facade Bounds
        </span>
        <span className="ml-auto text-charcoal-500">
          {aiCount} AI derived · {userCount} User edited
        </span>
      </div>

      {warnings.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {warnings.slice(0, 3).map((w, i) => (
            <Badge key={i} tone="warning">
              {w}
            </Badge>
          ))}
        </div>
      )}

      <div
        ref={canvasRef}
        onPointerDown={(ev) => {
          if (ev.target === ev.currentTarget) setSelectedId(null);
        }}
        className="relative mx-auto w-full max-w-3xl select-none overflow-hidden rounded-lg border border-line bg-charcoal-900/5"
        style={{ aspectRatio: "5 / 4" }}
      >
        {!imgError ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt={`${input.original_filename} interactive overlay`}
            draggable={false}
            onError={() => setImgError(true)}
            className="pointer-events-none h-full w-full object-fill"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-b from-mist to-beige-100 text-xs text-charcoal-500">
            Architectural photo canvas ({input.original_filename})
          </div>
        )}

        {/* Facade bounds dashed frame */}
        <div
          aria-label="Detected facade bounds"
          className="pointer-events-none absolute border-2 border-dashed border-indigo-500/85"
          style={{
            left: `${facadeBox.x0_frac * 100}%`,
            top: `${facadeBox.y0_frac * 100}%`,
            width: `${Math.max(0.05, facadeBox.x1_frac - facadeBox.x0_frac) * 100}%`,
            height: `${Math.max(0.05, facadeBox.y1_frac - facadeBox.y0_frac) * 100}%`,
          }}
        />

        {boxes.map((b) => {
          const st = BOX_STYLES[b.type];
          const isSel = selected?.id === b.id;
          const isOccluded = Boolean(b.occluded_inferred && b.provenance !== "USER_ENTERED");
          return (
            <div
              key={b.id}
              role="button"
              tabIndex={0}
              data-testid={`photo-box-${b.id}`}
              data-box-type={b.type}
              data-provenance={b.provenance}
              data-occluded-inferred={isOccluded ? "true" : undefined}
              title={isOccluded ? "Inferred behind occlusion — click to confirm or delete" : undefined}
              aria-label={`${st.label} box on floor ${b.floor} (${b.provenance})${isOccluded ? " occluded guess" : ""}`}
              onPointerDown={(ev) => {
                ev.stopPropagation();
                setSelectedId(b.id);
                if (!readOnly) {
                  setDrag({ kind: "move", boxId: b.id, startX: ev.clientX, startY: ev.clientY, orig: b });
                }
              }}
              onKeyDown={(ev) => {
                if (ev.key === "Delete" || ev.key === "Backspace") {
                  if (!readOnly) deleteBox(b.id);
                }
              }}
              className={cn(
                "absolute cursor-move border-2 transition-colors focus:outline-none",
                isOccluded ? "border-dashed border-amber-500 bg-amber-300/20 hover:bg-amber-300/30" : st.border,
                isSel && "z-20 ring-2 ring-white ring-offset-1",
              )}
              style={{
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                width: `${b.w * 100}%`,
                height: `${b.h * 100}%`,
              }}
            >
              <span
                className={cn(
                  "pointer-events-none absolute left-0.5 top-0.5 rounded px-1 py-0.5 text-[9px] font-semibold leading-none",
                  isOccluded ? "bg-amber-600 text-white" : st.badge,
                )}
              >
                {isOccluded ? `${st.label} · Occluded guess` : st.label}
              </span>

              {isSel && !readOnly && (
                <>
                  {(["nw", "ne", "sw", "se"] as const).map((handle) => (
                    <span
                      key={handle}
                      data-handle={handle}
                      aria-label={`Resize ${handle}`}
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        setDrag({ kind: "resize", boxId: b.id, handle, startX: ev.clientX, startY: ev.clientY, orig: b });
                      }}
                      className={cn(
                        "absolute size-3 rounded-full border border-charcoal bg-white shadow-sm",
                        handle === "nw" && "-left-1.5 -top-1.5 cursor-nwse-resize",
                        handle === "ne" && "-right-1.5 -top-1.5 cursor-nesw-resize",
                        handle === "sw" && "-bottom-1.5 -left-1.5 cursor-nesw-resize",
                        handle === "se" && "-bottom-1.5 -right-1.5 cursor-nwse-resize",
                      )}
                    />
                  ))}

                  <div
                    data-testid="photo-box-pill"
                    onPointerDown={(ev) => ev.stopPropagation()}
                    className="absolute -top-9 left-0 z-30 flex items-center gap-1 rounded-full border border-line bg-white px-1.5 py-0.5 text-[10px] shadow-md"
                  >
                    {(["window", "door", "balcony"] as PhotoBoxType[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => updateBoxType(b.id, t)}
                        className={cn(
                          "rounded-full px-1.5 py-0.5 font-medium capitalize transition-colors",
                          b.type === t ? "bg-charcoal text-white" : "text-charcoal-600 hover:bg-mist",
                        )}
                      >
                        {t}
                      </button>
                    ))}
                    <button
                      type="button"
                      aria-label="Delete box"
                      title="Delete detection"
                      onClick={() => deleteBox(b.id)}
                      className="ml-0.5 inline-flex size-4 items-center justify-center rounded-full text-charcoal-500 hover:bg-red-50 hover:text-danger"
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
