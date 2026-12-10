import { BUILDING_TYPE_LABEL, formatMetres, neutralDesign, slugStyle, type Elevation, type Material } from "@aes/shared";
import { Link, Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Image, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { ModelViewer } from "@/components/model-viewer";
import { Badge, Button, Card, ElevationStatusBadge, ErrorView, H, Loading, Muted, Notice, ProjectStatusBadge, s } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useFocusData } from "@/lib/hooks";
import { downloadAndShare, useAuthHeaders } from "@/lib/media";
import { colors } from "@/lib/theme";

let materialCache: Material[] | null = null;

function DesignCard({ e, headers }: { e: Elevation; headers: Record<string, string> | null }) {
  const v = e.current_version;
  return (
    <Link href={{ pathname: "/elevation/[id]", params: { id: e.id } }} asChild>
      <Pressable style={[s.card, { padding: 0, overflow: "hidden" }]}>
        {v?.has_snapshot && headers ? (
          <Image source={{ uri: api.elevations.snapshotUrl(v.id), headers }} style={{ width: "100%", aspectRatio: 4 / 3, backgroundColor: colors.mist }} resizeMode="cover" accessibilityLabel={`Preview of ${e.name}`} />
        ) : (
          <View style={{ aspectRatio: 4 / 3, backgroundColor: colors.beige100, alignItems: "center", justifyContent: "center" }}><Muted>Open to view in 3D</Muted></View>
        )}
        <View style={{ padding: 14 }}>
          <View style={[s.row, { justifyContent: "space-between" }]}><Text style={{ fontWeight: "600", fontSize: 15, color: colors.charcoal, flex: 1 }} numberOfLines={1}>{e.name}</Text><ElevationStatusBadge status={e.status} /></View>
          <Muted>{slugStyle(e.style)} · version {v?.version_number ?? 1}{e.is_favorite ? " · ♥ favourite" : ""}</Muted>
        </View>
      </Pressable>
    </Link>
  );
}

export default function ProjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isDesigner = user?.role !== "customer";
  const headers = useAuthHeaders();
  const [busy, setBusy] = useState<string | null>(null);
  const data = useFocusData(async () => {
    const [project, elevations, structure, inputs, materials] = await Promise.all([
      api.projects.get(id),
      api.elevations.list(id),
      api.structures.get(id).catch(() => null),
      isDesigner ? api.uploads.list(id) : Promise.resolve([]),
      materialCache ? Promise.resolve(materialCache) : api.materials.list().catch(() => []),
    ]);
    if (materials.length) materialCache = materials;
    const structureHomeScene = structure?.latest_confirmed_id
      ? await api.structures.homeScene(structure.latest_confirmed_id).catch(() => null)
      : null;
    return { project, elevations, structure, inputs, materials, structureHomeScene };
  }, [id]);

  if (data.loading && !data.data) return <Loading />;
  if (data.error || !data.data) return <ErrorView error={data.error} onRetry={data.reload} />;
  const { project: p, elevations, structure, inputs, materials, structureHomeScene } = data.data;
  const confirmed = structure?.current?.status === "confirmed" ? structure.current.geometry : null;

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try { await fn(); await data.reload(); } catch (e) { Alert.alert("Something went wrong", errorMessage(e)); } finally { setBusy(null); }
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
        <H>Building structure</H>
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
        ) : (
          <Muted style={{ marginTop: 6 }}>{isDesigner ? "Not confirmed yet. Review and confirm the extracted structure on the web app before generating designs." : "Your designer is still preparing the building model."}</Muted>
        )}
      </Card>

      {isDesigner && (
        <Card>
          <View style={[s.row, { justifyContent: "space-between" }]}><H>Building inputs ({inputs.length})</H><Button small title="Upload" onPress={() => router.push({ pathname: "/project/upload", params: { id: p.id } })} /></View>
          {inputs.length === 0 ? <Muted style={{ marginTop: 6 }}>Upload floor plans, photos of each side, or a 3D model.</Muted> : inputs.slice(0, 6).map((i) => (
            <View key={i.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, marginTop: 8 }}>
              <View style={[s.row, { justifyContent: "space-between" }]}><Text style={{ flex: 1, color: colors.charcoal }} numberOfLines={1}>{i.original_filename}</Text><Badge label={i.status === "analyzed" ? "Analysed" : i.status === "failed" ? "Failed" : "Analysing"} tone={i.status === "analyzed" ? "success" : i.status === "failed" ? "danger" : "info"} /></View>
              {i.analysis?.summary ? <Muted>{i.analysis.summary}</Muted> : i.error ? <Muted style={{ color: colors.danger }}>{i.error}</Muted> : null}
            </View>
          ))}
        </Card>
      )}

      <H style={{ marginTop: 4, marginBottom: 8 }}>{isDesigner ? "Elevation designs" : "Design options"}</H>
      {elevations.length === 0 ? (
        <Notice>{isDesigner ? "No designs yet. Generate concepts on the web app after confirming the structure." : "Your designer hasn't shared any design options yet."}</Notice>
      ) : elevations.map((e) => <DesignCard key={e.id} e={e} headers={headers} />)}
      <Muted style={{ textAlign: "center", marginTop: 8 }}>Concept designs for visualisation — not construction documents.</Muted>
    </ScrollView>
  );
}
