import { formatDate, type Project } from "@aes/shared";
import { Link } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, TextInput, View } from "react-native";
import { Card, Empty, ErrorView, Loading, Muted, ProjectStatusBadge, s } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useFocusData } from "@/lib/hooks";
import { colors } from "@/lib/theme";

export default function Projects() {
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const list = useFocusData(() => api.projects.list({ q: dq || undefined, page_size: 50, sort: "-updated_at" }), [dq]);

  return (
    <View style={s.screen}>
      <View style={{ padding: 16, paddingBottom: 0 }}>
        <TextInput accessibilityLabel="Search projects" placeholder="Search projects" placeholderTextColor={colors.charcoal300} value={q} onChangeText={setQ} style={s.input} />
      </View>
      {list.loading && !list.data ? <Loading /> : list.error ? <ErrorView error={list.error} onRetry={list.reload} /> : (
        <FlatList<Project>
          data={list.data?.items ?? []}
          keyExtractor={(p) => p.id}
          contentContainerStyle={s.content}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.pullToRefresh} />}
          ListEmptyComponent={<Empty title={dq ? "No matching projects" : "No projects yet"} description={user?.role === "customer" ? "Projects appear here once your designer shares them." : "Create projects on the web app; they appear here instantly."} />}
          renderItem={({ item: p }) => (
            <Link href={{ pathname: "/project/[id]", params: { id: p.id } }} asChild>
              <Pressable><Card>
                <View style={[s.row, { justifyContent: "space-between", marginBottom: 4 }]}><Text style={{ fontWeight: "600", fontSize: 15, flex: 1, color: colors.charcoal }} numberOfLines={1}>{p.name}</Text><ProjectStatusBadge status={p.status} /></View>
                <Muted>{p.location ?? "No location"} · {p.floors} floor{p.floors === 1 ? "" : "s"}{p.customer_name && user?.role !== "customer" ? ` · ${p.customer_name}` : ""}</Muted>
                <Muted>{p.elevation_count} design{p.elevation_count === 1 ? "" : "s"} · updated {formatDate(p.updated_at)}</Muted>
              </Card></Pressable>
            </Link>
          )}
        />
      )}
    </View>
  );
}
