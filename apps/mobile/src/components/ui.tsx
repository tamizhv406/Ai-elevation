import type { ElevationStatus, Provenance, ProjectStatus } from "@aes/shared";
import { ELEVATION_STATUS_LABEL, PROJECT_STATUS_LABEL, PROVENANCE_LABEL } from "@aes/shared";
import type { ReactNode } from "react";
import {
  ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type PressableProps, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from "react-native";
import { colors, radius } from "@/lib/theme";

type Variant = "primary" | "accent" | "secondary" | "ghost" | "danger";

export function Button({ title, onPress, variant = "primary", loading, disabled, style, small }: {
  title: string; onPress?: PressableProps["onPress"]; variant?: Variant; loading?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>; small?: boolean;
}) {
  const v = VARIANTS[variant];
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }} disabled={disabled || loading} onPress={onPress}
      style={({ pressed }) => [s.btn, small && s.btnSmall, { backgroundColor: v.bg, borderColor: v.border }, (disabled || loading) && { opacity: 0.5 }, pressed && { opacity: 0.8 }, style]}>
      {loading ? <ActivityIndicator color={v.fg} /> : <Text style={[s.btnText, small && { fontSize: 13 }, { color: v.fg }]}>{title}</Text>}
    </Pressable>
  );
}
const VARIANTS: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: colors.charcoal, fg: colors.white, border: colors.charcoal },
  accent: { bg: colors.bronze, fg: colors.white, border: colors.bronze },
  secondary: { bg: colors.white, fg: colors.charcoal, border: colors.line },
  ghost: { bg: "transparent", fg: colors.charcoal700, border: "transparent" },
  danger: { bg: colors.danger, fg: colors.white, border: colors.danger },
};

export function Field({ label, error, hint, ...rest }: TextInputProps & { label: string; error?: string; hint?: string }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput placeholderTextColor={colors.charcoal300} style={[s.input, error && { borderColor: colors.danger }, rest.multiline && { minHeight: 90, textAlignVertical: "top", paddingTop: 10 }]} accessibilityLabel={label} {...rest} />
      {error ? <Text style={s.error}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function H({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[s.h, style]}>{children}</Text>;
}
export function Muted({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[s.muted, style]}>{children}</Text>;
}

const TONES = {
  neutral: [colors.mist, colors.charcoal700], success: ["#E3F2EA", colors.success], warning: ["#FBF0DC", colors.warning],
  danger: ["#FBE6E4", colors.danger], info: ["#E3EDF8", colors.info], bronze: [colors.beige100, colors.bronze],
} as const;
export function Badge({ label, tone = "neutral" }: { label: string; tone?: keyof typeof TONES }) {
  const [bg, fg] = TONES[tone];
  return <View style={[s.badge, { backgroundColor: bg }]}><Text style={[s.badgeText, { color: fg }]}>{label}</Text></View>;
}
export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const tone = status === "approved" || status === "completed" ? "success" : status === "shared" ? "bronze" : status === "designing" ? "info" : "neutral";
  return <Badge label={PROJECT_STATUS_LABEL[status]} tone={tone} />;
}
export function ElevationStatusBadge({ status }: { status: ElevationStatus }) {
  const tone = status === "approved" ? "success" : status === "rejected" ? "danger" : status === "changes_requested" ? "warning" : status === "shared" ? "bronze" : "neutral";
  return <Badge label={ELEVATION_STATUS_LABEL[status]} tone={tone} />;
}
export function ProvenanceBadge({ value }: { value?: Provenance | null }) {
  if (!value) return null;
  return <Badge label={PROVENANCE_LABEL[value]} tone={value === "user_confirmed" ? "success" : value === "inferred" ? "warning" : "info"} />;
}

export function Loading() {
  return <View style={s.center}><ActivityIndicator color={colors.bronze} size="large" /></View>;
}
export function ErrorView({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <View style={s.center}>
      <Text style={[s.h, { textAlign: "center" }]}>Could not load</Text>
      <Muted style={{ textAlign: "center", marginVertical: 8 }}>{(error as Error)?.message ?? "Unknown error"}</Muted>
      {onRetry && <Button title="Try again" variant="secondary" onPress={onRetry} />}
    </View>
  );
}
export function Empty({ title, description }: { title: string; description?: string }) {
  return <View style={[s.center, { paddingVertical: 48 }]}><Text style={s.h}>{title}</Text>{description && <Muted style={{ textAlign: "center", marginTop: 6 }}>{description}</Muted>}</View>;
}
export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warning" | "danger" }) {
  const [bg, fg] = TONES[tone];
  return <View style={{ backgroundColor: bg, borderRadius: radius.md, padding: 12, marginBottom: 12 }}><Text style={{ color: fg, fontSize: 13, lineHeight: 19 }}>{children}</Text></View>;
}
export function ProgressBar({ value }: { value: number }) {
  return <View style={s.track}><View style={[s.fill, { width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }]} /></View>;
}
export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress} style={[s.chip, selected && { backgroundColor: colors.charcoal, borderColor: colors.charcoal }]}>
      <Text style={{ fontSize: 13, color: selected ? colors.white : colors.charcoal700, fontWeight: "500" }}>{label}</Text>
    </Pressable>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.warm },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  btn: { minHeight: 46, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  btnSmall: { minHeight: 36, paddingHorizontal: 12 },
  btnText: { fontSize: 15, fontWeight: "600" },
  label: { fontSize: 13, fontWeight: "600", color: colors.charcoal, marginBottom: 6 },
  input: { minHeight: 46, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12, backgroundColor: colors.white, fontSize: 15, color: colors.charcoal },
  error: { color: colors.danger, fontSize: 12, marginTop: 4 },
  hint: { color: colors.charcoal500, fontSize: 12, marginTop: 4 },
  card: { backgroundColor: colors.white, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 12 },
  h: { fontSize: 17, fontWeight: "600", color: colors.charcoal },
  muted: { fontSize: 13, color: colors.charcoal500, lineHeight: 19 },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, alignSelf: "flex-start" },
  badgeText: { fontSize: 11.5, fontWeight: "600" },
  track: { height: 6, backgroundColor: colors.mist, borderRadius: 3, overflow: "hidden" },
  fill: { height: 6, backgroundColor: colors.bronze },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: colors.white, marginRight: 8, marginBottom: 8 },
  row: { flexDirection: "row", alignItems: "center" },
  divider: { height: 1, backgroundColor: colors.line, marginVertical: 12 },
});
