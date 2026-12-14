import { Redirect, Tabs } from "expo-router";
import { Loading } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { useRealtimeNotifications } from "@/lib/hooks";
import { colors } from "@/lib/theme";

export default function TabLayout() {
  const { user, loading } = useAuth();
  const { unreadCount } = useRealtimeNotifications({ enabled: !!user });
  if (loading) return <Loading />;
  if (!user) return <Redirect href="/login" />;
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.bronze, tabBarInactiveTintColor: colors.charcoal500, headerStyle: { backgroundColor: colors.warm }, headerShadowVisible: false, headerTintColor: colors.charcoal, sceneStyle: { backgroundColor: colors.warm } }}>
      <Tabs.Screen name="index" options={{ title: "Home" }} />
      <Tabs.Screen name="projects" options={{ title: user.role === "customer" ? "My projects" : "Projects" }} />
      <Tabs.Screen name="notifications" options={{ title: "Notifications", tabBarBadge: unreadCount || undefined }} />
      <Tabs.Screen name="profile" options={{ title: "Profile" }} />
    </Tabs>
  );
}
