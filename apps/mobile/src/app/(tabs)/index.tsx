import { describeAction, timeAgo } from "@aes/shared";
import { Link } from "expo-router";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { Card, ErrorView, H, Loading, Muted, ProjectStatusBadge, s } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useFocusData } from "@/lib/hooks";
import { colors } from "@/lib/theme";

export default function Home() {
  const { user } = useAuth();
  const d = useFocusData(() => api.dashboard());
  if (d.loading && !d.data) return <Loading />;
  if (d.error || !d.data) return <ErrorView error={d.error} onRetry={d.reload} />;
  const st = d.data.stats;
  const stats = user?.role === "customer"
    ? [["Projects", st.total_projects], ["Awaiting your decision", st.awaiting_decision]]
    : [["Active projects", st.active_projects], ["Customers", st.total_customers], ["Designs generated", st.generated_elevations], ["Awaiting decision", st.awaiting_decision]];
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.pullToRefresh} />}>
      <Text style={{ fontSize: 22, fontWeight: "600", color: colors.charcoal, marginBottom: 12 }}>Hello, {user?.full_name.split(" ")[0]}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 }}>
        {stats.map(([label, value]) => (
          <View key={label} style={[s.card, { flexBasis: "47%", flexGrow: 1, marginBottom: 0 }]}>
            <Text style={{ fontSize: 24, fontWeight: "700", color: colors.charcoal }}>{value}</Text>
            <Muted>{label}</Muted>
          </View>
        ))}
      </View>
      <H style={{ marginBottom: 8 }}>Recent projects</H>
      {d.data.recent_projects.length === 0 ? <Muted>No projects yet.</Muted> : d.data.recent_projects.map((p) => (
        <Link key={p.id} href={{ pathname: "/project/[id]", params: { id: p.id } }} asChild>
          <Pressable><Card>
            <View style={[s.row, { justifyContent: "space-between" }]}><Text style={{ fontWeight: "600", fontSize: 15, flex: 1, color: colors.charcoal }} numberOfLines={1}>{p.name}</Text><ProjectStatusBadge status={p.status} /></View>
            <Muted>{[p.location, p.customer_name].filter(Boolean).join(" · ") || "—"}</Muted>
          </Card></Pressable>
        </Link>
      ))}
      <H style={{ marginTop: 12, marginBottom: 8 }}>Recent activity</H>
      {d.data.recent_activity.length === 0 ? <Muted>No activity yet.</Muted> : (
        <Card>{d.data.recent_activity.slice(0, 8).map((a) => (
          <View key={a.id} style={{ paddingVertical: 6 }}><Text style={{ fontSize: 13, color: colors.charcoal }}><Text style={{ fontWeight: "600" }}>{a.actor_name}</Text> {describeAction(a.action)}</Text><Muted>{timeAgo(a.created_at)}</Muted></View>
        ))}</Card>
      )}
    </ScrollView>
  );
}
