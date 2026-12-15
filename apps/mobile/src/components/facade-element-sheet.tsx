import {
  ELEMENT_LABEL,
  SYMBOL_SPECS,
  type DesignElement,
  type SymbolSpec,
} from "@aes/shared";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Card, Muted } from "@/components/ui";
import { colors, radius } from "@/lib/theme";

const STEPS = [
  { label: "5 cm", value: 0.05 },
  { label: "10 cm", value: 0.1 },
  { label: "25 cm", value: 0.25 },
];

export function triggerLightHapticSafely() {
  try {
    // Optional: trigger Expo Haptics only if installed at runtime
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const haptics = require("expo-haptics") as { impactAsync?: (style: unknown) => Promise<void>; ImpactFeedbackStyle?: { Light?: unknown } };
    if (typeof haptics?.impactAsync === "function") {
      void haptics.impactAsync(haptics.ImpactFeedbackStyle?.Light ?? "light");
    }
  } catch {
    // Optional dependency not installed — no-op cleanly
  }
}

export function FacadeElementSheet({
  element,
  canUndo,
  canRedo,
  errorReason,
  onUndo,
  onRedo,
  onNudge,
  onResize,
  onSetNumeric,
  onChangeVariant,
  onDuplicate,
  onDelete,
  onClose,
}: {
  element: DesignElement;
  canUndo: boolean;
  canRedo: boolean;
  errorReason: string | null;
  onUndo: () => void;
  onRedo: () => void;
  onNudge: (dx: number, dy: number) => void;
  onResize: (dw: number, dh: number) => void;
  onSetNumeric: (patch: { width?: number; height?: number; y?: number }) => void;
  onChangeVariant: (symbolId: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const syncKey = `${element.id}:${element.width}:${element.height}:${element.y}`;
  const [prevSyncKey, setPrevSyncKey] = useState(syncKey);
  const [stepM, setStepM] = useState(0.05);
  const [widthText, setWidthText] = useState(String(element.width));
  const [heightText, setHeightText] = useState(String(element.height));
  const [sillText, setSillText] = useState(String(element.y));
  const holdRef = useRef<ReturnType<typeof setInterval> | null>(null);

  if (prevSyncKey !== syncKey) {
    setPrevSyncKey(syncKey);
    setWidthText(String(element.width));
    setHeightText(String(element.height));
    setSillText(String(element.y));
  }

  useEffect(() => {
    return () => {
      if (holdRef.current) clearInterval(holdRef.current);
    };
  }, []);

  const stopHold = () => {
    if (holdRef.current) {
      clearInterval(holdRef.current);
      holdRef.current = null;
    }
  };

  const startHold = (dx: number, dy: number) => {
    stopHold();
    onNudge(dx, dy);
    holdRef.current = setInterval(() => onNudge(dx, dy), 160);
  };

  const currentSpec = SYMBOL_SPECS.find((sp) => sp.id === element.type || sp.type === element.type) ?? SYMBOL_SPECS[0];
  const categoryVariants: SymbolSpec[] = SYMBOL_SPECS.filter((sp) => sp.category === currentSpec.category);

  const commitNum = (field: "width" | "height" | "y", raw: string) => {
    const v = Number.parseFloat(raw.replace(",", "."));
    if (Number.isFinite(v) && v >= 0) {
      onSetNumeric({ [field]: Math.round(v * 1000) / 1000 });
    }
  };

  return (
    <Card style={{ borderColor: errorReason ? colors.danger : colors.bronze, borderWidth: 1.5 }}>
      {/* (f) Undo, Redo & header bar */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 10 }}>
        <Text style={{ fontSize: 17, fontWeight: "700", color: colors.charcoal, flex: 1 }} numberOfLines={1}>
          {ELEMENT_LABEL[element.type] ?? element.type}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Undo"
          disabled={!canUndo}
          onPress={onUndo}
          style={[btnPill, !canUndo && { opacity: 0.4 }]}
        >
          <Text style={btnText}>Undo</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Redo"
          disabled={!canRedo}
          onPress={onRedo}
          style={[btnPill, !canRedo && { opacity: 0.4 }]}
        >
          <Text style={btnText}>Redo</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={onClose} style={btnPill}>
          <Text style={[btnText, { color: colors.bronze }]}>Done</Text>
        </Pressable>
      </View>

      {/* Step size chips: 5 cm / 10 cm / 25 cm */}
      <Text style={{ fontSize: 16, fontWeight: "600", color: colors.charcoal, marginBottom: 6 }}>Move step</Text>
      <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
        {STEPS.map((st) => {
          const active = Math.abs(stepM - st.value) < 0.001;
          return (
            <Pressable
              key={st.label}
              accessibilityRole="button"
              onPress={() => setStepM(st.value)}
              style={[
                btnPill,
                { flex: 1, backgroundColor: active ? colors.charcoal : colors.mist, borderColor: active ? colors.charcoal : colors.line },
              ]}
            >
              <Text style={[btnText, { color: active ? colors.white : colors.charcoal }]}>{st.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {/* (a) 4 big arrow buttons with press-and-hold repeat */}
      <View style={{ alignItems: "center", gap: 8, marginBottom: 14 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Move up"
          onPressIn={() => startHold(0, stepM)}
          onPressOut={stopHold}
          style={[arrowBtn, { width: 120 }]}
        >
          <Text style={arrowText}>↑ Up</Text>
        </Pressable>
        <View style={{ flexDirection: "row", gap: 10, width: "100%" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Move left"
            onPressIn={() => startHold(-stepM, 0)}
            onPressOut={stopHold}
            style={[arrowBtn, { flex: 1 }]}
          >
            <Text style={arrowText}>← Left</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Move right"
            onPressIn={() => startHold(stepM, 0)}
            onPressOut={stopHold}
            style={[arrowBtn, { flex: 1 }]}
          >
            <Text style={arrowText}>Right →</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Move down"
          onPressIn={() => startHold(0, -stepM)}
          onPressOut={stopHold}
          style={[arrowBtn, { width: 120 }]}
        >
          <Text style={arrowText}>↓ Down</Text>
        </Pressable>
      </View>

      {/* (b) Width - / + and Height - / + buttons */}
      <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
        <Pressable accessibilityRole="button" onPress={() => onResize(-stepM, 0)} style={[btnPill, { flex: 1 }]}>
          <Text style={btnText}>Width -</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => onResize(stepM, 0)} style={[btnPill, { flex: 1 }]}>
          <Text style={btnText}>Width +</Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>
        <Pressable accessibilityRole="button" onPress={() => onResize(0, -stepM)} style={[btnPill, { flex: 1 }]}>
          <Text style={btnText}>Height -</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => onResize(0, stepM)} style={[btnPill, { flex: 1 }]}>
          <Text style={btnText}>Height +</Text>
        </Pressable>
      </View>

      {/* (c) Numeric inputs for width, height, and sill height in metres */}
      <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>
        <View style={{ flex: 1 }}>
          <Text style={numLabel}>Width (m)</Text>
          <TextInput
            accessibilityLabel="Width in metres"
            value={widthText}
            onChangeText={setWidthText}
            onEndEditing={() => commitNum("width", widthText)}
            keyboardType="decimal-pad"
            style={numInput}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={numLabel}>Height (m)</Text>
          <TextInput
            accessibilityLabel="Height in metres"
            value={heightText}
            onChangeText={setHeightText}
            onEndEditing={() => commitNum("height", heightText)}
            keyboardType="decimal-pad"
            style={numInput}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={numLabel}>Sill (m)</Text>
          <TextInput
            accessibilityLabel="Sill height in metres"
            value={sillText}
            onChangeText={setSillText}
            onEndEditing={() => commitNum("y", sillText)}
            keyboardType="decimal-pad"
            style={numInput}
          />
        </View>
      </View>

      {/* (d) Change style horizontal scroll strip */}
      <Text style={{ fontSize: 16, fontWeight: "600", color: colors.charcoal, marginBottom: 6 }}>Change style</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {categoryVariants.map((sp) => {
            const active = element.type === sp.type && (sp.id === element.type || element.variant === sp.preset?.variant || element.variant === sp.id);
            return (
              <Pressable
                key={sp.id}
                accessibilityRole="button"
                onPress={() => onChangeVariant(sp.id)}
                style={{
                  minWidth: 132,
                  minHeight: 54,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: radius.md,
                  borderWidth: 1.5,
                  borderColor: active ? colors.bronze : colors.line,
                  backgroundColor: active ? colors.beige100 : colors.warm,
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 16, fontWeight: "600", color: colors.charcoal }} numberOfLines={1}>
                  {sp.title}
                </Text>
                <Muted style={{ fontSize: 12 }}>{sp.tag}</Muted>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      {/* (e) Duplicate and Delete buttons */}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Pressable accessibilityRole="button" onPress={onDuplicate} style={[btnPill, { flex: 1, backgroundColor: colors.mist }]}>
          <Text style={btnText}>Duplicate</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={Boolean(element.locked)}
          onPress={onDelete}
          style={[btnPill, { flex: 1, backgroundColor: "#FEE2E2", borderColor: "#EF4444" }, element.locked && { opacity: 0.4 }]}
        >
          <Text style={[btnText, { color: "#B91C1C" }]}>{element.locked ? "Locked" : "Delete"}</Text>
        </Pressable>
      </View>

      {/* Illegal move reason banner cleanly shown below sheet */}
      {errorReason && (
        <View style={{ marginTop: 12, padding: 10, borderRadius: radius.md, backgroundColor: "#FEE2E2", borderWidth: 1, borderColor: "#EF4444" }}>
          <Text style={{ fontSize: 16, fontWeight: "600", color: "#991B1B" }}>{errorReason}</Text>
        </View>
      )}
    </Card>
  );
}

const btnPill = {
  minHeight: 44,
  paddingHorizontal: 12,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.line,
  backgroundColor: colors.white,
  alignItems: "center" as const,
  justifyContent: "center" as const,
};

const btnText = {
  fontSize: 16,
  fontWeight: "600" as const,
  color: colors.charcoal,
};

const arrowBtn = {
  minHeight: 48,
  paddingHorizontal: 14,
  borderRadius: radius.md,
  backgroundColor: colors.charcoal,
  alignItems: "center" as const,
  justifyContent: "center" as const,
};

const arrowText = {
  fontSize: 16,
  fontWeight: "700" as const,
  color: colors.white,
};

const numLabel = {
  fontSize: 16,
  fontWeight: "600" as const,
  color: colors.charcoal700,
  marginBottom: 4,
};

const numInput = {
  minHeight: 44,
  borderWidth: 1,
  borderColor: colors.line,
  borderRadius: radius.md,
  paddingHorizontal: 10,
  fontSize: 16,
  color: colors.charcoal,
  backgroundColor: colors.white,
};
