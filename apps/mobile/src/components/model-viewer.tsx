// Native 3D viewer: renders the same parametric model / HomeScene v1.0 as the web app with three.js
// on an expo-gl context. One finger orbits, two fingers pinch-zoom, view presets & layer/floor pills toggle live.
import {
  INTERIOR_FALLBACK_MATERIALS,
  kelvinToHex,
  type ElevationDesign,
  type HomeScene,
  type InteriorDesign,
  type Material,
  type StructureGeometry,
  type StudioViewMode,
} from "@aes/shared";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import * as THREE from "three";
import { snapshotToDataUrl } from "@/lib/media";
import { colors } from "@/lib/theme";
import { buildHomeThreeScene, buildInteriorSubgroup, buildThreeScene, lookup, type BuiltScene } from "./scene-builder";

export type ViewPreset = "perspective" | "front" | "back" | "left" | "right" | "top";
const PRESETS: { v: ViewPreset; label: string; az: number; polar: number }[] = [
  { v: "perspective", label: "3D", az: Math.PI * 0.2, polar: Math.PI * 0.38 },
  { v: "front", label: "Front", az: 0, polar: Math.PI / 2 - 0.02 },
  { v: "left", label: "Left", az: -Math.PI / 2, polar: Math.PI / 2 - 0.02 },
  { v: "right", label: "Right", az: Math.PI / 2, polar: Math.PI / 2 - 0.02 },
  { v: "back", label: "Back", az: Math.PI, polar: Math.PI / 2 - 0.02 },
  { v: "top", label: "Top", az: 0, polar: 0.05 },
];

export interface ModelViewerHandle {
  captureSnapshot: () => Promise<string | null>;
}

interface Orbit { az: number; polar: number; dist: number }

interface SceneState {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  root: THREE.Group;
  lights: THREE.Group;
  ambient: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  built?: BuiltScene;
  dispose?: () => void;
  center: THREE.Vector3;
  span: number;
  gl: ExpoWebGLRenderingContext;
}

/** One finger orbits, two fingers pinch-zoom. Mutates the orbit ref and flags a redraw. */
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
        if (last.pinch) o.dist = Math.min(200, Math.max(3, o.dist * (last.pinch / d)));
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

/** Minimal canvas shim: three.js only needs size, style and event hooks from the canvas. */
function canvasFor(gl: ExpoWebGLRenderingContext) {
  return {
    width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, clientWidth: gl.drawingBufferWidth, clientHeight: gl.drawingBufferHeight,
    style: {}, addEventListener: () => {}, removeEventListener: () => {}, getContext: () => gl,
  } as unknown as HTMLCanvasElement;
}

export interface ModelViewerProps {
  geometry: StructureGeometry;
  design: ElevationDesign;
  materials: Material[];
  homeScene?: HomeScene | null;
  height?: number;
  night?: boolean;
  showFacadeToggle?: boolean;
  shadows?: boolean;
  viewMode?: StudioViewMode;
  onViewModeChange?: (mode: StudioViewMode) => void;
  interiorDesign?: InteriorDesign | null;
}

