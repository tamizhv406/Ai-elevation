import {
  BUILDING_TYPE_LABEL,
  formatMetres,
  neutralDesign,
  slugStyle,
  type Budget,
  type DesignTemplate,
  type Elevation,
  type Material,
  type StyleInfo,
} from "@aes/shared";
import { Link, Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Image, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { ImportedModelViewer } from "@/components/imported-model-viewer";
import { ModelViewer } from "@/components/model-viewer";
import { Badge, Button, Card, Chip, ElevationStatusBadge, ErrorView, Field, H, Loading, Muted, Notice, ProgressBar, ProjectStatusBadge, s } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useFocusData, useJobStream } from "@/lib/hooks";
import { downloadAndShare, useAuthHeaders } from "@/lib/media";
import { colors } from "@/lib/theme";

let materialCache: Material[] | null = null;
let styleCache: StyleInfo[] | null = null;

const BUDGETS: { key: Budget; label: string }[] = [
  { key: "budget", label: "Budget" },
  { key: "standard", label: "Standard" },
  { key: "premium", label: "Premium" },
  { key: "luxury", label: "Luxury" },
];

type MobileFilterKey = "all" | "budget" | "standard" | "premium" | "luxury" | "glass" | "jaali";
const MOBILE_FILTERS: { key: MobileFilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "budget", label: "Budget" },
  { key: "standard", label: "Standard" },
  { key: "premium", label: "Premium" },
  { key: "luxury", label: "Luxury" },
  { key: "glass", label: "Glass balcony" },
  { key: "jaali", label: "Jaali" },
];

function DesignCard({
  e,
  headers,
  onFeedback,
}: {
  e: Elevation;
  headers: Record<string, string> | null;
  onFeedback: (id: string, value: "like" | "dislike") => void;
}) {
  const v = e.current_version;
  return (
    <View style={[s.card, { padding: 0, overflow: "hidden" }]}>
      <Link href={{ pathname: "/elevation/[id]", params: { id: e.id } }} asChild>
        <Pressable>
          {v?.has_snapshot && headers ? (
            <Image source={{ uri: api.elevations.snapshotUrl(v.id), headers }} style={{ width: "100%", aspectRatio: 4 / 3, backgroundColor: colors.mist }} resizeMode="cover" accessibilityLabel={`Preview of ${e.name}`} />
          ) : (
            <View style={{ aspectRatio: 4 / 3, backgroundColor: colors.beige100, alignItems: "center", justifyContent: "center" }}><Muted>Open to view in 3D</Muted></View>
          )}
          <View style={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 8 }}>
            <View style={[s.row, { justifyContent: "space-between" }]}><Text style={{ fontWeight: "600", fontSize: 15, color: colors.charcoal, flex: 1 }} numberOfLines={1}>{e.name}</Text><ElevationStatusBadge status={e.status} /></View>
            <Muted>{slugStyle(e.style)} · version {v?.version_number ?? 1}{e.is_favorite ? " · ♥ favourite" : ""}</Muted>
          </View>
        </Pressable>
      </Link>
      <View style={[s.row, { gap: 8, paddingHorizontal: 14, paddingBottom: 12, paddingTop: 4 }]}>
        <Chip label={e.user_feedback === "like" ? "👍 Liked" : "👍 Like"} selected={e.user_feedback === "like"} onPress={() => onFeedback(e.id, "like")} />
        <Chip label={e.user_feedback === "dislike" ? "👎 Disliked" : "👎 Dislike"} selected={e.user_feedback === "dislike"} onPress={() => onFeedback(e.id, "dislike")} />
      </View>
    </View>
  );
}

