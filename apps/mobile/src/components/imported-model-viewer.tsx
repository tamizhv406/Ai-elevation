// Native 3D previewer for uploaded GLB, glTF, OBJ, and STL models on an expo-gl context.
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import * as THREE from "three";
import { fetchBinaryWithAuth, readLocalFileBuffer } from "@/lib/media";
import { parseImportedModelBuffer, type LoadedModel } from "@/lib/model-loader";
import { colors } from "@/lib/theme";
import type { ViewPreset } from "./model-viewer";

const PRESETS: { v: ViewPreset; label: string; az: number; polar: number }[] = [
  { v: "perspective", label: "3D", az: Math.PI * 0.2, polar: Math.PI * 0.38 },
  { v: "front", label: "Front", az: 0, polar: Math.PI / 2 - 0.02 },
  { v: "left", label: "Left", az: -Math.PI / 2, polar: Math.PI / 2 - 0.02 },
  { v: "right", label: "Right", az: Math.PI / 2, polar: Math.PI / 2 - 0.02 },
  { v: "back", label: "Back", az: Math.PI, polar: Math.PI / 2 - 0.02 },
  { v: "top", label: "Top", az: 0, polar: 0.05 },
];

interface Orbit { az: number; polar: number; dist: number }

function createOrbitResponder(orbit: { current: Orbit }, dirty: { current: boolean }) {
  let last = { x: 0, y: 0, pinch: 0 };
  const pinchDist = (t: readonly { pageX: number; pageY: number }[]) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => {
      const t = e.nativeEvent.touches;
      last = { x: t[0]?.pageX ?? 0, y: t[0]?.pageY ?? 0, pinch: t.length > 1 ? pinchDist(t) : 0 };
    },
    onPanResponderMove: (e) => {
      const t = e.nativeEvent.touches;
      const o = orbit.current;
      if (t.length > 1) {
        const d = pinchDist(t);
        if (last.pinch) o.dist = Math.min(250, Math.max(1.5, o.dist * (last.pinch / d)));
        last.pinch = d;
      } else if (t.length === 1) {
        o.az -= (t[0].pageX - last.x) * 0.008;
        o.polar = Math.min(Math.PI / 2 - 0.01, Math.max(0.05, o.polar - (t[0].pageY - last.y) * 0.008));
        last.x = t[0].pageX;
        last.y = t[0].pageY;
        last.pinch = 0;
      }
      dirty.current = true;
    },
  });
}

function canvasFor(gl: ExpoWebGLRenderingContext) {
  return {
    width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, clientWidth: gl.drawingBufferWidth, clientHeight: gl.drawingBufferHeight,
    style: {}, addEventListener: () => {}, removeEventListener: () => {}, getContext: () => gl,
  } as unknown as HTMLCanvasElement;
}

