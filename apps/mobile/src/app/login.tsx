import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Field, Muted, Notice, s } from "@/components/ui";
import { API_URL, api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function Login() {
  const { user, login } = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user) return <Redirect href="/(tabs)" />;

  async function submit() {
    setError(null);
    setInfo(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter a valid email address");
    setBusy(true);
    try {
      if (mode === "login") {
        if (!password) { setError("Enter your password"); return; }
        await login(email.trim(), password);
      } else {
        const r = await api.auth.forgotPassword(email.trim());
        setInfo(r.message);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 24, flexGrow: 1, justifyContent: "center" }} keyboardShouldPersistTaps="handled">
          <View style={{ marginBottom: 32 }}>
            <Text style={{ fontSize: 13, letterSpacing: 2, color: colors.bronze, fontWeight: "700" }}>AI ELEVATION STUDIO</Text>
            <Text style={{ fontSize: 28, fontWeight: "600", color: colors.charcoal, marginTop: 8 }}>Your house. Your structure.{"\n"}Unlimited designs.</Text>
          </View>
          {!API_URL && <Notice tone="danger">The server address is not configured. Set EXPO_PUBLIC_API_URL in apps/mobile/.env and restart Expo.</Notice>}
          {error && <Notice tone="danger">{error}</Notice>}
          {info && <Notice>{info}</Notice>}
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
          {mode === "login" && <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={submit} />}
          <Button title={mode === "login" ? "Sign in" : "Send reset link"} onPress={submit} loading={busy} />
          <Button variant="ghost" title={mode === "login" ? "Forgot password?" : "Back to sign in"} onPress={() => { setMode(mode === "login" ? "forgot" : "login"); setError(null); setInfo(null); }} style={{ marginTop: 8 }} />
          <Button variant="secondary" title="New designer? Create an account" onPress={() => router.push("/register")} style={{ marginTop: 8 }} />
          <Muted style={{ textAlign: "center", marginTop: 20 }}>House owners join through their designer&apos;s invitation email.</Muted>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
