import {
  SYMBOL_CATEGORIES,
  SYMBOL_SPECS,
  minElementBounds,
  type DesignElement,
  type ElevationDesign,
  type Facade,
  type Material,
  type StructureGeometry,
  type SymbolCategory,
} from "@aes/shared";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { FacadeEditor2D } from "@/components/facade-editor-2d";
import { FacadeElementSheet, triggerLightHapticSafely } from "@/components/facade-element-sheet";
import { Card, Muted } from "@/components/ui";
import {
  changeVariant,
  clampToFacade,
  duplicateElement,
  facadeContextFromGeometry,
  findFreeSlot,
  nudgeElement,
  registerSharedSymbolCatalog,
  resizeElement,
} from "@/lib/facade-edit";
import { pushHistory, redoHistory, undoHistory, type HistoryState } from "@/lib/history";
import { colors, radius } from "@/lib/theme";

registerSharedSymbolCatalog(SYMBOL_SPECS, minElementBounds);

export function FacadeEditWorkbench({
  geometry,
  materials,
  history,
  dirty,
  saving,
  onHistoryChange,
  onSave,
  onPreview3D,
}: {
  geometry: StructureGeometry;
  materials: Material[];
  history: HistoryState<ElevationDesign>;
  dirty: boolean;
  saving: boolean;
  onHistoryChange: (next: HistoryState<ElevationDesign>) => void;
  onSave: () => void;
  onPreview3D: () => void;
}) {
  const [activeFacade, setActiveFacade] = useState<Facade>("front");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<SymbolCategory>("All");
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [flashIllegalId, setFlashIllegalId] = useState<string | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, []);

  const design = history.present;
  const facadeCtx = facadeContextFromGeometry(geometry, activeFacade);
  const selectedEl: DesignElement | null = design.elements.find((e) => e.id === selectedId && e.facade === activeFacade) ?? null;

  function signalIllegal(elementId: string, reason: string) {
    setErrorReason(reason);
    setFlashIllegalId(elementId);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => setFlashIllegalId(null), 600);
  }

  function commitDesign(nextDesign: ElevationDesign) {
    setErrorReason(null);
    triggerLightHapticSafely();
    onHistoryChange(pushHistory(history, nextDesign));
  }

  function handleNudge(dx: number, dy: number) {
    if (!selectedEl) return;
    const res = nudgeElement(selectedEl, dx, dy, facadeCtx, design.elements);
    if (!res.ok) {
      signalIllegal(selectedEl.id, res.reason ?? "Cannot move here");
      return;
    }
    const nextEls = design.elements.map((e) => (e.id === selectedEl.id ? res.element : e));
    commitDesign({ ...design, elements: nextEls });
  }

  function handleResize(dw: number, dh: number) {
    if (!selectedEl) return;
    const res = resizeElement(selectedEl, dw, dh, facadeCtx, design.elements);
    if (!res.ok) {
      signalIllegal(selectedEl.id, res.reason ?? "Cannot resize here");
      return;
    }
    const nextEls = design.elements.map((e) => (e.id === selectedEl.id ? res.element : e));
    commitDesign({ ...design, elements: nextEls });
  }

  function handleSetNumeric(patch: { width?: number; height?: number; y?: number }) {
    if (!selectedEl) return;
    if (patch.width !== undefined || patch.height !== undefined) {
      const dw = (patch.width ?? selectedEl.width) - selectedEl.width;
      const dh = (patch.height ?? selectedEl.height) - selectedEl.height;
      handleResize(dw, dh);
      return;
    }
    if (patch.y !== undefined) {
      const dy = patch.y - selectedEl.y;
      handleNudge(0, dy);
    }
  }

  function handleChangeVariant(symbolId: string) {
    if (!selectedEl) return;
    const res = changeVariant(selectedEl, symbolId);
    const clamped = clampToFacade(res.element, facadeCtx);
    const nextEls = design.elements.map((e) => (e.id === selectedEl.id ? clamped.element : e));
    commitDesign({ ...design, elements: nextEls });
  }

  function handleDuplicate() {
    if (!selectedEl) return;
    const dup = duplicateElement(selectedEl, 0.25);
    const placed = clampToFacade(dup.element, facadeCtx).element;
    commitDesign({ ...design, elements: [...design.elements, placed] });
    setSelectedId(placed.id);
  }

  function handleDelete() {
    if (!selectedEl || selectedEl.locked) return;
    const nextEls = design.elements.filter((e) => e.id !== selectedEl.id);
    commitDesign({ ...design, elements: nextEls });
    setSelectedId(null);
  }

  function handleAddSymbol(symbolId: string) {
    const slot = findFreeSlot(symbolId, facadeCtx, design.elements, facadeCtx.openings);
    commitDesign({ ...design, elements: [...design.elements, slot] });
    setAddOpen(false);
    setSelectedId(slot.id);
  }

  const groupedCategories = SYMBOL_CATEGORIES.filter((c) => c !== "All").filter(
    (c) => selectedCategory === "All" || c === selectedCategory,
  );

  return (
    <View>
      <Card>
        {/* Top bar with Undo, Redo, 3D preview & Save */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Undo edit"
            disabled={history.past.length === 0}
            onPress={() => {
              setErrorReason(null);
              onHistoryChange(undoHistory(history));
            }}
            style={[topBtn, history.past.length === 0 && { opacity: 0.4 }]}
          >
            <Text style={topBtnTxt}>Undo</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Redo edit"
            disabled={history.future.length === 0}
            onPress={() => {
              setErrorReason(null);
              onHistoryChange(redoHistory(history));
            }}
            style={[topBtn, history.future.length === 0 && { opacity: 0.4 }]}
          >
            <Text style={topBtnTxt}>Redo</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onPreview3D} style={[topBtn, { backgroundColor: colors.mist }]}>
            <Text style={topBtnTxt}>3D preview</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save version"
            disabled={!dirty || saving}
            onPress={onSave}
            style={[topBtn, { backgroundColor: colors.bronze, borderColor: colors.bronze, marginLeft: "auto" }, (!dirty || saving) && { opacity: 0.5 }]}
          >
            {saving ? <ActivityIndicator color={colors.white} /> : <Text style={[topBtnTxt, { color: colors.white }]}>Save</Text>}
          </Pressable>
        </View>

        <FacadeEditor2D
          geometry={geometry}
          design={design}
          materials={materials}
          activeFacade={activeFacade}
          onFacadeChange={(fac) => {
            setActiveFacade(fac);
            setErrorReason(null);
          }}
          selectedElementId={selectedId}
          onSelectElement={(id) => {
            setSelectedId(id);
            setErrorReason(null);
          }}
          flashIllegalId={flashIllegalId}
        />

        {/* Floating + Add button cleanly docked at bottom-right of canvas card */}
        <View style={{ alignItems: "flex-end", marginTop: 4 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add facade element"
            onPress={() => setAddOpen(true)}
            style={{
              minHeight: 46,
              paddingHorizontal: 18,
              borderRadius: 999,
              backgroundColor: colors.charcoal,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Text style={{ fontSize: 16, fontWeight: "700", color: colors.white }}>+ Add</Text>
          </Pressable>
        </View>
      </Card>

      {selectedEl ? (
        <FacadeElementSheet
          element={selectedEl}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          errorReason={errorReason}
          onUndo={() => onHistoryChange(undoHistory(history))}
          onRedo={() => onHistoryChange(redoHistory(history))}
          onNudge={handleNudge}
          onResize={handleResize}
          onSetNumeric={handleSetNumeric}
          onChangeVariant={handleChangeVariant}
          onDuplicate={handleDuplicate}
          onDelete={handleDelete}
          onClose={() => {
            setSelectedId(null);
            setErrorReason(null);
          }}
        />
      ) : (
        <Card>
          <Muted style={{ fontSize: 16 }}>
            Tap an element on the 2D facade to nudge, resize, or change its style — or tap + Add to place a new symbol.
          </Muted>
        </Card>
      )}

      {/* + Add Symbol Picker Modal grouped by SYMBOL_CATEGORIES (all 29 symbols) */}
      <Modal visible={addOpen} animationType="slide" onRequestClose={() => setAddOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.warm, padding: 16, paddingTop: 48 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <Text style={{ fontSize: 19, fontWeight: "700", color: colors.charcoal }}>Add Facade Symbol ({SYMBOL_SPECS.length})</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setAddOpen(false)}
              style={{ minHeight: 44, paddingHorizontal: 14, justifyContent: "center" }}
            >
              <Text style={{ fontSize: 16, fontWeight: "700", color: colors.bronze }}>Close</Text>
            </Pressable>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 52, marginBottom: 10 }}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {SYMBOL_CATEGORIES.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <Pressable
                    key={cat}
                    accessibilityRole="button"
                    onPress={() => setSelectedCategory(cat)}
                    style={[
                      topBtn,
                      {
                        backgroundColor: active ? colors.charcoal : colors.white,
                        borderColor: active ? colors.charcoal : colors.line,
                      },
                    ]}
                  >
                    <Text style={[topBtnTxt, { color: active ? colors.white : colors.charcoal }]}>{cat}</Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          <ScrollView>
            {groupedCategories.map((cat) => (
              <View key={cat} style={{ marginBottom: 16 }}>
                <Text style={{ fontSize: 16, fontWeight: "700", color: colors.charcoal700, marginBottom: 8 }}>{cat}</Text>
                <View style={{ gap: 8 }}>
                  {SYMBOL_SPECS.filter((sp) => sp.category === cat).map((sp) => (
                    <Pressable
                      key={sp.id}
                      accessibilityRole="button"
                      onPress={() => handleAddSymbol(sp.id)}
                      style={{
                        minHeight: 54,
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: colors.line,
                        backgroundColor: colors.white,
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ fontSize: 16, fontWeight: "600", color: colors.charcoal }}>{sp.title}</Text>
                      <Muted style={{ fontSize: 13 }}>
                        {sp.tag} · {sp.defaultSize.width} × {sp.defaultSize.height} m
                      </Muted>
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const topBtn = {
  minHeight: 44,
  paddingHorizontal: 14,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.line,
  backgroundColor: colors.white,
  alignItems: "center" as const,
  justifyContent: "center" as const,
};

const topBtnTxt = {
  fontSize: 16,
  fontWeight: "600" as const,
  color: colors.charcoal,
};
