import { ApiError } from "@aes/shared";
import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Card, Field, Muted, Notice, s } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function Register() {
  const { user } = useAuth();
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [password, setPassword] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ message: string; devToken?: string | null } | null>(null);

  if (user) return <Redirect href="/(tabs)" />;

  async function submit() {
    const fe: Record<string, string> = {};
    if (fullName.trim().length < 2) fe.full_name = "Enter your full name (at least 2 characters)";
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) fe.email = "Enter a valid email address";
    if (password.length < 8 || !/\d/.test(password) || !/[a-z]/i.test(password)) {
      fe.password = "At least 8 characters with a letter and a number";
    }
    setFields(fe);
    setError(null);
    if (Object.keys(fe).length > 0) return;

    setBusy(true);
    try {
      const r = await api.auth.register({
        full_name: fullName.trim(),
        email: email.trim(),
        company: company.trim() || undefined,
        password,
      });
      setDone({ message: r.message, devToken: r.dev_token });
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length > 0) setFields(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 24, flexGrow: 1, justifyContent: "center" }} keyboardShouldPersistTaps="handled">
          <View style={{ marginBottom: 24 }}>
            <Text style={{ fontSize: 13, letterSpacing: 2, color: colors.bronze, fontWeight: "700" }}>AI ELEVATION STUDIO</Text>
            <Text style={{ fontSize: 26, fontWeight: "600", color: colors.charcoal, marginTop: 8 }}>
              {done ? "Check your inbox" : "Create your studio"}
            </Text>
            <Muted style={{ marginTop: 6 }}>
              {done
                ? `We sent a verification link to ${email.trim()}. You can sign in now and verify later.`
                : "Designer and architect accounts. Start with the free plan."}
            </Muted>
          </View>

          {done ? (
            <Card>
              <Notice>{done.message}</Notice>
              {done.devToken ? (
                <Notice tone="info">Development verification token: {done.devToken}</Notice>
              ) : null}
              <Button title="Continue to sign in" onPress={() => router.replace("/login")} />
            </Card>
          ) : (
            <>
              {error && Object.keys(fields).length === 0 && <Notice tone="danger">{error}</Notice>}
              <Field label="Full name" value={fullName} onChangeText={setFullName} error={fields.full_name} autoComplete="name" textContentType="name" />
              <Field label="Work email" value={email} onChangeText={setEmail} error={fields.email} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
              <Field label="Company / studio" value={company} onChangeText={setCompany} hint="Optional" autoComplete="organization" textContentType="organizationName" />
              <Field label="Password" value={password} onChangeText={setPassword} error={fields.password} hint="At least 8 characters with a letter and a number" secureTextEntry autoComplete="new-password" textContentType="newPassword" onSubmitEditing={submit} />
              <Button title="Create account" onPress={submit} loading={busy} />
              <Button variant="ghost" title="Already registered? Sign in" onPress={() => router.replace("/login")} style={{ marginTop: 8 }} />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
