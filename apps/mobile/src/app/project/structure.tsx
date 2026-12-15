import {
  formatDateTime,
  formatMetres,
  neutralDesign,
  type Material,
  type RoofType,
  type StructureGeometry,
  type StructureVersion,
} from "@aes/shared";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, Text, View } from "react-native";
import { ModelViewer } from "@/components/model-viewer";
import { PhotoBoxEditor } from "@/components/photo-box-editor";
import { Badge, Button, Card, Chip, ErrorView, Field, H, Loading, Muted, Notice, ProvenanceBadge, s } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { useFocusData } from "@/lib/hooks";

const ROOF_TYPES: { key: RoofType; label: string }[] = [
  { key: "flat", label: "Flat" },
  { key: "gable", label: "Gable" },
  { key: "hip", label: "Hip" },
  { key: "shed", label: "Shed" },
];

let materialCache: Material[] | null = null;

function cloneGeometry(g: StructureGeometry): StructureGeometry {
  return JSON.parse(JSON.stringify(g)) as StructureGeometry;
}

function validateStructureDraft(g: StructureGeometry): string[] {
  const errs: string[] = [];
  if (!(g.width > 2 && g.width <= 200)) errs.push("Building width must be between 2 and 200 m.");
  if (!(g.depth > 2 && g.depth <= 200)) errs.push("Building depth must be between 2 and 200 m.");
  if (!(g.plinth_height >= 0 && g.plinth_height <= 3)) errs.push("Plinth height must be between 0 and 3 m.");
  for (const fl of g.floors) {
    if (!(fl.height > 1.8 && fl.height <= 12)) {
      errs.push(`${fl.label || `Floor ${fl.index}`} height must be between 1.8 and 12 m.`);
    }
  }
  return errs;
}

function parsePositiveFloat(text: string): number | null {
  const v = Number.parseFloat(text.replace(",", "."));
  return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
}

