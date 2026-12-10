"use client";

import type { CopilotFacadeScope, ElevationDesign, StyleTransferIntensity, StyleTransferResponse } from "@aes/shared";
import { ImagePlus, Loader2, Palette, Sparkles, Upload, X } from "lucide-react";
import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Button, Modal, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, errorMessage } from "@/lib/utils";

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const INTENSITY_OPTIONS: { value: StyleTransferIntensity; label: string; hint: string }[] = [
  { value: "subtle", label: "Subtle", hint: "Palette & zone materials only" },
  { value: "balanced", label: "Balanced", hint: "Materials + 2–3 architectural accents" },
  { value: "bold", label: "Bold", hint: "Full motif, lighting & roofline" },
];

export function StyleTransferModal({
  open,
  onClose,
  elevationId,
  currentDesign,
  defaultScope,
  onExtracted,
}: {
  open: boolean;
  onClose: () => void;
  elevationId: string;
  currentDesign: ElevationDesign;
  defaultScope: CopilotFacadeScope;
  onExtracted: (response: StyleTransferResponse) => void;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [intensity, setIntensity] = useState<StyleTransferIntensity>("balanced");
  const [scope, setScope] = useState<CopilotFacadeScope>(defaultScope);
  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(false);

  const loadFile = (file: File | undefined) => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/jpg"].includes(file.type.toLowerCase())) {
      toast.error("Please choose a PNG or JPG inspiration image");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast.error("Reference image must be 10 MB or smaller");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setImageDataUrl(String(reader.result ?? ""));
      setFileName(file.name);
    };
    reader.onerror = () => toast.error("Could not read reference image");
    reader.readAsDataURL(file);
  };

  const handleFileInput = (ev: ChangeEvent<HTMLInputElement>) => {
    loadFile(ev.target.files?.[0]);
    ev.target.value = "";
  };

  const handleDrop = (ev: DragEvent<HTMLDivElement>) => {
    ev.preventDefault();
    setDragActive(false);
    loadFile(ev.dataTransfer.files?.[0]);
  };

  const handleExtract = async () => {
    if (!imageDataUrl || loading) return;
    setLoading(true);
    try {
      const res = await api.elevations.styleTransfer(elevationId, {
        image_data_url: imageDataUrl,
        current_design: currentDesign,
        facade_scope: scope,
        intensity,
      });
      onExtracted(res);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Match Reference Photo"
      description="Extract architectural palette, material cues, and facade style DNA onto your locked 3D structure."
      size="lg"
    >
      <div className="space-y-4" data-testid="style-transfer-modal">
        {/* Dropzone / Thumbnail preview */}
        <div
          onDragOver={(ev) => {
            ev.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={cn(
            "relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center transition-colors",
            dragActive ? "border-bronze bg-beige-100/50" : "border-line bg-warm",
          )}
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            aria-label="Upload reference house photo"
            onChange={handleFileInput}
            className="sr-only"
            data-testid="style-transfer-file-input"
          />

          {imageDataUrl ? (
            <div className="w-full space-y-2.5">
              <div className="relative mx-auto max-h-56 overflow-hidden rounded-lg border border-line bg-white">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageDataUrl}
                  alt={fileName || "Reference elevation photo"}
                  className="mx-auto max-h-56 w-auto object-contain"
                />
                <button
                  type="button"
                  aria-label="Clear reference photo"
                  onClick={() => {
                    setImageDataUrl(null);
                    setFileName("");
                  }}
                  className="absolute right-2 top-2 inline-flex size-7 items-center justify-center rounded-full border border-line bg-white/95 text-charcoal-700 shadow-sm hover:bg-mist"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <p className="text-xs font-medium text-charcoal-600">{fileName}</p>
            </div>
          ) : (
            <div className="space-y-2 py-4">
              <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-white text-bronze shadow-xs">
                <ImagePlus className="size-5" />
              </div>
              <div>
                <p className="text-sm font-medium text-charcoal">Drop a house inspiration photo here</p>
                <p className="text-xs text-charcoal-500">PNG or JPG up to 10 MB · Sky and foliage are filtered automatically</p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon={<Upload className="size-3.5" />}
                onClick={() => fileRef.current?.click()}
              >
                Choose Photo
              </Button>
            </div>
          )}
        </div>

        {/* Intensity & Scope options */}
        <div className="grid gap-3 rounded-xl border border-line bg-white p-3 sm:grid-cols-2">
          <div>
            <p className="mb-1.5 text-xs font-medium text-charcoal-600">Transfer Intensity</p>
            <div role="group" aria-label="Style transfer intensity" className="flex flex-wrap gap-1.5">
              {INTENSITY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={intensity === opt.value}
                  title={opt.hint}
                  onClick={() => setIntensity(opt.value)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                    intensity === opt.value
                      ? "border-charcoal bg-charcoal text-white"
                      : "border-line bg-warm text-charcoal-600 hover:bg-mist",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-charcoal-400">
              {INTENSITY_OPTIONS.find((o) => o.value === intensity)?.hint}
            </p>
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-charcoal-600">Facade Scope</p>
            <div role="group" aria-label="Style transfer facade scope" className="flex flex-wrap gap-1.5">
              {(
                [
                  { value: "front", label: "Front" },
                  { value: "all", label: "All Facades" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={scope === opt.value}
                  onClick={() => setScope(opt.value)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                    scope === opt.value
                      ? "border-bronze bg-beige-100 text-charcoal"
                      : "border-line bg-warm text-charcoal-600 hover:bg-mist",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-charcoal-400">
              Your confirmed Structure dimensions &amp; openings stay strictly locked.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
          <p className="flex items-center gap-1.5 text-[11px] text-charcoal-500">
            <Palette className="size-3.5 text-bronze" />
            Maps nearest catalog finishes + previews live with Hold-to-Compare &amp; 1-step Undo.
          </p>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="accent"
              disabled={!imageDataUrl || loading}
              onClick={() => void handleExtract()}
              icon={loading ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            >
              {loading ? "Extracting palette & mapping to 3D..." : "Extract Style DNA & Preview"}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
