import { ZONE_LABEL, ZONES, formatDateTime, slugStyle, timeAgo, type Comment, type Material } from "@aes/shared";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Image, KeyboardAvoidingView, Platform, ScrollView, Switch, Text, TextInput, View } from "react-native";
import { ModelViewer } from "@/components/model-viewer";
import { Badge, Button, Card, Chip, ElevationStatusBadge, ErrorView, H, Loading, Muted, Notice, s } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useFocusData } from "@/lib/hooks";
import { useAuthHeaders } from "@/lib/media";
import { colors } from "@/lib/theme";

let materialCache: Material[] | null = null;

export default function ElevationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const isCustomer = user?.role === "customer";
  const headers = useAuthHeaders();
  const [tab, setTab] = useState<"materials" | "versions" | "feedback">("materials");
  const [night, setNight] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [comments, setComments] = useState<Comment[]>([]);
  const data = useFocusData(async () => {
    const [detail, materials, homeScene] = await Promise.all([
      api.elevations.get(id),
      materialCache ? Promise.resolve(materialCache) : api.materials.list(),
      api.elevations.homeScene(id).catch(() => null),
    ]);
    materialCache = materials;
    return { detail, materials, homeScene };
  }, [id]);
  const projectId = data.data?.detail.project.id;
  const loadComments = () => projectId ? api.comments.list(projectId, id).then(setComments).catch(() => {}) : Promise.resolve();
  useEffect(() => { void loadComments(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (data.loading && !data.data) return <Loading />;
  if (data.error || !data.data) return <ErrorView error={data.error} onRetry={data.reload} />;
  const { detail, materials, homeScene } = data.data;
  const e = detail.elevation;
  const v = e.current_version!;
  const design = homeScene?.elevation_design ?? v.design;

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

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Stack.Screen options={{ title: e.name }} />
        <ModelViewer geometry={detail.structure.geometry} design={design} materials={materials} homeScene={homeScene} night={night} />
        <View style={[s.row, { justifyContent: "space-between", marginVertical: 12 }]}>
          <View style={{ flex: 1 }}>
            <View style={[s.row, { gap: 8 }]}><Text style={{ fontSize: 19, fontWeight: "600", color: colors.charcoal, flexShrink: 1 }}>{e.name}</Text><ElevationStatusBadge status={e.status} /></View>
            <Muted>{slugStyle(e.style)} · version {v.version_number} · {design.budget}</Muted>
          </View>
          <View style={{ alignItems: "center" }}><Switch value={night} onValueChange={setNight} accessibilityLabel="Night view" trackColor={{ true: colors.bronze }} /><Muted style={{ fontSize: 11 }}>Night</Muted></View>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          <Button small variant="secondary" title={e.is_favorite ? "♥ Favourite" : "♡ Favourite"} loading={busy === "fav"} onPress={() => act("fav", () => api.elevations.favorite(e.id))} />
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

        <View style={{ flexDirection: "row", marginBottom: 4 }}>
          <Chip label="Materials" selected={tab === "materials"} onPress={() => setTab("materials")} />
          <Chip label={`Versions (${detail.versions.length})`} selected={tab === "versions"} onPress={() => setTab("versions")} />
          <Chip label={`Feedback${comments.length ? ` (${comments.length})` : ""}`} selected={tab === "feedback"} onPress={() => setTab("feedback")} />
        </View>

        {tab === "materials" && (
          <Card>
            {design.rationale ? <Muted style={{ marginBottom: 10 }}>{design.rationale}</Muted> : null}
            {ZONES.map((z) => {
              const m = materials.find((x) => x.code === design.zones[z]);
              return (
                <View key={z} style={[s.row, { justifyContent: "space-between", paddingVertical: 7, borderTopWidth: 1, borderTopColor: colors.line }]}>
                  <Muted>{ZONE_LABEL[z]}</Muted>
                  <View style={[s.row, { gap: 8, flexShrink: 1 }]}><Text style={{ color: colors.charcoal, fontSize: 13, flexShrink: 1 }} numberOfLines={1}>{m?.name ?? design.zones[z]}</Text><View style={{ width: 16, height: 16, borderRadius: 4, backgroundColor: design.palette?.[z] ?? m?.color_hex ?? "#ccc", borderWidth: 1, borderColor: colors.line }} /></View>
                </View>
              );
            })}
          </Card>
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