export function ImportedModelViewer({
  url,
  localUri,
  format,
  height = 280,
}: {
  url?: string;
  localUri?: string;
  format: string;
  height?: number;
}) {
  const [reloadTick, setReloadTick] = useState(0);
  const sourceKey = `${url ?? ""}|${localUri ?? ""}|${format}|${reloadTick}`;
  const [loadState, setLoadState] = useState<{
    key: string;
    model: LoadedModel | null;
    error: string | null;
  }>({ key: "", model: null, error: null });
  const [glError, setGlError] = useState<string | null>(null);
  const [preset, setPreset] = useState<ViewPreset>("perspective");

  const model = loadState.key === sourceKey ? loadState.model : null;
  const error = loadState.key === sourceKey ? loadState.error : null;
  const loading = loadState.key !== sourceKey;

  const orbit = useRef<Orbit>({ az: PRESETS[0].az, polar: PRESETS[0].polar, dist: 24 });
  const dirty = useRef(true);
  const frame = useRef<number | null>(null);
  const sceneRef = useRef<{
    scene: THREE.Scene;
    root: THREE.Group;
    sun: THREE.DirectionalLight;
    center: THREE.Vector3;
    span: number;
  } | null>(null);

  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() => createOrbitResponder(orbit, dirty));

  useEffect(() => {
    let alive = true;
    let loaded: LoadedModel | null = null;

    (async () => {
      const buf = localUri
        ? await readLocalFileBuffer(localUri)
        : url
          ? await fetchBinaryWithAuth(url)
          : (() => { throw new Error("No 3D model source provided"); })();
      const parsed = await parseImportedModelBuffer(format, buf);
      if (!alive) {
        parsed.dispose();
        return;
      }
      loaded = parsed;
      setLoadState({ key: sourceKey, model: parsed, error: null });
    })().catch((e) => {
      if (alive) {
        setLoadState({
          key: sourceKey,
          model: null,
          error: e instanceof Error ? e.message : "Could not load 3D model",
        });
      }
    });

    return () => {
      alive = false;
      loaded?.dispose();
    };
  }, [url, localUri, format, reloadTick, sourceKey]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !model) return;
    s.root.clear();
    s.root.add(model.group);
    s.center.copy(model.center);
    s.span = Math.max(model.size.x, model.size.y, model.size.z);
    orbit.current.dist = s.span * 1.9 + 4;
    const r = Math.max(12, s.span * 1.2 + 6);
    s.sun.position.set(s.center.x + s.span + 10, s.span * 1.5 + 10, s.center.z + s.span + 10);
    s.sun.target.position.copy(s.center);
    s.sun.target.updateMatrixWorld();
    s.sun.shadow.camera.left = -r;
    s.sun.shadow.camera.right = r;
    s.sun.shadow.camera.top = r;
    s.sun.shadow.camera.bottom = -r;
    s.sun.shadow.camera.updateProjectionMatrix();
    dirty.current = true;
  }, [model]);

  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); }, []);

  function snap(v: ViewPreset) {
    const p = PRESETS.find((x) => x.v === v)!;
    orbit.current.az = p.az;
    orbit.current.polar = p.polar;
    orbit.current.dist = (sceneRef.current?.span ?? 12) * 1.9 + 4;
    setPreset(v);
    dirty.current = true;
  }

  function onContextCreate(gl: ExpoWebGLRenderingContext) {
    try {
      const renderer = new THREE.WebGLRenderer({ canvas: canvasFor(gl), context: gl as unknown as WebGL2RenderingContext, antialias: true });
      renderer.setPixelRatio(1);
      renderer.setSize(gl.drawingBufferWidth, gl.drawingBufferHeight, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color("#eef0f2");
      const camera = new THREE.PerspectiveCamera(40, gl.drawingBufferWidth / gl.drawingBufferHeight, 0.1, 1000);
      const ambient = new THREE.HemisphereLight("#ffffff", "#d8c7ae", 0.72);
      const sun = new THREE.DirectionalLight("#fff6ea", 1.9);
      sun.position.set(16, 24, 16);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.bias = -0.0005;

      const root = new THREE.Group();
      const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 48), new THREE.MeshStandardMaterial({ color: "#e5e3dc", roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.002;
      ground.receiveShadow = true;
      scene.add(ambient, sun, sun.target, root, ground);

      const center = model ? model.center.clone() : new THREE.Vector3();
      const span = model ? Math.max(model.size.x, model.size.y, model.size.z) : 12;
      if (model) {
        root.add(model.group);
        orbit.current.dist = span * 1.9 + 4;
      }
      sceneRef.current = { scene, root, sun, center, span };
      dirty.current = true;

      const loop = () => {
        frame.current = requestAnimationFrame(loop);
        if (!dirty.current) return;
        dirty.current = false;
        const s = sceneRef.current!;
        const o = orbit.current;
        camera.position.set(
          s.center.x + o.dist * Math.sin(o.polar) * Math.sin(o.az),
          s.center.y + o.dist * Math.cos(o.polar),
          s.center.z + o.dist * Math.sin(o.polar) * Math.cos(o.az),
        );
        camera.lookAt(s.center);
        renderer.render(scene, camera);
        gl.endFrameEXP();
      };
      loop();
    } catch (e) {
      setGlError(e instanceof Error ? e.message : "3D rendering is not available on this device");
    }
  }

  return (
    <View>
      {model?.unitNote && <Text style={st.note}>{model.unitNote}</Text>}
      <View style={[st.frame, { height }]} {...(model && !glError ? pan.panHandlers : {})}>
        {loading ? (
          <View style={st.center}>
            <ActivityIndicator color={colors.bronze} />
            <Text style={st.statusText}>Loading {format.toUpperCase()} model…</Text>
          </View>
        ) : error ? (
          <View style={st.center}>
            <Text style={st.errText}>{error}</Text>
            <Pressable accessibilityRole="button" onPress={() => setReloadTick((n) => n + 1)} style={st.retryBtn}>
              <Text style={st.retryText}>Retry</Text>
            </Pressable>
          </View>
        ) : glError ? (
          <View style={st.center}><Text style={st.statusText}>3D view unavailable: {glError}</Text></View>
        ) : (
          <GLView style={StyleSheet.absoluteFill} onContextCreate={onContextCreate} />
        )}
      </View>

      {model && (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.rowScroll}>
            {PRESETS.map((p) => (
              <Pressable key={p.v} accessibilityRole="button" accessibilityState={{ selected: preset === p.v }} onPress={() => snap(p.v)} style={[st.pill, preset === p.v && st.pillOn]}>
                <Text style={[st.pillText, preset === p.v && st.pillTextOn]}>{p.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Text style={st.meta}>
            Bounding box: {model.size.x.toFixed(2)} × {model.size.z.toFixed(2)} × {model.size.y.toFixed(2)} m (W × D × H) · {model.meshCount} mesh{model.meshCount === 1 ? "" : "es"}
          </Text>
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  frame: { borderRadius: 14, overflow: "hidden", backgroundColor: colors.mist, borderWidth: 1, borderColor: colors.line },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 16, gap: 8 },
  statusText: { fontSize: 13, color: colors.charcoal500, textAlign: "center" },
  errText: { fontSize: 13, color: colors.danger, textAlign: "center" },
  retryBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  retryText: { fontSize: 12, fontWeight: "600", color: colors.charcoal },
  note: { fontSize: 12, color: colors.info, marginBottom: 6 },
  rowScroll: { flexDirection: "row", marginTop: 8, gap: 6, paddingRight: 8 },
  pill: { minHeight: 34, justifyContent: "center", paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  pillOn: { backgroundColor: colors.charcoal, borderColor: colors.charcoal },
  pillText: { fontSize: 12, fontWeight: "500", color: colors.charcoal700 },
  pillTextOn: { color: colors.white },
  meta: { marginTop: 6, fontSize: 12, color: colors.charcoal500 },
});
