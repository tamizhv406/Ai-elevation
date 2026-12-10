import { Redirect, Tabs } from "expo-router";
import { useEffect, useState } from "react";
import { Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function TabLayout() {
  const { user, loading } = useAuth();
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!user) return;
    const poll = () => api.notifications.unreadCount().then((r) => setUnread(r.count)).catch(() => {});
    void poll();
    const id = setInterval(poll, 30_000);
    return () => clearInterval(id);
  }, [user]);
  if (loading) return <Loading />;
  if (!user) return <Redirect href="/login" />;
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.bronze, tabBarInactiveTintColor: colors.charcoal500, headerStyle: { backgroundColor: colors.warm }, headerShadowVisible: false, headerTintColor: colors.charcoal, sceneStyle: { backgroundColor: colors.warm } }}>
      <Tabs.Screen name="index" options={{ title: "Home" }} />
      <Tabs.Screen name="projects" options={{ title: user.role === "customer" ? "My projects" : "Projects" }} />
      <Tabs.Screen name="notifications" options={{ title: "Notifications", tabBarBadge: unread || undefined }} />
      <Tabs.Screen name="profile" options={{ title: "Profile" }} />
    </Tabs>
  );
}
