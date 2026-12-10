import { formatDate } from "@aes/shared";
import { useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { Badge, Button, Card, H, Muted, ProgressBar, s } from "@/components/ui";
import { API_URL, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useFocusData } from "@/lib/hooks";
import { colors } from "@/lib/theme";

export default function Profile() {
  const { user, logout } = useAuth();
  const me = useFocusData(() => api.auth.me());
  const [busy, setBusy] = useState(false);
  const u = me.data ?? user;
  if (!u) return null;
  const usage = u.usage;
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content}>
      <Card>
        <Text style={{ fontSize: 20, fontWeight: "600", color: colors.charcoal }}>{u.full_name}</Text>
        <Muted>{u.email}</Muted>
        <View style={[s.row, { gap: 6, marginTop: 8 }]}><Badge label={u.role} tone="bronze" />{!u.email_verified && <Badge label="Email not verified" tone="warning" />}</View>
        <Muted style={{ marginTop: 8 }}>Member since {formatDate(u.created_at)}</Muted>
      </Card>
      {usage && (
        <Card>
          <H>{usage.plan_name} plan</H>
          <Muted style={{ marginTop: 8 }}>Designs generated this month: {usage.generations_used} / {usage.generation_limit}</Muted>
          <View style={{ marginVertical: 6 }}><ProgressBar value={usage.generation_limit ? usage.generations_used / usage.generation_limit : 0} /></View>
          <Muted>Active projects: {usage.projects_used} / {usage.max_projects}</Muted>
        </Card>
      )}
      <Card>
        <H>Account</H>
        <Muted style={{ marginVertical: 8 }}>Edit your profile and password on the web app. Server: {API_URL || "not configured"}</Muted>
        <Button title="Sign out" variant="secondary" onPress={logout} style={{ marginBottom: 8 }} />
        <Button title="Sign out of all devices" variant="danger" loading={busy} onPress={() => Alert.alert("Sign out everywhere?", "All your sessions, including the web app, will end.", [
          { text: "Cancel", style: "cancel" },
          { text: "Sign out everywhere", style: "destructive", onPress: async () => {
            setBusy(true);
            try { await api.auth.logoutAll(); await logout(); } catch (e) { Alert.alert("Could not sign out", errorMessage(e)); } finally { setBusy(false); }
          } },
        ])} />
      </Card>
    </ScrollView>
  );
}
