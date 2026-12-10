"use client";
/* eslint-disable react-hooks/immutability -- three.js cameras/controls are imperative, mutable objects. */

import { OrbitControls, OrthographicCamera, PerspectiveCamera } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { Eye, Grid3x3, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { ErrorState, IconButton, Notice, Spinner } from "@/components/ui";
import { useAsync } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { parseImportedModel, type LoadedModel } from "./model-loader";
import { cameraPose, CanvasErrorBoundary, Dimension, type ViewPreset } from "./viewer-shared";

const VIEWS: { v: ViewPreset; label: string }[] = [
  { v: "perspective", label: "3D" },
  { v: "front", label: "Front" },
  { v: "back", label: "Back" },
  { v: "left", label: "Left" },
  { v: "right", label: "Right" },
  { v: "top", label: "Top" },
];

function ImportedScene({
  model,
  view,
  ortho,
  showDimensions,
  resetTick,
}: {
  model: LoadedModel;
  view: ViewPreset;
  ortho: boolean;
  showDimensions: boolean;
  resetTick: number;
}) {
  const { camera, size: viewport } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);
  const { size, center } = model;

  useEffect(() => {
    const pose = cameraPose(view, size, center);
    camera.position.copy(pose.position);
    camera.up.set(0, 1, 0);
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const oc = camera as THREE.OrthographicCamera;
      const span = Math.max(size.x, size.y, size.z) * 1.35 + 2;
      oc.zoom = Math.min(viewport.width, viewport.height) / span;
      oc.updateProjectionMatrix();
    }
    controls.current?.target.copy(pose.target);
    camera.lookAt(pose.target);
    controls.current?.update();
  }, [view, ortho, resetTick, camera, size, center, viewport.width, viewport.height]);

  const W = size.x / 2;
  const D = size.z / 2;
  const H = size.y;
  const span = Math.max(size.x, size.y, size.z);
  const shadowSpan = Math.max(size.x, size.z) * 1.2 + 6;

  return (
    <>
      <color attach="background" args={["#eef0f2"]} />
      <hemisphereLight args={["#ffffff", "#d8c7ae", 0.7]} />
      <directionalLight
        position={[span + 10, span * 1.5 + 10, span + 10]}
        intensity={1.9}
        color="#fff6ea"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-shadowSpan}
        shadow-camera-right={shadowSpan}
        shadow-camera-top={shadowSpan}
        shadow-camera-bottom={-shadowSpan}
      />
      <primitive object={model.group} />
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.002, 0]} receiveShadow>
        <circleGeometry args={[Math.max(40, shadowSpan * 3), 48]} />
        <meshStandardMaterial color="#e5e3dc" roughness={1} />
      </mesh>
      {showDimensions && (
        <group>
          <Dimension from={[-W, 0.02, D]} to={[W, 0.02, D]} label={`${size.x.toFixed(2)} m`} offset={[0, 0, Math.max(0.8, span * 0.1)]} />
          <Dimension from={[W, 0.02, D]} to={[W, 0.02, -D]} label={`${size.z.toFixed(2)} m`} offset={[Math.max(0.8, span * 0.1), 0, 0]} />
          <Dimension from={[-W, 0, D]} to={[-W, H, D]} label={`${size.y.toFixed(2)} m`} offset={[-Math.max(0.8, span * 0.1), 0, 0]} />
        </group>
      )}
      <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.12} maxPolarAngle={Math.PI / 2 - 0.02} minDistance={1.5} maxDistance={250} />
    </>
  );
}

export function ImportedModelViewer({ url, format }: { url: string; format: string }) {
  const [view, setView] = useState<ViewPreset>("perspective");
  const [ortho, setOrtho] = useState(false);
  const [showDims, setShowDims] = useState(true);
  const [resetTick, setResetTick] = useState(0);

  const { data: model, error, loading, reload } = useAsync(async () => {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new Error(`Could not fetch 3D model (${res.status})`);
    const buf = await res.arrayBuffer();
    return parseImportedModel(format, buf);
  }, [url, format]);

  useEffect(() => () => model?.dispose(), [model]);

  return (
    <div className="space-y-3">
      {model?.unitNote && <Notice tone="info">{model.unitNote}</Notice>}
      <div className="relative h-[58vh] min-h-[360px] overflow-hidden rounded-xl border border-line bg-mist">
        {loading ? (
          <div className="flex h-full w-full items-center justify-center">
            <Spinner label="Loading 3D model" />
          </div>
        ) : error || !model ? (
          <div className="flex h-full w-full items-center justify-center p-4">
            <ErrorState error={error ?? new Error("Could not load 3D model")} onRetry={() => void reload()} />
          </div>
        ) : (
          <CanvasErrorBoundary onRetry={() => void reload()}>
            <Canvas shadows dpr={[1, 2]} gl={{ antialias: true }} aria-label="Imported 3D model preview">
              {ortho ? (
                <OrthographicCamera makeDefault position={[20, 15, 20]} zoom={20} near={-500} far={1000} />
              ) : (
                <PerspectiveCamera makeDefault position={[20, 15, 20]} fov={40} near={0.1} far={1000} />
              )}
              <ImportedScene key={ortho ? "o" : "p"} model={model} view={view} ortho={ortho} showDimensions={showDims} resetTick={resetTick} />
            </Canvas>
            <div className="absolute left-3 top-3 flex flex-wrap gap-1 rounded-xl border border-line bg-white/95 p-1 shadow-sm backdrop-blur">
              {VIEWS.map((x) => (
                <button
                  key={x.v}
                  type="button"
                  aria-pressed={view === x.v}
                  onClick={() => setView(x.v)}
                  className={cn("rounded-lg px-2.5 py-1.5 text-xs font-medium", view === x.v ? "bg-charcoal text-white" : "text-charcoal-500 hover:bg-mist")}
                >
                  {x.label}
                </button>
              ))}
            </div>
            <div className="absolute right-3 top-3 flex gap-1 rounded-xl border border-line bg-white/95 p-1 shadow-sm backdrop-blur">
              <IconButton label={ortho ? "Perspective projection" : "Orthographic projection"} onClick={() => setOrtho(!ortho)} className={cn("size-8", ortho && "bg-mist text-charcoal")}>
                <Grid3x3 className="size-4" />
              </IconButton>
              <IconButton label="Toggle dimensions" onClick={() => setShowDims(!showDims)} className={cn("size-8", showDims && "bg-mist text-charcoal")}>
                <Eye className="size-4" />
              </IconButton>
              <IconButton label="Reset camera" onClick={() => { setView("perspective"); setResetTick((n) => n + 1); }} className="size-8">
                <RotateCcw className="size-4" />
              </IconButton>
            </div>
          </CanvasErrorBoundary>
        )}
      </div>
      {model && (
        <p className="text-xs text-charcoal-500">
          Bounding box: {model.size.x.toFixed(2)} × {model.size.z.toFixed(2)} × {model.size.y.toFixed(2)} m (W × D × H) · {model.meshCount} mesh{model.meshCount === 1 ? "" : "es"}.
        </p>
      )}
    </div>
  );
}
