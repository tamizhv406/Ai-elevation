import {
  ZONE_LABEL,
  ZONES,
  advisorScoreTone,
  formatDateTime,
  slugStyle,
  sortAdvisorRecommendations,
  timeAgo,
  type ClimateZone,
  type Comment,
  type CopilotBudgetTier,
  type CopilotFacadeScope,
  type CopilotResponse,
  type DesignIntent,
  type ElevationDesign,
  type FacadeAdvisorResponse,
  type FacingDirection,
  type Material,
  type PhotorealEnvironmentPreset,
  type PhotorealLightingMood,
  type PhotorealRenderOut,
  type StudioViewMode,
} from "@aes/shared";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Alert, Image, KeyboardAvoidingView, Platform, ScrollView, Switch, Text, TextInput, View } from "react-native";
import { FacadeEditWorkbench } from "@/components/facade-edit-workbench";
import { ModelViewer, type ModelViewerHandle } from "@/components/model-viewer";
import { Badge, Button, Card, Chip, ElevationStatusBadge, ErrorView, Field, H, Loading, Muted, Notice, s } from "@/components/ui";
import { createHistory, type HistoryState } from "@/lib/history";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useFocusData } from "@/lib/hooks";
import { fetchImageDataUrl, useAuthHeaders } from "@/lib/media";
import { colors } from "@/lib/theme";

let materialCache: Material[] | null = null;

const QUICK_CHIPS: { label: string; prompt: string }[] = [
  { label: "Kerala Tropical", prompt: "Kerala tropical front elevation with teak wood louvers, warm dusk lights and glass railing" },
  { label: "Luxury Dusk Glow", prompt: "Contemporary luxury facade with travertine stone, bronze accents, wall sconce lights and warm dusk glow" },
  { label: "Minimalist White & Wood", prompt: "Minimalist white stucco with wood accent, cantilevered cornice and glass railing" },
  { label: "Jaali & Sandstone", prompt: "Indian contemporary facade with terracotta jaali screen, beige sandstone portal and sloped chajja hoods" },
];

const FACING_OPTIONS: { short: string; value: FacingDirection }[] = [
  { short: "N", value: "North" },
  { short: "NE", value: "North-East" },
  { short: "E", value: "East" },
  { short: "SE", value: "South-East" },
  { short: "S", value: "South" },
  { short: "SW", value: "South-West" },
  { short: "W", value: "West" },
  { short: "NW", value: "North-West" },
];

const CLIMATE_OPTIONS: { value: ClimateZone; label: string }[] = [
  { value: "hot_humid", label: "Hot & Humid" },
  { value: "hot_dry", label: "Hot & Dry" },
  { value: "composite", label: "Composite" },
  { value: "moderate", label: "Moderate" },
];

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

