import { timeAgo, type Notification } from "@aes/shared";
import { useRouter } from "expo-router";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { Button, Empty, ErrorView, Loading, Muted, s } from "@/components/ui";
import { api } from "@/lib/api";
import { useFocusData, useRealtimeNotifications } from "@/lib/hooks";
import { colors } from "@/lib/theme";

/** Map web links (/projects/:id[/elevations/:eid]) to app screens. */
function target(link: string | null): string | null {
  if (!link) return null;
  const el = link.match(/\/projects\/[^/]+\/elevations\/([^/?#]+)/);
  if (el) return `/elevation/${el[1]}`;
  const p = link.match(/\/projects\/([^/?#]+)/);
  return p ? `/project/${p[1]}` : null;
}

export default function Notifications() {
  const router = useRouter();
  const list = useFocusData(() => api.notifications.list({ page_size: 50 }));
  useRealtimeNotifications({
    enabled: true,
    onEvent: () => {
      void list.reload();
    },
  });
  if (list.loading && !list.data) return <Loading />;
  if (list.error) return <ErrorView error={list.error} onRetry={list.reload} />;
  return (
    <FlatList<Notification>
      style={s.screen}
      contentContainerStyle={s.content}
      data={list.data?.items ?? []}
      keyExtractor={(n) => n.id}
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.pullToRefresh} />}
      ListHeaderComponent={(list.data?.items.some((n) => !n.read_at) ?? false) ? <Button small variant="secondary" title="Mark all as read" onPress={() => api.notifications.readAll().then(list.reload)} style={{ marginBottom: 12, alignSelf: "flex-end" }} /> : undefined}
      ListEmptyComponent={<Empty title="No notifications yet" description="You'll be notified about shared designs, comments and approvals." />}
      renderItem={({ item: n }) => (
        <Pressable accessibilityRole="button" onPress={async () => {
          if (!n.read_at) await api.notifications.read(n.id).catch(() => {});
          const t = target(n.link);
          if (t) router.push(t as never); else void list.reload();
        }} style={[s.card, { flexDirection: "row", gap: 10 }]}>
          <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: n.read_at ? "transparent" : colors.bronze }} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, fontWeight: n.read_at ? "400" : "600", color: colors.charcoal }}>{n.title}</Text>
            {!!n.body && <Muted>{n.body}</Muted>}
            <Muted style={{ fontSize: 12, marginTop: 2 }}>{timeAgo(n.created_at)}</Muted>
          </View>
        </Pressable>
      )}
    />
  );
}
