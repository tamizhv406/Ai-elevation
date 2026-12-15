import {
  photoConfidenceTier,
  recalculatePhotoDimensions,
  type BuildingInput,
  type PhotoBoxType,
  type PhotoDetectionsPatchResponse,
  type PhotoDimensionsPayload,
  type PhotoFacadeBox,
  type PhotoOverlayBox,
  type ScaleReference,
  type ScaleReferenceKind,
} from "@aes/shared";
import { useEffect, useState } from "react";
import { Alert, Image, ScrollView, Text, View } from "react-native";
import { Badge, Button, Card, Chip, Field, H, Muted, Notice } from "@/components/ui";
import { api, errorMessage, tokens } from "@/lib/api";
import { colors, radius } from "@/lib/theme";

const SCALE_KINDS: { key: ScaleReferenceKind; label: string }[] = [
  { key: "facade_width", label: "Front width" },
  { key: "building_height", label: "Total height" },
  { key: "door_height", label: "Door height" },
  { key: "floor_height", label: "Floor height" },
];

const BOX_TYPES: { key: PhotoBoxType; label: string; color: string }[] = [
  { key: "window", label: "Window", color: "#06B6D4" },
  { key: "door", label: "Door", color: "#F59E0B" },
  { key: "balcony", label: "Balcony", color: "#10B981" },
];

function clamp01(n: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, n));
}