export default function ElevationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const isCustomer = user?.role === "customer";
  const headers = useAuthHeaders();
  const viewerRef = useRef<ModelViewerHandle>(null);

  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [tab, setTab] = useState<"materials" | "edit" | "studio" | "versions" | "feedback">("materials");
  const [editHistory, setEditHistory] = useState<HistoryState<ElevationDesign> | null>(null);
  const [editSyncedVersionId, setEditSyncedVersionId] = useState<string | null>(null);
  const [night, setNight] = useState(false);
  const [viewMode, setViewMode] = useState<StudioViewMode>("outside");
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [comments, setComments] = useState<Comment[]>([]);

  // AI Copilot state
  const [copilotPrompt, setCopilotPrompt] = useState("");
  const [copilotScope, setCopilotScope] = useState<CopilotFacadeScope>("front");
  const [copilotBudget, setCopilotBudget] = useState<CopilotBudgetTier>("standard");
  const [copilotProposal, setCopilotProposal] = useState<CopilotResponse | null>(null);
  const [editedIntent, setEditedIntent] = useState<DesignIntent | null>(null);
  const [comparingBefore, setComparingBefore] = useState(false);

  // Climate Advisor state
  const [facing, setFacing] = useState<FacingDirection>("North");
  const [climate, setClimate] = useState<ClimateZone>("composite");
  const [advisorReport, setAdvisorReport] = useState<FacadeAdvisorResponse | null>(null);

  // Photoreal Studio state
  const [renderMood, setRenderMood] = useState<PhotorealLightingMood>("daylight");
  const [renderEnv, setRenderEnv] = useState<PhotorealEnvironmentPreset>("indian_residential");
  const [controlStrength, setControlStrength] = useState(0.82);
  const [renderNotes, setRenderNotes] = useState("");
  const [renders, setRenders] = useState<PhotorealRenderOut[]>([]);
  const [activeRender, setActiveRender] = useState<PhotorealRenderOut | null>(null);

  const data = useFocusData(async () => {
    const [detail, materials, homeScene, photorealList] = await Promise.all([
      api.elevations.get(id),
      materialCache ? Promise.resolve(materialCache) : api.materials.list(),
      api.elevations.homeScene(id).catch(() => null),
      api.elevations.photorealRenders(id).catch(() => [] as PhotorealRenderOut[]),
    ]);
    const interiorDesign = await api.interiors.get(detail.project.id, detail.structure.id).catch(() => null);
    materialCache = materials;
    setRenders(photorealList);
    if (photorealList.length > 0) setActiveRender((cur) => cur ?? photorealList[0]);
    return { detail, materials, homeScene, interiorDesign };
  }, [id]);

  const projectId = data.data?.detail.project.id;
  const loadComments = () => projectId ? api.comments.list(projectId, id).then(setComments).catch(() => {}) : Promise.resolve();
  useEffect(() => { void loadComments(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (data.loading && !data.data) return <Loading />;
  if (data.error || !data.data) return <ErrorView error={data.error} onRetry={data.reload} />;
  const { detail, materials, homeScene, interiorDesign } = data.data;
  const e = detail.elevation;
  const v = e.current_version!;
  const savedDesign = homeScene?.elevation_design ?? v.design;
  const effEditHistory =
    editHistory && editSyncedVersionId === v.id
      ? editHistory
      : createHistory(JSON.parse(JSON.stringify(savedDesign)) as ElevationDesign, 50);
  const editDirty = effEditHistory.past.length > 0;
  const activeDesign =
    copilotProposal && !comparingBefore
      ? copilotProposal.proposed_design
      : !isCustomer && editDirty
        ? effEditHistory.present
        : savedDesign;

  async function act(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    try { await fn(); if (done) Alert.alert(done); await data.reload(); await loadComments(); } catch (err) { Alert.alert("Something went wrong", errorMessage(err)); } finally { setBusy(null); }
  }

  const decide = (decision: "approved" | "rejected") => Alert.alert(
    decision === "approved" ? "Approve this design?" : "Reject this design?",
    decision === "approved" ? `You are approving version ${v.version_number} of “${e.name}”. This confirms the concept direction, not a construction approval.` : "Your designer will be notified.",
    [{ text: "Cancel", style: "cancel" }, { text: decision === "approved" ? "Approve" : "Reject", style: decision === "approved" ? "default" : "destructive", onPress: () => act("decide", () => api.elevations.decide(e.id, decision), decision === "approved" ? "Design approved" : "Design rejected") }],
  );

  async function post(kind: "comment" | "modification_request") {
    if (comment.trim().length < (kind === "modification_request" ? 3 : 1)) return;
    await act(kind, () => api.comments.create(detail.project.id, { body: comment.trim(), elevation_id: e.id, kind }), kind === "modification_request" ? "Request sent to your designer" : undefined);
    setComment("");
  }

  async function runCopilot(overridePrompt?: string, confirmedIntent?: DesignIntent) {
    const promptText = (overridePrompt ?? copilotPrompt).trim();
    if (promptText.length < 3) {
      Alert.alert("Enter a prompt", "Describe the facade changes you want (at least 3 characters).");
      return;
    }
    setBusy("copilot");
    try {
      const res = await api.elevations.copilot(e.id, {
        prompt: promptText,
        current_design: activeDesign,
        facade_scope: copilotScope,
        budget_tier: copilotBudget,
        confirmed_intent: confirmedIntent,
      });
      setCopilotProposal(res);
      setEditedIntent(null);
      setComparingBefore(false);
      if (res.lighting_mood === "dusk") setNight(true);
      else if (res.lighting_mood === "daylight") setNight(false);
    } catch (err) {
      Alert.alert("AI Copilot failed", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function keepCopilotProposal() {
    if (!copilotProposal) return;
    setBusy("keep");
    try {
      await api.elevations.saveVersion(e.id, copilotProposal.proposed_design, copilotProposal.summary);
      setCopilotProposal(null);
      setComparingBefore(false);
      await data.reload();
      Alert.alert("Saved", "AI Copilot design saved as a new version.");
    } catch (err) {
      Alert.alert("Could not save version", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function runAdvisor() {
    setBusy("advisor");
    try {
      const report = await api.elevations.advisor(e.id, {
        current_design: activeDesign,
        facing_direction: facing,
        climate_zone: climate,
      });
      setAdvisorReport(report);
    } catch (err) {
      Alert.alert("Climate Advisor failed", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function runPhotoreal() {
    setBusy("photoreal");
    try {
      let snapshotDataUrl = await viewerRef.current?.captureSnapshot();
      if (!snapshotDataUrl && v.has_snapshot) {
        snapshotDataUrl = await fetchImageDataUrl(api.elevations.snapshotUrl(v.id), "image/png");
      }
      if (!snapshotDataUrl) {
        Alert.alert("Snapshot unavailable", "Wait for the 3D view to finish loading and try again.");
        return;
      }
      const rendered = await api.elevations.photorealRender(e.id, {
        snapshot_data_url: snapshotDataUrl,
        lighting_mood: renderMood,
        environment_preset: renderEnv,
        control_strength: controlStrength,
        custom_notes: renderNotes.trim() || null,
      });
      setActiveRender(rendered);
      setRenders((prev) => [rendered, ...prev.filter((x) => x.id !== rendered.id)]);
      Alert.alert("Photoreal render ready", "Structure-locked photorealistic view generated.");
    } catch (err) {
      Alert.alert("Photoreal render failed", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function saveMobileFacadeEdits() {
    if (isCustomer) return;
    setBusy("save_edit");
    try {
      await api.elevations.saveVersion(e.id, effEditHistory.present, "Edited facade layout on mobile");
      setEditHistory(null);
      setEditSyncedVersionId(null);
      await data.reload();
      Alert.alert("Saved", "Elevation design saved as a new version.");
    } catch (err) {
      Alert.alert("Could not save edits", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const sortedRecs = sortAdvisorRecommendations(advisorReport?.recommendations ?? []);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <ScrollView ref={scrollRef} style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Stack.Screen options={{ title: e.name }} />
        <ModelViewer
          ref={viewerRef}
          geometry={detail.structure.geometry}
          design={activeDesign}
          materials={materials}
          homeScene={copilotProposal || editDirty ? null : homeScene}
          night={night}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          interiorDesign={interiorDesign}
        />
        <View style={[s.row, { justifyContent: "space-between", marginVertical: 12 }]}>
          <View style={{ flex: 1 }}>
            <View style={[s.row, { gap: 8 }]}><Text style={{ fontSize: 19, fontWeight: "600", color: colors.charcoal, flexShrink: 1 }}>{e.name}</Text><ElevationStatusBadge status={e.status} /></View>
            <Muted>{slugStyle(e.style)} · version {v.version_number} · {activeDesign.budget}</Muted>
          </View>
          <View style={{ alignItems: "center" }}><Switch value={night} onValueChange={setNight} accessibilityLabel="Night view" trackColor={{ true: colors.bronze }} /><Muted style={{ fontSize: 11 }}>Night</Muted></View>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          <Button small variant="secondary" title={e.is_favorite ? "♥ Favourite" : "♡ Favourite"} loading={busy === "fav"} onPress={() => act("fav", () => api.elevations.favorite(e.id))} />
          <Button small variant={e.user_feedback === "like" ? "accent" : "secondary"} title="👍 Like" loading={busy === "like"} onPress={() => act("like", () => api.elevations.submitFeedback(e.id, "like"), "Preference saved")} />
          <Button small variant={e.user_feedback === "dislike" ? "danger" : "secondary"} title="👎 Dislike" loading={busy === "dislike"} onPress={() => act("dislike", () => api.elevations.submitFeedback(e.id, "dislike"), "Preference saved")} />
          {!isCustomer && (
            <Button
              small
              variant="secondary"
              title="Save as template"
              loading={busy === "save_tpl"}
              onPress={() => act("save_tpl", () => api.elevations.saveAsTemplate(e.id, `${e.name} Template`), "Saved to My templates")}
            />
          )}
          {!isCustomer && !e.shared && <Button small variant="accent" title="Share with customer" loading={busy === "share"} onPress={() => act("share", () => api.elevations.share(e.id), "Shared with the customer")} />}
          {!isCustomer && (e.status === "approved" || e.status === "rejected") && <Button small variant="secondary" title="Reopen" loading={busy === "reopen"} onPress={() => act("reopen", () => api.elevations.reopen(e.id))} />}
        </View>

        {isCustomer && e.status !== "approved" && (
          <Card>
            <H>Your decision</H>
            <Muted style={{ marginVertical: 6 }}>Approve this design, reject it, or ask for changes in the feedback tab.</Muted>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button title="Approve" variant="accent" style={{ flex: 1 }} loading={busy === "decide"} onPress={() => decide("approved")} />
              <Button title="Reject" variant="secondary" style={{ flex: 1 }} onPress={() => decide("rejected")} />
            </View>
            <Button small variant="ghost" title="Request changes" onPress={() => setTab("feedback")} style={{ marginTop: 6 }} />
          </Card>
        )}
        {e.status === "approved" && <Notice>This design was approved{isCustomer ? "" : " by the customer"}. Concept approval is not a construction approval.</Notice>}
        {!isCustomer && e.structure_outdated && <Notice tone="warning">A newer structure version was confirmed. Move this design to it from the web workspace.</Notice>}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
          <View style={{ flexDirection: "row" }}>
            <Chip label="Materials" selected={tab === "materials"} onPress={() => setTab("materials")} />
            {!isCustomer && <Chip label="Edit" selected={tab === "edit"} onPress={() => setTab("edit")} />}
            {!isCustomer && <Chip label="AI Studio" selected={tab === "studio"} onPress={() => setTab("studio")} />}
            <Chip label={`Versions (${detail.versions.length})`} selected={tab === "versions"} onPress={() => setTab("versions")} />
            <Chip label={`Feedback${comments.length ? ` (${comments.length})` : ""}`} selected={tab === "feedback"} onPress={() => setTab("feedback")} />
          </View>
        </ScrollView>

        {tab === "edit" && !isCustomer && (
          <FacadeEditWorkbench
            elevationId={e.id}
            geometry={detail.structure.geometry}
            materials={materials}
            history={effEditHistory}
            dirty={editDirty}
            saving={busy === "save_edit"}
            onHistoryChange={(nextHist) => {
              setEditSyncedVersionId(v.id);
              setEditHistory(nextHist);
            }}
            onSave={() => void saveMobileFacadeEdits()}
            onPreview3D={() => {
              scrollRef.current?.scrollTo({ y: 0, animated: true });
            }}
            onZoneApplied={async () => {
              setEditHistory(null);
              setEditSyncedVersionId(null);
              await data.reload();
              Alert.alert("Zone updated", "Saved a new elevation version with your customized zone.");
            }}
          />
        )}

        {tab === "materials" && (
          <Card>
            {activeDesign.rationale ? <Muted style={{ marginBottom: 10 }}>{activeDesign.rationale}</Muted> : null}
            {ZONES.map((z) => {
              const m = materials.find((x) => x.code === activeDesign.zones[z]);
              return (
                <View key={z} style={[s.row, { justifyContent: "space-between", paddingVertical: 7, borderTopWidth: 1, borderTopColor: colors.line }]}>
                  <Muted>{ZONE_LABEL[z]}</Muted>
                  <View style={[s.row, { gap: 8, flexShrink: 1 }]}><Text style={{ color: colors.charcoal, fontSize: 13, flexShrink: 1 }} numberOfLines={1}>{m?.name ?? activeDesign.zones[z]}</Text><View style={{ width: 16, height: 16, borderRadius: 4, backgroundColor: activeDesign.palette?.[z] ?? m?.color_hex ?? "#ccc", borderWidth: 1, borderColor: colors.line }} /></View>
                </View>
              );
            })}
          </Card>
        )}

        {tab === "studio" && !isCustomer && (
          <>
            <Card>
              <H>AI Design Copilot</H>
              <Muted style={{ marginTop: 4, marginBottom: 10 }}>Describe facade updates in plain language and preview them directly in 3D.</Muted>
              <Field
                label="Elevation idea"
                value={copilotPrompt}
                onChangeText={setCopilotPrompt}
                placeholder="e.g. Kerala tropical with teak louvers, warm dusk lights and glass railing"
                multiline
              />
              <Text style={s.label}>Facade scope</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 6 }}>
                <Chip label="Front" selected={copilotScope === "front"} onPress={() => setCopilotScope("front")} />
                <Chip label="All facades" selected={copilotScope === "all"} onPress={() => setCopilotScope("all")} />
              </View>
              <Text style={s.label}>Budget tier</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 6 }}>
                {(["budget", "standard", "premium", "luxury"] as CopilotBudgetTier[]).map((tier) => (
                  <Chip key={tier} label={slugStyle(tier)} selected={copilotBudget === tier} onPress={() => setCopilotBudget(tier)} />
                ))}
              </View>
              <Text style={s.label}>Quick ideas</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 10 }}>
                {QUICK_CHIPS.map((c) => (
                  <Chip
                    key={c.label}
                    label={c.label}
                    onPress={() => {
                      setCopilotPrompt(c.prompt);
                      void runCopilot(c.prompt);
                    }}
                  />
                ))}
              </View>
              <Button title="Generate proposal" variant="accent" loading={busy === "copilot"} onPress={() => runCopilot()} />

              {copilotProposal && (
                <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line }}>
                  <View style={[s.row, { justifyContent: "space-between", marginBottom: 6 }]}>
                    <Badge label={copilotProposal.intent_source === "llm" ? "AI Intent" : "Studio AI · Instant"} tone={copilotProposal.intent_source === "llm" ? "info" : "bronze"} />
                    {comparingBefore && <Badge label="Showing Before" tone="warning" />}
                  </View>
                  {(editedIntent ?? copilotProposal.understood_intent) && (() => {
                    const ui = editedIntent ?? copilotProposal.understood_intent!;
                    return (
                      <View style={{ backgroundColor: colors.warm, borderRadius: 10, padding: 10, marginBottom: 8, borderWidth: 1, borderColor: colors.line }}>
                        <Text style={{ fontSize: 12, fontWeight: "700", color: colors.charcoal, marginBottom: 6 }}>I understood:</Text>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                          {ui.style ? <Chip label={`Style: ${ui.style} ×`} selected onPress={() => setEditedIntent({ ...ui, style: null })} /> : null}
                          {ui.colour_mood ? <Chip label={`Mood: ${ui.colour_mood} ×`} selected onPress={() => setEditedIntent({ ...ui, colour_mood: null })} /> : null}
                          {ui.balcony_style ? <Chip label={`Balcony: ${ui.balcony_style} ×`} selected onPress={() => setEditedIntent({ ...ui, balcony_style: null })} /> : null}
                          {ui.budget_tier ? <Chip label={`Budget: ${ui.budget_tier} ×`} selected onPress={() => setEditedIntent({ ...ui, budget_tier: null })} /> : null}
                          {(ui.add_elements ?? []).map((el, i) => (
                            <Chip key={`${el.symbol_id}-${i}`} label={`+ ${el.symbol_id.replace(/_/g, " ")} ×`} onPress={() => setEditedIntent({ ...ui, add_elements: ui.add_elements.filter((_, j) => j !== i) })} />
                          ))}
                        </View>
                        {ui.clarifying_question ? (
                          <View style={{ marginTop: 8 }}>
                            <Muted style={{ fontSize: 12, marginBottom: 4 }}>{ui.clarifying_question}</Muted>
                            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                              <Chip label="White minimalist" onPress={() => { const pr = "Modern minimalist white plaster facade"; setCopilotPrompt(pr); void runCopilot(pr); }} />
                              <Chip label="Kerala teak" onPress={() => { const pr = "Kerala tropical with teak louvers"; setCopilotPrompt(pr); void runCopilot(pr); }} />
                            </View>
                          </View>
                        ) : null}
                        {editedIntent ? (
                          <View style={{ marginTop: 8 }}>
                            <Button small variant="accent" title="Re-apply edited chips" loading={busy === "copilot"} onPress={() => void runCopilot(undefined, editedIntent)} />
                          </View>
                        ) : null}
                      </View>
                    );
                  })()}
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.charcoal, marginBottom: 6 }}>{copilotProposal.summary}</Text>
                  {copilotProposal.changes.map((ch, idx) => (
                    <Muted key={`${ch.category}-${idx}`} style={{ fontSize: 12 }}>• {ch.description}</Muted>
                  ))}
                  {copilotProposal.warnings.length > 0 && (
                    <Notice tone="warning">{copilotProposal.warnings.join(" · ")}</Notice>
                  )}
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                    <Button
                      small
                      variant="secondary"
                      title={comparingBefore ? "Show Proposed" : "Compare Before"}
                      onPress={() => setComparingBefore((b) => !b)}
                    />
                    <Button small variant="ghost" title="Discard" onPress={() => { setCopilotProposal(null); setComparingBefore(false); }} />
                    <Button small variant="accent" title="Keep Changes" loading={busy === "keep"} onPress={keepCopilotProposal} />
                  </View>
                </View>
              )}
            </Card>

            <Card>
              <H>Indian Climate Advisor</H>
              <Muted style={{ marginTop: 4, marginBottom: 10 }}>Audit sun-shading, orientation, and visual balance for this design.</Muted>
              <Text style={s.label}>Facing direction</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 6 }}>
                {FACING_OPTIONS.map((opt) => (
                  <Chip key={opt.value} label={opt.short} selected={facing === opt.value} onPress={() => setFacing(opt.value)} />
                ))}
              </View>
              <Text style={s.label}>Climate zone</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 10 }}>
                {CLIMATE_OPTIONS.map((opt) => (
                  <Chip key={opt.value} label={opt.label} selected={climate === opt.value} onPress={() => setClimate(opt.value)} />
                ))}
              </View>
              <Button title="Run climate audit" variant="secondary" loading={busy === "advisor"} onPress={runAdvisor} />

              {advisorReport && (
                <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
                    <Badge label={`Sun shading: ${advisorReport.sun_shading_score}/100`} tone={advisorScoreTone(advisorReport.sun_shading_score)} />
                    <Badge label={`Balance: ${advisorReport.visual_balance_score}/100`} tone={advisorScoreTone(advisorReport.visual_balance_score)} />
                    <Badge label={advisorReport.finish_tier} tone="bronze" />
                  </View>
                  <Muted style={{ marginBottom: 10 }}>{advisorReport.summary}</Muted>
                  {sortedRecs.map((rec) => (
                    <View key={rec.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line }}>
                      <View style={[s.row, { justifyContent: "space-between", marginBottom: 4 }]}>
                        <Text style={{ fontWeight: "600", color: colors.charcoal, flex: 1 }}>{rec.title}</Text>
                        <Badge label={rec.severity} tone={rec.severity === "warning" ? "warning" : rec.severity === "tip" ? "bronze" : "info"} />
                      </View>
                      <Muted style={{ marginBottom: rec.quick_fix_prompt ? 8 : 0 }}>{rec.reason}</Muted>
                      {rec.quick_fix_prompt && (
                        <Button
                          small
                          variant="secondary"
                          title="Apply fix with Copilot"
                          loading={busy === "copilot"}
                          onPress={() => {
                            setCopilotPrompt(rec.quick_fix_prompt!);
                            void runCopilot(rec.quick_fix_prompt!);
                          }}
                        />
                      )}
                    </View>
                  ))}
                </View>
              )}
            </Card>

            <Card>
              <H>Photoreal Render Studio</H>
              <Muted style={{ marginTop: 4, marginBottom: 10 }}>Generate a structure-locked photorealistic render from your current 3D angle.</Muted>
              <Text style={s.label}>Lighting mood</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 6 }}>
                {MOOD_OPTIONS.map((m) => (
                  <Chip key={m.value} label={m.label} selected={renderMood === m.value} onPress={() => setRenderMood(m.value)} />
                ))}
              </View>
              <Text style={s.label}>Environment backdrop</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 6 }}>
                {ENV_OPTIONS.map((env) => (
                  <Chip key={env.value} label={env.label} selected={renderEnv === env.value} onPress={() => setRenderEnv(env.value)} />
                ))}
              </View>
              <Text style={s.label}>Structure lock strength</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: 6 }}>
                {[0.72, 0.82, 0.92].map((val) => (
                  <Chip key={val} label={`${Math.round(val * 100)}%`} selected={Math.abs(controlStrength - val) < 0.01} onPress={() => setControlStrength(val)} />
                ))}
              </View>
              <Field
                label="Optional styling notes"
                value={renderNotes}
                onChangeText={setRenderNotes}
                placeholder="e.g. soft morning shadows, tropical palms"
              />
              <Button title="Render Photoreal View" variant="accent" loading={busy === "photoreal"} onPress={runPhotoreal} />

              {activeRender && headers && (
                <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line }}>
                  <Muted style={{ marginBottom: 6 }}>
                    {slugStyle(activeRender.lighting_mood)} · {slugStyle(activeRender.environment_preset)} · {Math.round(activeRender.control_strength * 100)}% lock
                  </Muted>
                  <Image
                    source={{ uri: activeRender.photoreal_url, headers }}
                    style={{ width: "100%", aspectRatio: 16 / 10, borderRadius: 12, backgroundColor: colors.mist }}
                    resizeMode="contain"
                    accessibilityLabel="Photorealistic elevation render"
                  />
                  <Muted style={{ fontSize: 11, marginTop: 4 }}>{activeRender.structure_lock_note}</Muted>
                </View>
              )}

              {renders.length > 1 && (
                <View style={{ marginTop: 10 }}>
                  <Text style={s.label}>Render history ({renders.length})</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                    {renders.map((r, idx) => (
                      <Chip
                        key={r.id}
                        label={`#${renders.length - idx} ${slugStyle(r.lighting_mood)}`}
                        selected={activeRender?.id === r.id}
                        onPress={() => setActiveRender(r)}
                      />
                    ))}
                  </View>
                </View>
              )}
            </Card>
          </>
        )}

        {tab === "versions" && detail.versions.map((ver) => (
          <Card key={ver.id}>
            <View style={[s.row, { justifyContent: "space-between" }]}><Text style={{ fontWeight: "600", color: colors.charcoal }}>Version {ver.version_number}</Text>{ver.id === v.id && <Badge label="Current" tone="bronze" />}</View>
            <Muted>{ver.change_summary ?? "—"} · {formatDateTime(ver.created_at)}</Muted>
            {ver.has_concept && headers && (
              <View style={{ marginTop: 8 }}>
                <Image source={{ uri: api.elevations.conceptUrl(ver.id), headers }} style={{ width: "100%", aspectRatio: 4 / 3, borderRadius: 10 }} accessibilityLabel="AI concept preview" />
                <Muted style={{ fontSize: 11 }}>AI concept preview — illustrative only</Muted>
              </View>
            )}
          </Card>
        ))}

        {tab === "feedback" && (
          <View>
            {comments.length === 0 && <Muted style={{ marginVertical: 8 }}>No comments yet.</Muted>}
            {comments.map((c) => (
              <Card key={c.id} style={c.kind === "modification_request" ? { borderColor: colors.warning } : undefined}>
                <View style={[s.row, { justifyContent: "space-between" }]}><Text style={{ fontWeight: "600", color: colors.charcoal }}>{c.author_name}</Text>{c.kind === "modification_request" && <Badge label={c.status === "open" ? "Change requested" : "Addressed"} tone={c.status === "open" ? "warning" : "success"} />}</View>
                <Text style={{ color: colors.charcoal700, marginTop: 4, fontSize: 14 }}>{c.body}</Text>
                <Muted style={{ fontSize: 12, marginTop: 4 }}>{timeAgo(c.created_at)}</Muted>
              </Card>
            ))}
            <TextInput accessibilityLabel="Write a comment" placeholder={isCustomer ? "Comment, or describe the changes you'd like" : "Write a comment"} placeholderTextColor={colors.charcoal300} value={comment} onChangeText={setComment} multiline style={[s.input, { minHeight: 80, paddingTop: 10, textAlignVertical: "top" }]} />
            <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
              <Button small title="Post comment" style={{ flex: 1 }} disabled={!comment.trim()} loading={busy === "comment"} onPress={() => post("comment")} />
              {isCustomer && <Button small variant="accent" title="Request changes" style={{ flex: 1 }} disabled={comment.trim().length < 3} loading={busy === "modification_request"} onPress={() => post("modification_request")} />}
            </View>
          </View>
        )}
        <Muted style={{ textAlign: "center", marginTop: 16 }}>Built on confirmed structure v{detail.structure.version_number}. Concept design — not a construction document.</Muted>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