export const ModelViewer = forwardRef<ModelViewerHandle, ModelViewerProps>(function ModelViewer({
  geometry,
  design,
  materials,
  homeScene = null,
  height = 360,
  night = false,
  showFacadeToggle = true,
  shadows: initialShadows = true,
  viewMode: controlledViewMode,
  onViewModeChange,
  interiorDesign = null,
}, ref) {
  const { width: winW, height: winH } = useWindowDimensions();
  const isLandscape = winW > winH;
  const frameHeight = isLandscape ? Math.min(height, Math.max(200, Math.round(winH * 0.56))) : height;

  const [preset, setPreset] = useState<ViewPreset>("perspective");
  const [showStructure, setShowStructure] = useState(true);
  const [showFacade, setShowFacade] = useState(showFacadeToggle);
  const [showShadows, setShowShadows] = useState(initialShadows);
  const [hiddenFloors, setHiddenFloors] = useState<number[]>([]);
  const [internalViewMode, setInternalViewMode] = useState<StudioViewMode>("outside");
  const [interiorFloorFilter, setInteriorFloorFilter] = useState<number | "all">("all");
  const viewMode: StudioViewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = (m: StudioViewMode) => {
    setInternalViewMode(m);
    onViewModeChange?.(m);
    if (m === "inside") {
      orbit.current.az = Math.PI * 0.24;
      orbit.current.polar = Math.PI * 0.29;
      dirty.current = true;
    } else {
      orbit.current.az = PRESETS[0].az;
      orbit.current.polar = PRESETS[0].polar;
      dirty.current = true;
    }
  };
  const [glError, setGlError] = useState<string | null>(null);
  const orbit = useRef<Orbit>({ az: PRESETS[0].az, polar: PRESETS[0].polar, dist: 30 });
  const dirty = useRef(true);
  const sceneRef = useRef<SceneState | null>(null);
  const interiorLookupRef = useMemo(
    () => lookup([...INTERIOR_FALLBACK_MATERIALS, ...materials]),
    [materials],
  );
  const effectiveHiddenFloors = useMemo(() => {
    if (viewMode !== "inside" || interiorFloorFilter === "all") return hiddenFloors;
    const extra = (geometry.floors ?? [])
      .filter((f) => f.index > interiorFloorFilter)
      .map((f) => f.index);
    return Array.from(new Set([...hiddenFloors, ...extra]));
  }, [viewMode, interiorFloorFilter, hiddenFloors, geometry.floors]);
  const glViewRef = useRef<GLView | null>(null);
  const lookupRef = useMemo(() => lookup(materials), [materials]);

  const floorMeta = useMemo(() => {
    if (homeScene?.floors?.length) {
      return homeScene.floors.map((fl) => ({
        index: fl.index,
        label: `Floor ${fl.index}`,
        planVerified: fl.index === 0 || Boolean(fl.plan_verified),
      }));
    }
    return geometry.floors.map((fl) => {
      const hasContent =
        fl.index === 0
        || fl.plan_verified !== false
        || Boolean(fl.footprint_polygon?.length)
        || geometry.openings.some((o) => o.floor === fl.index)
        || (geometry.walls ?? []).some((w) => w.floor === fl.index)
        || geometry.balconies.some((b) => b.floor === fl.index);
      return {
        index: fl.index,
        label: `Floor ${fl.index}`,
        planVerified: hasContent,
      };
    });
  }, [homeScene, geometry]);

  const unverifiedFloors = useMemo(() => floorMeta.filter((f) => !f.planVerified), [floorMeta]);

  const activeDesign = homeScene?.elevation_design ?? design;

  const syncShadowCamera = (s: SceneState) => {
    const r = Math.max(12, s.span * 0.9);
    s.sun.position.set(
      s.center.x + Math.max(14, s.span),
      Math.max(22, s.span * 1.45),
      s.center.z + Math.max(16, s.span * 1.15),
    );
    s.sun.target.position.copy(s.center);
    s.sun.target.updateMatrixWorld();
    s.sun.shadow.camera.left = -r;
    s.sun.shadow.camera.right = r;
    s.sun.shadow.camera.top = r;
    s.sun.shadow.camera.bottom = -r;
    s.sun.shadow.camera.near = 1;
    s.sun.shadow.camera.far = Math.max(80, s.span * 4);
    s.sun.shadow.camera.updateProjectionMatrix();
    const cast = showShadows && !night;
    s.sun.castShadow = cast;
    s.renderer.shadowMap.enabled = cast;
    s.renderer.shadowMap.needsUpdate = true;
  };

  const buildCurrentScene = (s: SceneState) => {
    s.dispose?.();
    s.root.clear();
    s.lights.clear();
    const built = homeScene
      ? buildHomeThreeScene(homeScene, geometry, activeDesign, lookupRef, { hiddenFloors: effectiveHiddenFloors, night })
      : buildThreeScene(geometry, activeDesign, lookupRef, { hiddenFloors: effectiveHiddenFloors, night });
    built.structureGroup.visible = showStructure;
    built.decorationGroup.visible = viewMode === "outside" && showFacadeToggle && showFacade;
    if (viewMode === "inside") {
      built.structureGroup.traverse((obj) => {
        if (obj.name === "Roof" || obj.userData?.role === "roof" || obj.userData?.role === "parapet") {
          obj.visible = false;
        }
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && (obj.userData?.facade === "front" || obj.name.toLowerCase().includes("front"))) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((mat) => {
            if (mat && "opacity" in mat) {
              mat.transparent = true;
              mat.opacity = 0.14;
              mat.depthWrite = false;
              mat.needsUpdate = true;
            }
          });
        }
      });
    }
    s.root.add(built.group);
    let disposeInterior: (() => void) | null = null;
    if (viewMode === "inside" && interiorDesign) {
      const interiorBuilt = buildInteriorSubgroup(geometry, interiorDesign, interiorLookupRef, {
        night,
        visibleFloorMax: interiorFloorFilter === "all" ? null : interiorFloorFilter,
      });
      s.root.add(interiorBuilt.group);
      disposeInterior = interiorBuilt.dispose;
    }
    s.built = built;
    s.dispose = () => {
      built.dispose();
      disposeInterior?.();
    };
    const b = built.model.bounds;
    s.center.set((b.min[0] + b.max[0]) / 2, (b.max[1] - b.min[1]) * 0.42, (b.min[2] + b.max[2]) / 2);
    s.span = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    orbit.current.dist = s.span * 1.9 + 4;
    s.ambient.intensity = night ? 0.14 : 0.72;
    s.sun.intensity = night ? 0.08 : 2.2;
    s.scene.background = new THREE.Color(night ? "#141a24" : "#eef0f3");
    syncShadowCamera(s);
    if (night) {
      for (const l of built.model.lights) {
        const p = new THREE.PointLight(kelvinToHex(l.colorK), l.intensity * 6, 8, 2);
        p.position.set(...l.position);
        s.lights.add(p);
      }
    }
    dirty.current = true;
  };

  // (Re)build the building when geometry, design, HomeScene, night mode, viewMode, interior, or hiddenFloors change.
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    buildCurrentScene(s);
  }, [geometry, activeDesign, homeScene, night, lookupRef, interiorLookupRef, effectiveHiddenFloors, viewMode, interiorDesign, interiorFloorFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  // Layer visibility & shadow toggles update Three.js state directly without rebuilding geometry.
  useEffect(() => {
    const s = sceneRef.current;
    if (!s?.built) return;
    s.built.structureGroup.visible = showStructure;
    s.built.decorationGroup.visible = viewMode === "outside" && showFacadeToggle && showFacade;
    syncShadowCamera(s);
    dirty.current = true;
  }, [showStructure, showFacade, showFacadeToggle, showShadows, night, viewMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    captureSnapshot: async () => {
      const s = sceneRef.current;
      const glView = glViewRef.current;
      if (!s || !glView) return null;
      const o = orbit.current;
      s.camera.position.set(
        s.center.x + o.dist * Math.sin(o.polar) * Math.sin(o.az),
        s.center.y + o.dist * Math.cos(o.polar),
        s.center.z + o.dist * Math.sin(o.polar) * Math.cos(o.az),
      );
      s.camera.lookAt(s.center);
      s.renderer.render(s.scene, s.camera);
      s.gl.endFrameEXP();
      try {
        const shot = await glView.takeSnapshotAsync({ format: "png" });
        if (!shot?.uri) return null;
        return await snapshotToDataUrl(shot.uri, "image/png");
      } catch {
        return null;
      }
    },
  }), []);

  // The responder only reads/writes these refs inside touch callbacks, never during render.
  const [pan] = useState(() => createOrbitResponder(orbit, dirty));

  function snap(v: ViewPreset) {
    const p = PRESETS.find((x) => x.v === v)!;
    orbit.current.az = p.az;
    orbit.current.polar = p.polar;
    orbit.current.dist = (sceneRef.current?.span ?? 12) * 1.9 + 4;
    setPreset(v);
    dirty.current = true;
  }

  function toggleFloor(idx: number) {
    setHiddenFloors((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]));
  }

  const frame = useRef<number | null>(null);
  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); sceneRef.current?.dispose?.(); }, []);

  function onContextCreate(gl: ExpoWebGLRenderingContext) {
    try {
      const renderer = new THREE.WebGLRenderer({ canvas: canvasFor(gl), context: gl as unknown as WebGL2RenderingContext, antialias: true });
      renderer.setPixelRatio(1);
      renderer.setSize(gl.drawingBufferWidth, gl.drawingBufferHeight, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.shadowMap.enabled = showShadows && !night;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, gl.drawingBufferWidth / gl.drawingBufferHeight, 0.1, 1000);
      const ambient = new THREE.HemisphereLight("#ffffff", "#b9b2a6", 0.72);
      const sun = new THREE.DirectionalLight("#fff4e5", 2.2);
      sun.position.set(18, 30, 22);
      sun.castShadow = showShadows && !night;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.bias = -0.0005;
      sun.shadow.normalBias = 0.02;
      const root = new THREE.Group();
      const lights = new THREE.Group();
      const ground = new THREE.Mesh(new THREE.CircleGeometry(80, 48), new THREE.MeshStandardMaterial({ color: "#d9d6cf", roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.01;
      ground.receiveShadow = true;
      scene.add(ambient, sun, sun.target, root, lights, ground);
      sceneRef.current = { renderer, scene, camera, root, lights, ambient, sun, center: new THREE.Vector3(), span: 12, gl };
      buildCurrentScene(sceneRef.current);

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
      <View style={[st.frame, { height: frameHeight }]} {...pan.panHandlers}>
        {glError ? (
          <View style={st.fallback}><Text style={{ color: colors.charcoal500, textAlign: "center" }}>3D view unavailable: {glError}</Text></View>
        ) : (
          <GLView ref={glViewRef} style={StyleSheet.absoluteFill} onContextCreate={onContextCreate} />
        )}
        {homeScene && (
          <View style={st.scenePill} pointerEvents="none">
            <Text style={st.scenePillText}>HomeScene v{homeScene.schema_version}</Text>
          </View>
        )}
      </View>

      {(interiorDesign || onViewModeChange) && (
        <View style={st.controlsRow} accessibilityRole="tablist" accessibilityLabel="Outside or Inside view">
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel="Outside exterior view"
            accessibilityState={{ selected: viewMode === "outside" }}
            onPress={() => setViewMode("outside")}
            style={[st.pill, viewMode === "outside" && st.pillOn]}
          >
            <Text style={[st.pillText, viewMode === "outside" && st.pillTextOn]}>Outside</Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel="Inside interior view"
            accessibilityState={{ selected: viewMode === "inside" }}
            onPress={() => setViewMode("inside")}
            style={[st.pill, viewMode === "inside" && st.facadeOn]}
          >
            <Text style={[st.pillText, viewMode === "inside" && st.pillTextOn]}>Inside</Text>
          </Pressable>
          {viewMode === "inside" && (geometry.floors?.length ?? 0) > 0 && (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: interiorFloorFilter === "all" }}
                onPress={() => setInteriorFloorFilter("all")}
                style={[st.pill, interiorFloorFilter === "all" && st.layerOn]}
              >
                <Text style={[st.pillText, interiorFloorFilter === "all" && st.pillTextOn]}>All Floors</Text>
              </Pressable>
              {geometry.floors.map((fl) => (
                <Pressable
                  key={`int-fl-${fl.index}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: interiorFloorFilter === fl.index }}
                  onPress={() => setInteriorFloorFilter(fl.index)}
                  style={[st.pill, interiorFloorFilter === fl.index && st.layerOn]}
                >
                  <Text style={[st.pillText, interiorFloorFilter === fl.index && st.pillTextOn]}>
                    {fl.index === 0 ? "Ground" : `F${fl.index}`}
                  </Text>
                </Pressable>
              ))}
            </>
          )}
        </View>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.rowScroll}>
        {PRESETS.map((p) => (
          <Pressable key={p.v} accessibilityRole="button" accessibilityState={{ selected: preset === p.v }} onPress={() => snap(p.v)} style={[st.pill, preset === p.v && st.pillOn]}>
            <Text style={[st.pillText, preset === p.v && st.pillTextOn]}>{p.label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <View style={st.controlsRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle Structure layer"
          accessibilityState={{ selected: showStructure }}
          onPress={() => setShowStructure((v) => !v)}
          style={[st.pill, showStructure && st.layerOn]}
        >
          <Text style={[st.pillText, showStructure && st.pillTextOn]}>Structure</Text>
        </Pressable>
        {showFacadeToggle && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Toggle Facade Design layer"
            accessibilityState={{ selected: showFacade }}
            onPress={() => setShowFacade((v) => !v)}
            style={[st.pill, showFacade && st.facadeOn]}
          >
            <Text style={[st.pillText, showFacade && st.pillTextOn]}>Facade Design</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Toggle 3D Shadows"
          accessibilityState={{ selected: showShadows }}
          onPress={() => setShowShadows((v) => !v)}
          style={[st.pill, showShadows && st.layerOn]}
        >
          <Text style={[st.pillText, showShadows && st.pillTextOn]}>Shadows</Text>
        </Pressable>
      </View>

      {(interiorDesign || onViewModeChange) && (
        <View style={st.controlsRow} accessibilityRole="tablist" accessibilityLabel="Outside or Inside view">
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel="Outside exterior view"
            accessibilityState={{ selected: viewMode === "outside" }}
            onPress={() => setViewMode("outside")}
            style={[st.pill, viewMode === "outside" && st.pillOn]}
          >
            <Text style={[st.pillText, viewMode === "outside" && st.pillTextOn]}>Outside</Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel="Inside interior view"
            accessibilityState={{ selected: viewMode === "inside" }}
            onPress={() => setViewMode("inside")}
            style={[st.pill, viewMode === "inside" && st.facadeOn]}
          >
            <Text style={[st.pillText, viewMode === "inside" && st.pillTextOn]}>Inside</Text>
          </Pressable>
          {viewMode === "inside" && (geometry.floors?.length ?? 0) > 0 && (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: interiorFloorFilter === "all" }}
                onPress={() => setInteriorFloorFilter("all")}
                style={[st.pill, interiorFloorFilter === "all" && st.layerOn]}
              >
                <Text style={[st.pillText, interiorFloorFilter === "all" && st.pillTextOn]}>All Floors</Text>
              </Pressable>
              {geometry.floors.map((fl) => (
                <Pressable
                  key={`int-fl-${fl.index}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: interiorFloorFilter === fl.index }}
                  onPress={() => setInteriorFloorFilter(fl.index)}
                  style={[st.pill, interiorFloorFilter === fl.index && st.layerOn]}
                >
                  <Text style={[st.pillText, interiorFloorFilter === fl.index && st.pillTextOn]}>
                    {fl.index === 0 ? "Ground" : `F${fl.index}`}
                  </Text>
                </Pressable>
              ))}
            </>
          )}
        </View>
      )}

      {floorMeta.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.rowScroll}>
          {floorMeta.map((fl) => {
            const visible = fl.planVerified && !hiddenFloors.includes(fl.index);
            return (
              <Pressable
                key={fl.index}
                disabled={!fl.planVerified}
                accessibilityRole="button"
                accessibilityLabel={fl.planVerified ? `${fl.label} visibility` : `${fl.label} unverified`}
                accessibilityState={{ selected: visible, disabled: !fl.planVerified }}
                onPress={() => fl.planVerified && toggleFloor(fl.index)}
                style={[st.pill, visible && st.pillOn, !fl.planVerified && st.pillDisabled]}
              >
                <Text style={[st.pillText, visible && st.pillTextOn, !fl.planVerified && st.pillTextDisabled]}>
                  {fl.planVerified ? fl.label : `${fl.label} · Unverified`}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {unverifiedFloors.length > 0 && (
        <Text style={st.unverifiedNote}>
          Plan unverified for {unverifiedFloors.map((f) => f.label).join(", ")} — omitted in 3D instead of fabricated.
        </Text>
      )}
    </View>
  );
});

const st = StyleSheet.create({
  frame: { borderRadius: 16, overflow: "hidden", backgroundColor: colors.mist, borderWidth: 1, borderColor: colors.line },
  fallback: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20 },
  scenePill: { position: "absolute", top: 10, left: 10, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.92)", paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: colors.line },
  scenePillText: { fontSize: 11, fontWeight: "600", color: colors.charcoal },
  rowScroll: { flexDirection: "row", marginTop: 10, gap: 6, paddingRight: 8 },
  controlsRow: { flexDirection: "row", flexWrap: "wrap", marginTop: 8, gap: 6 },
  pill: { minHeight: 36, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white },
  pillOn: { backgroundColor: colors.charcoal, borderColor: colors.charcoal },
  layerOn: { backgroundColor: colors.charcoal700, borderColor: colors.charcoal700 },
  facadeOn: { backgroundColor: colors.bronze, borderColor: colors.bronze },
  pillDisabled: { backgroundColor: colors.beige100, borderColor: colors.warning },
  pillText: { fontSize: 12, fontWeight: "500", color: colors.charcoal700 },
  pillTextOn: { color: colors.white },
  pillTextDisabled: { color: colors.warning },
  unverifiedNote: { marginTop: 6, fontSize: 11, color: colors.warning },
});
