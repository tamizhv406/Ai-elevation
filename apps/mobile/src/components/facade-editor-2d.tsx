import {
  ELEMENT_LABEL,
  type DesignElement,
  type ElevationDesign,
  type Facade,
  type Material,
  type StructureGeometry,
} from "@aes/shared";
import { useRef, useState } from "react";
import { Pressable, Text, useWindowDimensions, View, type GestureResponderEvent } from "react-native";
import Svg, { Line, Rect, Text as SvgText } from "react-native-svg";
import { Chip, Muted } from "@/components/ui";
import { colors, radius } from "@/lib/theme";

const FACADE_TABS: { key: Facade; label: string }[] = [
  { key: "front", label: "Front" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
  { key: "rear", label: "Back" },
];

const MIN_HIT_PT = 44;

export function FacadeEditor2D({
  geometry,
  design,
  materials,
  activeFacade,
  onFacadeChange,
  selectedElementId,
  onSelectElement,
  flashIllegalId,
}: {
  geometry: StructureGeometry;
  design: ElevationDesign;
  materials: Material[];
  activeFacade: Facade;
  onFacadeChange: (facade: Facade) => void;
  selectedElementId: string | null;
  onSelectElement: (id: string | null) => void;
  flashIllegalId?: string | null;
}) {
  const { width: screenW } = useWindowDimensions();
  const viewportW = Math.max(280, screenW - 60);
  const viewportH = 260;

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const gestureRef = useRef<{
    startDist: number;
    startMidX: number;
    startMidY: number;
    origZoom: number;
    origPan: { x: number; y: number };
  } | null>(null);

  const handlePinchGrant = (evt: GestureResponderEvent) => {
    const touches = evt.nativeEvent.touches;
    if (touches.length !== 2) return;
    const dx = touches[1].pageX - touches[0].pageX;
    const dy = touches[1].pageY - touches[0].pageY;
    gestureRef.current = {
      startDist: Math.max(10, Math.hypot(dx, dy)),
      startMidX: (touches[0].pageX + touches[1].pageX) / 2,
      startMidY: (touches[0].pageY + touches[1].pageY) / 2,
      origZoom: zoom,
      origPan: pan,
    };
  };

  const handlePinchMove = (evt: GestureResponderEvent) => {
    const touches = evt.nativeEvent.touches;
    const g = gestureRef.current;
    if (touches.length !== 2 || !g) return;
    const dist = Math.max(10, Math.hypot(touches[1].pageX - touches[0].pageX, touches[1].pageY - touches[0].pageY));
    const midX = (touches[0].pageX + touches[1].pageX) / 2;
    const midY = (touches[0].pageY + touches[1].pageY) / 2;
    const nextZoom = Math.max(1, Math.min(3, g.origZoom * (dist / g.startDist)));
    const maxOffset = ((nextZoom - 1) * viewportW) / 2 + 40;
    setZoom(Math.round(nextZoom * 100) / 100);
    setPan({
      x: Math.max(-maxOffset, Math.min(maxOffset, g.origPan.x + (midX - g.startMidX))),
      y: Math.max(-100, Math.min(100, g.origPan.y + (midY - g.startMidY))),
    });
  };

  const handlePinchEnd = () => {
    gestureRef.current = null;
  };

  const facLen = activeFacade === "front" || activeFacade === "rear" ? geometry.width : geometry.depth;
  let totalWallH = geometry.plinth_height;
  const floorBases: Record<number, number> = {};
  for (const fl of geometry.floors) {
    floorBases[fl.index] = totalWallH;
    totalWallH += fl.height;
  }
  const totalDrawH = totalWallH + Math.max(0.8, geometry.roof.parapet_height);

  const pad = 16;
  const scale = Math.min((viewportW - pad * 2) / Math.max(1, facLen), (viewportH - pad * 2) / Math.max(1, totalDrawH));
  const drawW = facLen * scale;
  const ox = (viewportW - drawW) / 2;
  const toY = (metresY: number) => viewportH - pad - metresY * scale;

  const wallMat = materials.find((m) => m.code === design.zones.walls_primary);
  const wallFill = design.palette?.walls_primary ?? wallMat?.color_hex ?? "#F4F1EA";
  const accentMat = materials.find((m) => m.code === design.zones.accent);
  const accentFill = design.palette?.accent ?? accentMat?.color_hex ?? "#9A6A3E";

  const openings = geometry.openings.filter((o) => o.facade === activeFacade);
  const elements = design.elements.filter((el) => el.facade === activeFacade && el.visible !== false);

  return (
    <View style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {FACADE_TABS.map((t) => (
            <Chip
              key={t.key}
              label={t.label}
              selected={activeFacade === t.key}
              onPress={() => {
                onFacadeChange(t.key);
                onSelectElement(null);
              }}
            />
          ))}
        </View>
        {zoom > 1.02 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reset 2D zoom"
            onPress={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 10 }}
          >
            <Text style={{ fontSize: 13, fontWeight: "600", color: colors.bronze }}>Reset {zoom.toFixed(1)}x</Text>
          </Pressable>
        )}
      </View>

      <Muted style={{ fontSize: 12, marginBottom: 6 }}>
        Tap an element to edit ({facLen.toFixed(1)} m wide × {totalWallH.toFixed(1)} m high) · Pinch 1x–3x to zoom
      </Muted>

      <View
        onStartShouldSetResponder={(evt) => evt.nativeEvent.touches.length === 2}
        onMoveShouldSetResponder={(evt) => evt.nativeEvent.touches.length === 2}
        onResponderGrant={handlePinchGrant}
        onResponderMove={handlePinchMove}
        onResponderRelease={handlePinchEnd}
        onResponderTerminate={handlePinchEnd}
        style={{
          width: viewportW,
          height: viewportH,
          alignSelf: "center",
          overflow: "hidden",
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: colors.line,
          backgroundColor: colors.mist,
        }}
      >
        <View
          style={{
            width: viewportW,
            height: viewportH,
            transform: [{ translateX: pan.x }, { translateY: pan.y }, { scale: zoom }],
          }}
        >
          <Pressable
            accessibilityLabel="Facade wall canvas"
            onPress={() => onSelectElement(null)}
            style={{ width: viewportW, height: viewportH }}
          >
            <Svg width={viewportW} height={viewportH}>
              {/* Outer facade wall */}
              <Rect
                x={ox}
                y={toY(totalWallH)}
                width={drawW}
                height={totalWallH * scale}
                fill={wallFill}
                stroke={colors.charcoal}
                strokeWidth={1.6}
              />
              {/* Plinth band */}
              <Rect
                x={ox}
                y={toY(geometry.plinth_height)}
                width={drawW}
                height={geometry.plinth_height * scale}
                fill="#8C9196"
                opacity={0.75}
              />
              {/* Horizontal floor lines */}
              {geometry.floors.map((fl) => {
                const yTop = (floorBases[fl.index] ?? geometry.plinth_height) + fl.height;
                return (
                  <Line
                    key={fl.index}
                    x1={ox}
                    y1={toY(yTop)}
                    x2={ox + drawW}
                    y2={toY(yTop)}
                    stroke={colors.charcoal300}
                    strokeDasharray="4,4"
                    strokeWidth={1}
                  />
                );
              })}

              {/* Openings: windows (light blue), doors (brown) */}
              {openings.map((op) => {
                const oyM = (floorBases[op.floor] ?? geometry.plinth_height) + op.sill;
                const rx = ox + op.x * scale;
                const ry = toY(oyM + op.height);
                const rw = Math.max(4, op.width * scale);
                const rh = Math.max(4, op.height * scale);
                const isDoor = op.type === "door";
                return (
                  <Rect
                    key={op.id}
                    x={rx}
                    y={ry}
                    width={rw}
                    height={rh}
                    fill={isDoor ? "#92400E" : "#93C5FD"}
                    stroke={isDoor ? "#451A03" : "#2563EB"}
                    strokeWidth={1.2}
                    opacity={0.85}
                  />
                );
              })}

              {/* Modular design elements */}
              {elements.map((el: DesignElement) => {
                const rx = ox + el.x * scale;
                const ry = toY(el.y + el.height);
                const rw = Math.max(6, el.width * scale);
                const rh = Math.max(6, el.height * scale);
                const isSelected = el.id === selectedElementId;
                const isFlashIllegal = el.id === flashIllegalId;
                const elMat = materials.find((m) => m.code === el.material);
                const elFill = el.color ?? elMat?.color_hex ?? accentFill;
                return (
                  <Rect
                    key={el.id}
                    x={rx}
                    y={ry}
                    width={rw}
                    height={rh}
                    fill={elFill}
                    fillOpacity={0.85}
                    stroke={isFlashIllegal ? "#DC2626" : isSelected ? colors.bronze : colors.charcoal}
                    strokeWidth={isFlashIllegal || isSelected ? 3 : 1.4}
                  />
                );
              })}

              {/* Label for selected element inside SVG */}
              {elements
                .filter((el) => el.id === selectedElementId)
                .map((el) => (
                  <SvgText
                    key={`${el.id}-lbl`}
                    x={ox + el.x * scale}
                    y={Math.max(12, toY(el.y + el.height) - 4)}
                    fontSize={10}
                    fontWeight="700"
                    fill={colors.charcoal}
                  >
                    {ELEMENT_LABEL[el.type] ?? el.type}
                  </SvgText>
                ))}
            </Svg>
          </Pressable>

          {/* Invisible >= 44 x 44 pt touch targets over modular elements */}
          {elements.map((el) => {
            const rawX = ox + el.x * scale;
            const rawY = toY(el.y + el.height);
            const rawW = el.width * scale;
            const rawH = el.height * scale;
            const hitW = Math.max(MIN_HIT_PT, rawW);
            const hitH = Math.max(MIN_HIT_PT, rawH);
            const hitLeft = rawX - (hitW - rawW) / 2;
            const hitTop = rawY - (hitH - rawH) / 2;
            return (
              <Pressable
                key={`hit-${el.id}`}
                accessibilityRole="button"
                accessibilityLabel={`Select ${ELEMENT_LABEL[el.type] ?? el.type}`}
                onPress={() => onSelectElement(el.id)}
                style={{
                  position: "absolute",
                  left: hitLeft,
                  top: hitTop,
                  width: hitW,
                  height: hitH,
                }}
              />
            );
          })}
        </View>
      </View>
    </View>
  );
}