export default function ProjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isDesigner = user?.role !== "customer";
  const headers = useAuthHeaders();
  const [busy, setBusy] = useState<string | null>(null);
  const [previewModelId, setPreviewModelId] = useState<string | null>(null);
  const [showGenerator, setShowGenerator] = useState(false);
  const [selectedStyles, setSelectedStyles] = useState<string[]>(["modern"]);
  const [genCount, setGenCount] = useState(3);
  const [genBudget, setGenBudget] = useState<Budget>("standard");
  const [genNotes, setGenNotes] = useState("");
  const [activeFilter, setActiveFilter] = useState<MobileFilterKey>("all");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);

  const data = useFocusData(async () => {
    const [project, elevations, structure, inputs, materials, styles, templates] = await Promise.all([
      api.projects.get(id),
      api.elevations.list(id),
      api.structures.get(id).catch(() => null),
      isDesigner ? api.uploads.list(id) : Promise.resolve([]),
      materialCache ? Promise.resolve(materialCache) : api.materials.list().catch(() => []),
      isDesigner ? (styleCache ? Promise.resolve(styleCache) : api.elevations.styles().catch(() => [])) : Promise.resolve([]),
      isDesigner ? api.elevations.listTemplates().catch(() => [] as DesignTemplate[]) : Promise.resolve([] as DesignTemplate[]),
    ]);
    if (materials.length) materialCache = materials;
    if (styles.length) styleCache = styles;
    const structureHomeScene = structure?.latest_confirmed_id
      ? await api.structures.homeScene(structure.latest_confirmed_id).catch(() => null)
      : null;
    return { project, elevations, structure, inputs, materials, styles, templates, structureHomeScene };
  }, [id]);

  const jobStream = useJobStream({
    jobId: activeJobId,
    projectId: id,
    onComplete: (job) => {
      setActiveJobId(null);
      if (job.status === "succeeded") {
        setShowGenerator(false);
        void data.reload();
        Alert.alert("Designs ready", "New elevation concepts have been generated.");
      } else if (job.status === "failed") {
        Alert.alert("Generation failed", job.error ?? "Please try again.");
      }
    },
  });

  if (data.loading && !data.data) return <Loading />;
  if (data.error || !data.data) return <ErrorView error={data.error} onRetry={data.reload} />;
  const { project: p, elevations, structure, inputs, materials, styles, templates, structureHomeScene } = data.data;
  const confirmed = structure?.current?.status === "confirmed" ? structure.current.geometry : null;
  const draftStructure = structure?.current && structure.current.status !== "confirmed" ? structure.current : null;
  const canGenerate = Boolean(confirmed || structure?.current?.geometry?.has_3d_model);
  const previewInput = inputs.find((x) => x.id === previewModelId && x.kind === "model3d") ?? null;

  const filteredElevations = elevations
    .filter((e) => {
      if (activeFilter === "all") return true;
      const d = e.current_version?.design;
      if (activeFilter === "glass" || activeFilter === "jaali") return d?.balcony_style === activeFilter;
      return d?.budget === activeFilter;
    })
    .sort((a, b) => {
      const scoreA = (a.user_feedback === "like" ? 2 : a.user_feedback === "dislike" ? -2 : 0) + (a.is_favorite ? 1 : 0);
      const scoreB = (b.user_feedback === "like" ? 2 : b.user_feedback === "dislike" ? -2 : 0) + (b.is_favorite ? 1 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return b.created_at.localeCompare(a.created_at);
    });

  async function applyTemplateMobile(tpl: DesignTemplate) {
    setBusy(`tpl:${tpl.id}`);
    try {
      const res = await api.elevations.applyTemplate(p.id, tpl.id);
      await data.reload();
      if (res.dropped.length > 0) {
        Alert.alert(
          "Template applied",
          `Created “${res.elevation.name}”. ${res.dropped.length} colliding element(s) were safely omitted on this plot.`,
        );
      } else {
        Alert.alert("Template applied", `Created “${res.elevation.name}” fitted to this project.`);
      }
    } catch (e) {
      Alert.alert("Could not apply template", errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try { await fn(); await data.reload(); } catch (e) { Alert.alert("Something went wrong", errorMessage(e)); } finally { setBusy(null); }
  }

  function toggleStyle(key: string) {
    setSelectedStyles((prev) => {
      if (prev.includes(key)) {
        return prev.length > 1 ? prev.filter((x) => x !== key) : prev;
      }
      return [...prev, key];
    });
  }

  async function startGeneration() {
    if (selectedStyles.length === 0) return;
    setBusy("generate");
    try {
      const job = await api.elevations.generate(p.id, {
        styles: selectedStyles,
        count: genCount,
        allow_preliminary: !confirmed && Boolean(structure?.current?.geometry?.has_3d_model),
        preferences: {
          budget: genBudget,
          notes: genNotes.trim() || undefined,
        },
      });
      setActiveJobId(job.id);
    } catch (e) {
      Alert.alert("Could not start generation", errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={data.refreshing} onRefresh={data.pullToRefresh} />}>
      <Stack.Screen options={{ title: p.name }} />
      <Card>
        <View style={[s.row, { justifyContent: "space-between" }]}><Text style={{ fontSize: 19, fontWeight: "600", color: colors.charcoal, flex: 1 }}>{p.name}</Text><ProjectStatusBadge status={p.status} /></View>
        <Muted style={{ marginTop: 4 }}>{[p.location, BUILDING_TYPE_LABEL[p.building_type], `${p.floors} floor${p.floors === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</Muted>
        {isDesigner && <Muted>Customer: {p.customer_name ?? "not assigned"}</Muted>}
        {p.description ? <Text style={{ marginTop: 8, color: colors.charcoal700, fontSize: 14 }}>{p.description}</Text> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          {(isDesigner || p.allow_customer_downloads) && elevations.length > 0 && (
            <Button small variant="secondary" title="Export PDF" loading={busy === "pdf"} onPress={() => act("pdf", () => downloadAndShare(api.projects.exportPdfUrl(p.id), `${p.name.replace(/[^\w-]+/g, "_")}.pdf`, "application/pdf"))} />
          )}
          {isDesigner && p.customer_id && (p.shared_with_customer
            ? <Button small variant="ghost" title="Stop sharing" loading={busy === "share"} onPress={() => act("share", () => api.projects.unshare(p.id))} />
            : <Button small variant="accent" title="Share with customer" loading={busy === "share"} onPress={() => act("share", () => api.projects.share(p.id))} />)}
        </View>
      </Card>

      <Card>
        <View style={[s.row, { justifyContent: "space-between", marginBottom: 4 }]}>
          <H>Building structure</H>
          {isDesigner && (
            <Button
              small
              variant="secondary"
              title={confirmed ? "Review / Edit" : "Review & confirm"}
              onPress={() => router.push({ pathname: "/project/structure", params: { id: p.id } })}
            />
          )}
        </View>
        {confirmed ? (
          <>
            <View style={[s.row, { gap: 6, marginVertical: 6 }]}><Badge label={`Confirmed v${structure!.current!.version_number}`} tone="success" /></View>
            <Muted style={{ marginBottom: 10 }}>{formatMetres(confirmed.width)} × {formatMetres(confirmed.depth)} · {confirmed.floors.length} floors · {confirmed.openings.length} openings · {confirmed.roof.type} roof</Muted>
            {structureHomeScene && (
              <ModelViewer
                geometry={confirmed}
                design={neutralDesign()}
                materials={materials}
                homeScene={structureHomeScene}
                height={240}
                showFacadeToggle={false}
              />
            )}
          </>
        ) : draftStructure ? (
          <>
            <View style={[s.row, { gap: 6, marginVertical: 6 }]}><Badge label={`Draft v${draftStructure.version_number}`} tone="warning" /></View>
            <Muted style={{ marginBottom: 8 }}>
              {formatMetres(draftStructure.geometry.width)} × {formatMetres(draftStructure.geometry.depth)} · {draftStructure.geometry.floors.length} floors. Review dimensions and confirm before generating elevations.
            </Muted>
          </>
        ) : (
          <Muted style={{ marginTop: 6 }}>{isDesigner ? "Not built yet. Tap Review & confirm to create and verify the 3D building structure." : "Your designer is still preparing the building model."}</Muted>
        )}
      </Card>

      {isDesigner && (
        <Card>
          <View style={[s.row, { justifyContent: "space-between" }]}><H>Building inputs ({inputs.length})</H><Button small title="Upload" onPress={() => router.push({ pathname: "/project/upload", params: { id: p.id } })} /></View>
          {inputs.length === 0 ? <Muted style={{ marginTop: 6 }}>Upload floor plans, photos of each side, or a 3D model.</Muted> : inputs.slice(0, 8).map((i) => (
            <View key={i.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, marginTop: 8 }}>
              <View style={[s.row, { justifyContent: "space-between", gap: 8 }]}>
                <Text style={{ flex: 1, color: colors.charcoal }} numberOfLines={1}>{i.original_filename}</Text>
                {i.kind === "model3d" && (
                  <Button
                    small
                    variant={previewModelId === i.id ? "primary" : "secondary"}
                    title={previewModelId === i.id ? "Hide 3D" : "Preview 3D"}
                    onPress={() => setPreviewModelId((cur) => (cur === i.id ? null : i.id))}
                  />
                )}
                <Badge label={i.status === "analyzed" ? "Analysed" : i.status === "failed" ? "Failed" : "Analysing"} tone={i.status === "analyzed" ? "success" : i.status === "failed" ? "danger" : "info"} />
              </View>
              {i.floor_plan && i.floor_plan.total_pages > 1 && (
                <Muted style={{ fontSize: 12 }}>PDF page {i.floor_plan.page_number} of {i.floor_plan.total_pages}</Muted>
              )}
              {i.analysis?.summary ? <Muted>{i.analysis.summary}</Muted> : i.error ? <Muted style={{ color: colors.danger }}>{i.error}</Muted> : null}
              {i.kind === "photo" && i.status === "analyzed" && (
                <View style={{ marginTop: 6, alignSelf: "flex-start" }}>
                  <Button
                    small
                    variant="secondary"
                    title="Edit boxes & real size"
                    onPress={() => router.push({ pathname: "/project/structure", params: { id: p.id } })}
                  />
                </View>
              )}
            </View>
          ))}
          {previewInput && (
            <View style={{ marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line }}>
              <Muted style={{ marginBottom: 6, fontWeight: "600", color: colors.charcoal }}>
                3D Model Preview · {previewInput.original_filename}
              </Muted>
              <ImportedModelViewer url={api.uploads.fileUrl(previewInput.id)} format={previewInput.file_format} height={240} />
            </View>
          )}
        </Card>
      )}

      <View style={[s.row, { justifyContent: "space-between", marginTop: 4, marginBottom: 8 }]}>
        <H>{isDesigner ? "Elevation designs" : "Design options"}</H>
        {isDesigner && canGenerate && !activeJobId && (
          <Button
            small
            variant="accent"
            title={showGenerator ? "Close" : "Generate concepts"}
            onPress={() => setShowGenerator((v) => !v)}
          />
        )}
      </View>

      {isDesigner && activeJobId && (
        <Card>
          <H>Generating elevation concepts…</H>
          <Muted style={{ marginVertical: 6 }}>
            Status: {jobStream.job?.status ?? "queued"} ({Math.round((jobStream.job?.progress ?? 0) * 100)}%)
          </Muted>
          <ProgressBar value={jobStream.job?.progress ?? 0.1} />
        </Card>
      )}

      {isDesigner && showGenerator && !activeJobId && (
        <Card>
          <H style={{ marginBottom: 6 }}>Generate elevation concepts</H>
          <Muted style={{ marginBottom: 10 }}>Pick one or more architectural styles and a target finish tier.</Muted>
          <Text style={s.label}>Architectural styles</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 8 }}>
            {(styles.length > 0 ? styles : [{ key: "modern", label: "Modern" }, { key: "contemporary", label: "Contemporary" }, { key: "minimalist", label: "Minimalist" }, { key: "tropical", label: "Tropical" }]).map((st) => (
              <Chip key={st.key} label={st.label} selected={selectedStyles.includes(st.key)} onPress={() => toggleStyle(st.key)} />
            ))}
          </View>
          <Text style={s.label}>How many concepts</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 8 }}>
            {[1, 3, 6].map((n) => (
              <Chip key={n} label={`${n} concept${n === 1 ? "" : "s"}`} selected={genCount === n} onPress={() => setGenCount(n)} />
            ))}
          </View>
          <Text style={s.label}>Budget tier</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 8 }}>
            {BUDGETS.map((b) => (
              <Chip key={b.key} label={b.label} selected={genBudget === b.key} onPress={() => setGenBudget(b.key)} />
            ))}
          </View>
          <Field
            label="Styling preferences (optional)"
            value={genNotes}
            onChangeText={setGenNotes}
            placeholder="e.g. warm teak louvers, glass balcony railings, soft dusk lighting"
          />
          <Button
            title={`Generate ${genCount} concept${genCount === 1 ? "" : "s"}`}
            variant="accent"
            loading={busy === "generate"}
            onPress={startGeneration}
          />
        </Card>
      )}

      {elevations.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
          <View style={{ flexDirection: "row" }}>
            {MOBILE_FILTERS.map((f) => (
              <Chip key={f.key} label={f.label} selected={activeFilter === f.key} onPress={() => setActiveFilter(f.key)} />
            ))}
          </View>
        </ScrollView>
      )}

      {filteredElevations.length === 0 ? (
        <Notice>
          {isDesigner
            ? canGenerate
              ? elevations.length > 0
                ? "No designs match this filter chip."
                : "No designs yet. Tap Generate concepts above to create elevation options."
              : "No designs yet. Review & confirm the building structure above before generating concepts."
            : "Your designer hasn't shared any design options yet."}
        </Notice>
      ) : (
        filteredElevations.map((e) => (
          <DesignCard
            key={e.id}
            e={e}
            headers={headers}
            onFeedback={(eid, val) => void act(`fb:${eid}`, () => api.elevations.submitFeedback(eid, val))}
          />
        ))
      )}

      {isDesigner && (
        <Card>
          <H style={{ marginBottom: 6 }}>My templates ({templates.length})</H>
          {templates.length === 0 ? (
            <Muted>Save any elevation as a template from its 3D screen to apply it across projects.</Muted>
          ) : (
            templates.slice(0, 6).map((tpl) => (
              <View key={tpl.id} style={[s.row, { justifyContent: "space-between", paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line }]}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={{ fontWeight: "600", color: colors.charcoal }} numberOfLines={1}>{tpl.name}</Text>
                  <Muted style={{ fontSize: 12 }}>{tpl.custom_elements.length} element(s)</Muted>
                </View>
                <Button
                  small
                  variant="secondary"
                  title="Apply"
                  disabled={!canGenerate}
                  loading={busy === `tpl:${tpl.id}`}
                  onPress={() => void applyTemplateMobile(tpl)}
                />
              </View>
            ))
          )}
        </Card>
      )}
      <Muted style={{ textAlign: "center", marginTop: 8 }}>Concept designs for visualisation — not construction documents.</Muted>
    </ScrollView>
  );
}