function initialBoxes(input: BuildingInput): PhotoOverlayBox[] {
  const f = input.analysis?.findings;
  if (!Array.isArray(f?.overlay_boxes)) return [];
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

function initialFacadeBox(input: BuildingInput): PhotoFacadeBox {
  const fb = input.analysis?.findings?.detected_facade_box;
  return {
    x0_frac: clamp01(Number(fb?.x0_frac ?? 0.1), 0, 0.8),
    y0_frac: clamp01(Number(fb?.y0_frac ?? 0.1), 0, 0.8),
    x1_frac: clamp01(Number(fb?.x1_frac ?? 0.9), 0.2, 1),
    y1_frac: clamp01(Number(fb?.y1_frac ?? 0.9), 0.2, 1),
  };
}

export function PhotoBoxEditor({
  input,
  onSaved,
  onUploadSidePhoto,
  onFocusDepth,
}: {
  input: BuildingInput;
  onSaved?: (res: PhotoDetectionsPatchResponse) => void;
  onUploadSidePhoto?: () => void;
  onFocusDepth?: () => void;
}) {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [boxes, setBoxes] = useState<PhotoOverlayBox[]>(() => initialBoxes(input));
  const [facadeBox] = useState<PhotoFacadeBox>(() => initialFacadeBox(input));
  const initialDims = input.analysis?.findings?.dimensions ?? input.analysis?.dimensions ?? null;
  const [liveDims, setLiveDims] = useState<PhotoDimensionsPayload | null>(initialDims);
  const [scaleKind, setScaleKind] = useState<ScaleReferenceKind>(initialDims?.scale_kind ?? "facade_width");
  const [scaleText, setScaleText] = useState<string>(
    initialDims?.scale_source === "user" && initialDims?.scale_value_m ? String(initialDims.scale_value_m) : "",
  );
  const [pendingRef, setPendingRef] = useState<ScaleReference | null>(
    initialDims?.scale_source === "user" && initialDims?.scale_kind && initialDims?.scale_value_m
      ? { kind: initialDims.scale_kind, value_m: initialDims.scale_value_m, source: "user" }
      : null,
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.resolve(tokens.getAccess()).then(setAccessToken).catch(() => {});
  }, []);

  const floorsEst = Math.max(
    1,
    Number((input.analysis?.findings?.floor_count as { value?: number } | undefined)?.value ?? 1),
    new Set(boxes.map((b) => b.floor)).size,
  );
  const warnings = input.analysis?.findings?.quality_warnings ?? input.analysis?.warnings ?? [];
  const hasTiltOrBlur = Boolean(input.analysis?.findings?.perspective_corrected) ||
    warnings.some((w) => /angled|tilt|sharpness|blur|perspective/i.test(w));

  const effConf = liveDims?.confidence ??
    (typeof input.analysis?.findings?.confidence_score === "number" ? input.analysis.findings.confidence_score : 0.4);
  const tier = photoConfidenceTier(effConf);
  const errPct = liveDims?.error_hint_percent ?? (hasTiltOrBlur ? 20 : 10);

  const spanX = Math.max(0.2, facadeBox.x1_frac - facadeBox.x0_frac);
  const spanY = Math.max(0.2, facadeBox.y1_frac - facadeBox.y0_frac);
  const estFacadeW = liveDims?.width_m ?? 10.5;
  const estFacadeH = liveDims?.height_m ?? floorsEst * 3.1;

  function stepBoxDimension(boxId: string, axis: "w" | "h", deltaCm: number) {
    const deltaM = deltaCm / 100;
    const stepFrac = axis === "w" ? (deltaM / Math.max(2, estFacadeW)) * spanX : (deltaM / Math.max(2, estFacadeH)) * spanY;
    setBoxes((prev) =>
      prev.map((b) => {
        if (b.id !== boxId) return b;
        if (axis === "w") {
          const nw = clamp01(b.w + stepFrac, 0.03, 1 - b.x);
          return { ...b, w: +nw.toFixed(4), provenance: "USER_ENTERED", modified: true, occluded_inferred: false };
        }
        const nh = clamp01(b.h + stepFrac, 0.03, 1 - b.y);
        return { ...b, h: +nh.toFixed(4), provenance: "USER_ENTERED", modified: true, occluded_inferred: false };
      }),
    );
  }

  function setBoxType(boxId: string, nextType: PhotoBoxType) {
    setBoxes((prev) =>
      prev.map((b) => (b.id === boxId ? { ...b, type: nextType, provenance: "USER_ENTERED", modified: true, occluded_inferred: false } : b)),
    );
  }

  function removeBox(boxId: string) {
    setBoxes((prev) => prev.filter((b) => b.id !== boxId));
  }

  function recalculate() {
    const val = Number.parseFloat(scaleText.replace(",", "."));
    if (!Number.isFinite(val) || val <= 0 || val >= 100) {
      Alert.alert("Invalid size", "Enter a real size between 0.1 and 99.9 metres.");
      return;
    }
    const ref: ScaleReference = { kind: scaleKind, value_m: val, source: "user" };
    const next = recalculatePhotoDimensions({
      reference: ref,
      facadeBox,
      boxes,
      floors: floorsEst,
      hasTiltOrBlur,
    });
    if (!next) {
      Alert.alert("Cannot recalculate", "Mark a door box first or choose Front width.");
      return;
    }
    setPendingRef(ref);
    setLiveDims(next);
  }

  async function saveCorrections() {
    setBusy(true);
    try {
      const val = Number.parseFloat(scaleText.replace(",", "."));
      const scaleRef =
        pendingRef ??
        (Number.isFinite(val) && val > 0 && val < 100 ? { kind: scaleKind, value_m: val, source: "user" as const } : null);
      const res = await api.uploads.updatePhotoCorrections(input.id, {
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
        scale_reference: scaleRef ?? undefined,
        resync_structure: true,
      });
      const updatedDims = res.input.analysis?.findings?.dimensions ?? res.input.analysis?.dimensions ?? null;
      if (updatedDims) setLiveDims(updatedDims);
      Alert.alert("Saved", "Photo boxes and real size synced to 3D structure.");
      onSaved?.(res);
    } catch (e) {
      Alert.alert("Could not save photo boxes", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <H style={{ flex: 1 }}>Photo Boxes · {input.original_filename}</H>
        <Badge label={`${tier.label} · ±${errPct}%`} tone={tier.tone} />
      </View>

      {/* Photo canvas with detected boxes drawn */}
      <View style={{ width: "100%", aspectRatio: 5 / 4, borderRadius: radius.md, overflow: "hidden", backgroundColor: colors.mist, borderWidth: 1, borderColor: colors.line, position: "relative" }}>
        <Image
          source={{
            uri: api.uploads.fileUrl(input.id),
            headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
          }}
          style={{ width: "100%", height: "100%" }}
          resizeMode="stretch"
        />
        {boxes.map((b) => {
          const meta = BOX_TYPES.find((t) => t.key === b.type) ?? BOX_TYPES[0];
          const isOccluded = Boolean(b.occluded_inferred && b.provenance !== "USER_ENTERED");
          return (
            <View
              key={b.id}
              style={{
                position: "absolute",
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                width: `${b.w * 100}%`,
                height: `${b.h * 100}%`,
                borderWidth: 2,
                borderStyle: isOccluded ? "dashed" : "solid",
                borderColor: isOccluded ? colors.warning : meta.color,
                backgroundColor: "rgba(255,255,255,0.12)",
              }}
            >
              <Text style={{ fontSize: 9, fontWeight: "700", color: colors.white, backgroundColor: isOccluded ? colors.warning : meta.color, alignSelf: "flex-start", paddingHorizontal: 3 }}>
                {isOccluded ? `${meta.label}*` : meta.label}
              </Text>
            </View>
          );
        })}
      </View>

      {(liveDims?.scale_source ?? (boxes.some((b) => b.type === "door") ? "assumed_standard_door" : "uncalibrated")) === "assumed_standard_door" && (
        <View style={{ marginTop: 10 }}>
          <Notice tone="warning">
            Assumed from a standard 2.1 m door. Enter a real size for exact numbers.
          </Notice>
        </View>
      )}

      {/* Scrollable opening adjustment cards (type chips + 5 cm steps) */}
      <Muted style={{ marginTop: 8, marginBottom: 6, fontWeight: "600", color: colors.charcoal }}>
        Detected openings ({boxes.length}) — tap chips or ±5 cm
      </Muted>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {boxes.map((b, idx) => {
            const wCm = Math.round(((b.w / spanX) * estFacadeW) * 100);
            const hCm = Math.round(((b.h / spanY) * estFacadeH) * 100);
            return (
              <View key={b.id} style={{ width: 225, padding: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.warm }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <Text style={{ fontWeight: "600", color: colors.charcoal }}>Opening #{idx + 1} · F{b.floor}</Text>
                  <Button small variant="ghost" title="Remove" onPress={() => removeBox(b.id)} />
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 6 }}>
                  {BOX_TYPES.map((t) => (
                    <Chip key={t.key} label={t.label} selected={b.type === t.key} onPress={() => setBoxType(b.id, t.key)} />
                  ))}
                </View>
                <Muted style={{ fontSize: 12, marginBottom: 6 }}>Width: ~{wCm} cm · Height: ~{hCm} cm</Muted>
                <View style={{ flexDirection: "row", gap: 6, marginBottom: 4 }}>
                  <Button small variant="secondary" title="W -5 cm" onPress={() => stepBoxDimension(b.id, "w", -5)} style={{ flex: 1 }} />
                  <Button small variant="secondary" title="W +5 cm" onPress={() => stepBoxDimension(b.id, "w", 5)} style={{ flex: 1 }} />
                </View>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Button small variant="secondary" title="H -5 cm" onPress={() => stepBoxDimension(b.id, "h", -5)} style={{ flex: 1 }} />
                  <Button small variant="secondary" title="H +5 cm" onPress={() => stepBoxDimension(b.id, "h", 5)} style={{ flex: 1 }} />
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>

      {/* Tell me one real size form */}
      <View style={{ paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.line }}>
        <Muted style={{ fontWeight: "700", color: colors.charcoal, marginBottom: 6 }}>Tell me one real size</Muted>
        <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 8 }}>
          {SCALE_KINDS.map((k) => (
            <Chip key={k.key} label={k.label} selected={scaleKind === k.key} onPress={() => setScaleKind(k.key)} />
          ))}
        </View>
        <Field label="Real size (m)" value={scaleText} onChangeText={setScaleText} placeholder="e.g. 10.5" keyboardType="decimal-pad" />
        {liveDims && (
          <Muted style={{ marginBottom: 8 }}>
            Estimated: {liveDims.width_m ?? "—"} m wide × {liveDims.height_m ?? "—"} m high · {liveDims.floors} floor(s) ({liveDims.floor_height_m ?? "—"} m/floor)
          </Muted>
        )}
        <View style={{ flexDirection: "row", gap: 8, marginBottom: 8 }}>
          <Button variant="secondary" title="Recalculate" onPress={recalculate} style={{ flex: 1 }} />
          <Button variant="accent" title="Save & Re-Sync 3D" loading={busy} onPress={saveCorrections} style={{ flex: 1 }} />
        </View>
        <Muted style={{ fontSize: 12, marginBottom: 6 }}>Depth (front to back): not available from this photo</Muted>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {onUploadSidePhoto && <Button small variant="ghost" title="Upload side photo" onPress={onUploadSidePhoto} />}
          {onFocusDepth && <Button small variant="ghost" title="Enter depth" onPress={onFocusDepth} />}
        </View>
      </View>
    </Card>
  );
}