export default function StructureReviewScreen() {
  const { id: projectId } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [draft, setDraft] = useState<StructureGeometry | null>(null);
  const [loadedVersionId, setLoadedVersionId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const [widthText, setWidthText] = useState("");
  const [depthText, setDepthText] = useState("");
  const [plinthText, setPlinthText] = useState("");
  const [floorTexts, setFloorTexts] = useState<string[]>([]);
  const [pitchText, setPitchText] = useState("");
  const [overhangText, setOverhangText] = useState("");
  const [parapetText, setParapetText] = useState("");

  function syncDraftInputs(geom: StructureGeometry, versionId: string) {
    const cloned = cloneGeometry(geom);
    setDraft(cloned);
    setLoadedVersionId(versionId);
    setWidthText(String(cloned.width));
    setDepthText(String(cloned.depth));
    setPlinthText(String(cloned.plinth_height));
    setFloorTexts(cloned.floors.map((f) => String(f.height)));
    setPitchText(String(cloned.roof.pitch_deg));
    setOverhangText(String(cloned.roof.overhang));
    setParapetText(String(cloned.roof.parapet_height));
    setDirty(false);
  }

  const data = useFocusData(async () => {
    const [project, summary, materials, inputs] = await Promise.all([
      api.projects.get(projectId),
      api.structures.get(projectId),
      materialCache ? Promise.resolve(materialCache) : api.materials.list().catch(() => []),
      api.uploads.list(projectId).catch(() => []),
    ]);
    if (materials.length) materialCache = materials;
    if (summary.current && summary.current.id !== loadedVersionId) {
      syncDraftInputs(summary.current.geometry, summary.current.id);
    }
    return { project, summary, materials, inputs };
  }, [projectId]);

  if (data.loading && !data.data) return <Loading />;
  if (data.error || !data.data) return <ErrorView error={data.error} onRetry={data.reload} />;

  const { project, summary, materials, inputs } = data.data;
  const current: StructureVersion | null = summary.current;

  function updateDraft(mutator: (next: StructureGeometry) => void) {
    if (!draft) return;
    const next = cloneGeometry(draft);
    mutator(next);
    setDraft(next);
    setDirty(true);
  }

  async function runAction(key: string, fn: () => Promise<StructureVersion | unknown>, message?: string) {
    setBusy(key);
    try {
      const res = await fn();
      if (res && typeof res === "object" && "geometry" in res && "id" in res) {
        const sv = res as StructureVersion;
        syncDraftInputs(sv.geometry, sv.id);
      }
      await data.reload();
      if (message) Alert.alert("Structure updated", message);
    } catch (e) {
      Alert.alert("Could not update structure", errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const validationErrors = draft ? validateStructureDraft(draft) : [];

  async function saveDraft(confirmAfter: boolean) {
    if (!draft) return;
    const errs = validateStructureDraft(draft);
    if (errs.length > 0) {
      Alert.alert("Check dimensions", errs.join("\n"));
      return;
    }
    const next = cloneGeometry(draft);
    next.width_known = true;
    next.depth_known = true;
    next.provenance = {
      ...next.provenance,
      width: "user_confirmed",
      depth: "user_confirmed",
      floor_height: "user_confirmed",
    };
    await runAction(
      confirmAfter ? "confirm" : "save",
      () => api.structures.save(project.id, next, confirmAfter, notes.trim() || undefined),
      confirmAfter ? "Structure saved and confirmed. You can now generate elevation concepts." : "Structure draft saved.",
    );
    if (confirmAfter) setNotes("");
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <ScrollView
        style={s.screen}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={data.refreshing} onRefresh={data.pullToRefresh} />}
      >
        <Stack.Screen options={{ title: `Structure · ${project.name}` }} />

        {!current || !draft ? (
          <Card>
            <H>No structure model yet</H>
            <Muted style={{ marginTop: 6, marginBottom: 12 }}>
              Start a 3D structure from your project&apos;s plot/building dimensions or rebuild it from uploaded floor plans and 3D models ({inputs.length} uploaded).
            </Muted>
            <Button
              title="Build from project dimensions"
              loading={busy === "fromProject"}
              onPress={() => runAction("fromProject", () => api.structures.fromProject(project.id), "Draft structure created.")}
              style={{ marginBottom: 8 }}
            />
            <Button
              variant="secondary"
              title="Rebuild 3D from uploads"
              loading={busy === "rebuild"}
              onPress={() => runAction("rebuild", () => api.structures.rebuild3d(project.id, { accept_preliminary: true }))}
            />
          </Card>
        ) : (
          <>
            <Card>
              <View style={[s.row, { justifyContent: "space-between", marginBottom: 6 }]}>
                <H>Structure v{current.version_number}</H>
                <Badge label={current.status === "confirmed" ? "Confirmed" : "Draft"} tone={current.status === "confirmed" ? "success" : "warning"} />
              </View>
              <Muted style={{ marginBottom: 10 }}>
                {formatMetres(draft.width)} × {formatMetres(draft.depth)} · {draft.floors.length} floor{draft.floors.length === 1 ? "" : "s"} · {draft.openings.length} openings · {draft.balconies.length} balconies · {formatDateTime(current.created_at)}
              </Muted>
              <ModelViewer
                geometry={draft}
                design={neutralDesign()}
                materials={materials}
                homeScene={dirty ? null : (current.home_scene as never ?? null)}
                height={260}
                showFacadeToggle={false}
              />
            </Card>

            {current.missing.length > 0 && (
              <Notice tone="warning">
                Missing / unverified items: {current.missing.join(", ")}. Review and confirm the dimensions below before generating elevations.
              </Notice>
            )}

            {draft.preliminary && (
              <Notice tone="info">
                Preliminary structure — confirm dimensions below to lock the building geometry.
              </Notice>
            )}

            <Card>
              <View style={[s.row, { justifyContent: "space-between", marginBottom: 10 }]}>
                <H>Overall dimensions</H>
                <ProvenanceBadge value={draft.provenance?.width} />
              </View>

              <View style={{ flexDirection: "row", gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Field
                    label="Front width (m)"
                    value={widthText}
                    onChangeText={(txt) => {
                      setWidthText(txt);
                      const v = parsePositiveFloat(txt);
                      if (v !== null) updateDraft((n) => { n.width = v; n.width_known = true; });
                    }}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Field
                    label="Depth (m)"
                    value={depthText}
                    onChangeText={(txt) => {
                      setDepthText(txt);
                      const v = parsePositiveFloat(txt);
                      if (v !== null) updateDraft((n) => { n.depth = v; n.depth_known = true; });
                    }}
                    keyboardType="decimal-pad"
                  />
                </View>
              </View>

              <Field
                label="Plinth height (m)"
                value={plinthText}
                onChangeText={(txt) => {
                  setPlinthText(txt);
                  const v = parsePositiveFloat(txt);
                  if (v !== null) updateDraft((n) => { n.plinth_height = v; });
                }}
                keyboardType="decimal-pad"
              />

              <Text style={[s.label, { marginTop: 4 }]}>Floor heights (m)</Text>
              {draft.floors.map((fl, idx) => (
                <Field
                  key={fl.index}
                  label={fl.label || `Floor ${fl.index}`}
                  value={floorTexts[idx] ?? String(fl.height)}
                  onChangeText={(txt) => {
                    const nextTexts = [...floorTexts];
                    nextTexts[idx] = txt;
                    setFloorTexts(nextTexts);
                    const v = parsePositiveFloat(txt);
                    if (v !== null) {
                      updateDraft((n) => {
                        if (n.floors[idx]) n.floors[idx].height = v;
                      });
                    }
                  }}
                  keyboardType="decimal-pad"
                />
              ))}
            </Card>

            <Card>
              <H style={{ marginBottom: 8 }}>Roof profile</H>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 8 }}>
                {ROOF_TYPES.map((rt) => (
                  <Chip
                    key={rt.key}
                    label={rt.label}
                    selected={draft.roof.type === rt.key}
                    onPress={() => updateDraft((n) => {
                      n.roof.type = rt.key;
                      if (rt.key === "flat") n.roof.pitch_deg = 0;
                      else if (n.roof.pitch_deg < 5) n.roof.pitch_deg = 22;
                    })}
                  />
                ))}
              </View>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Field
                    label="Pitch (deg)"
                    value={pitchText}
                    editable={draft.roof.type !== "flat"}
                    onChangeText={(txt) => {
                      setPitchText(txt);
                      const v = parsePositiveFloat(txt);
                      if (v !== null) updateDraft((n) => { n.roof.pitch_deg = Math.max(0, Math.min(60, v)); });
                    }}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Field
                    label="Overhang (m)"
                    value={overhangText}
                    onChangeText={(txt) => {
                      setOverhangText(txt);
                      const v = parsePositiveFloat(txt);
                      if (v !== null) updateDraft((n) => { n.roof.overhang = Math.max(0, Math.min(2.5, v)); });
                    }}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Field
                    label="Parapet (m)"
                    value={parapetText}
                    onChangeText={(txt) => {
                      setParapetText(txt);
                      const v = parsePositiveFloat(txt);
                      if (v !== null) updateDraft((n) => { n.roof.parapet_height = Math.max(0, Math.min(2, v)); });
                    }}
                    keyboardType="decimal-pad"
                  />
                </View>
              </View>
            </Card>

            {inputs
              .filter((inp) => inp.kind === "photo" && inp.status === "analyzed")
              .slice(0, 2)
              .map((photoInp) => (
                <PhotoBoxEditor
                  key={photoInp.id}
                  input={photoInp}
                  onUploadSidePhoto={() => router.push({ pathname: "/project/upload", params: { id: project.id } })}
                  onSaved={(res) => {
                    if (res.structure_version) {
                      syncDraftInputs(res.structure_version.geometry, res.structure_version.id);
                    }
                    void data.reload();
                  }}
                />
              ))}

            <Card>
              <Field
                label="Review notes"
                value={notes}
                onChangeText={setNotes}
                placeholder="Optional note for this structure version"
                multiline
              />

              {validationErrors.length > 0 && (
                <Notice tone="danger">{validationErrors.join(" ")}</Notice>
              )}

              <Button
                title={dirty || current.status !== "confirmed" ? "Save & Confirm Structure" : "Confirmed"}
                variant="accent"
                disabled={validationErrors.length > 0 || (!dirty && current.status === "confirmed")}
                loading={busy === "confirm"}
                onPress={() => {
                  if (!dirty && current.status === "draft") {
                    void runAction("confirm", () => api.structures.confirm(current.id), "Structure confirmed.");
                  } else {
                    void saveDraft(true);
                  }
                }}
                style={{ marginBottom: 8 }}
              />
              <Button
                title="Save draft"
                variant="secondary"
                disabled={!dirty || validationErrors.length > 0}
                loading={busy === "save"}
                onPress={() => saveDraft(false)}
                style={{ marginBottom: 8 }}
              />
              <Button
                title="Rebuild 3D from uploads"
                variant="ghost"
                loading={busy === "rebuild"}
                onPress={() => runAction("rebuild", () => api.structures.rebuild3d(project.id, { accept_preliminary: true, preserve_manual_edits: true }), "Structure rebuilt from uploaded inputs.")}
              />
              {current.status === "confirmed" && (
                <Button
                  title="Back to project"
                  variant="ghost"
                  onPress={() => router.back()}
                  style={{ marginTop: 4 }}
                />
              )}
            </Card>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
