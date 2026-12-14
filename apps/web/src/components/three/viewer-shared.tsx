"use client";

import { Line } from "@react-three/drei";
import { Component, useEffect, useMemo, type ReactNode } from "react";
import * as THREE from "three";
import { ErrorState } from "@/components/ui";

export type ViewPreset = "perspective" | "front" | "back" | "left" | "right" | "top";

export function cameraPose(view: ViewPreset, size: THREE.Vector3, center: THREE.Vector3) {
  const span = Math.max(size.x, size.y, size.z);
  const dist = span * 1.9 + 4;
  const c = center.clone();
  const pos = {
    perspective: new THREE.Vector3(dist * 0.62, size.y * 0.75 + 1.5, dist * 0.8),
    front: new THREE.Vector3(0, size.y / 2, dist),
    back: new THREE.Vector3(0, size.y / 2, -dist),
    left: new THREE.Vector3(-dist, size.y / 2, 0),
    right: new THREE.Vector3(dist, size.y / 2, 0),
    top: new THREE.Vector3(0, dist * 1.2, 0.001),
  }[view];
  return { position: pos.add(new THREE.Vector3(c.x, 0, c.z)), target: c };
}

/**
 * Dimension label drawn into the WebGL scene as a camera-facing sprite. Unlike drei's <Html>, it needs no
 * separate React root (which React warns about when the canvas unmounts) and it appears in PNG exports.
 */
export function TextLabel({ position, text, height = 0.42 }: { position: THREE.Vector3Tuple; text: string; height?: number }) {
  const { texture, aspect } = useMemo(() => {
    const scale = 4; // canvas pixels per CSS pixel, for crisp text
    const font = `600 ${11 * scale}px Inter, ui-sans-serif, system-ui, sans-serif`;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.font = font;
    const padX = 6 * scale;
    const w = Math.ceil(ctx.measureText(text).width + padX * 2);
    const h = 20 * scale;
    canvas.width = w;
    canvas.height = h;
    ctx.font = font;
    ctx.fillStyle = "rgba(34, 45, 61, 0.88)";
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, 4 * scale);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(text, padX, h / 2 + scale);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { texture: t, aspect: w / h };
  }, [text]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <sprite position={position} scale={[height * aspect, height, 1]} renderOrder={10}>
      <spriteMaterial map={texture} transparent depthTest={false} depthWrite={false} toneMapped={false} />
    </sprite>
  );
}

export function Dimension({ from, to, label, offset }: { from: THREE.Vector3Tuple; to: THREE.Vector3Tuple; label: string; offset: THREE.Vector3Tuple }) {
  const a: THREE.Vector3Tuple = [from[0] + offset[0], from[1] + offset[1], from[2] + offset[2]];
  const b: THREE.Vector3Tuple = [to[0] + offset[0], to[1] + offset[1], to[2] + offset[2]];
  const mid: THREE.Vector3Tuple = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  return (
    <group>
      <Line points={[from, a]} color="#A67C52" lineWidth={1} dashed dashSize={0.15} gapSize={0.1} />
      <Line points={[to, b]} color="#A67C52" lineWidth={1} dashed dashSize={0.15} gapSize={0.1} />
      <Line points={[a, b]} color="#A67C52" lineWidth={1.5} />
      <TextLabel position={mid} text={label} />
    </group>
  );
}

interface BoundaryProps {
  children: ReactNode;
  onRetry?: () => void;
  fallback?: (error: Error, retry: () => void) => ReactNode;
}
interface BoundaryState { error: Error | null }

export class CanvasErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      const retry = () => {
        this.setState({ error: null });
        this.props.onRetry?.();
      };
      if (this.props.fallback) {
        return this.props.fallback(this.state.error, retry);
      }
      return (
        <div className="flex h-full w-full items-center justify-center p-4">
          <ErrorState error={this.state.error} onRetry={retry} />
        </div>
      );
    }
    return this.props.children;
  }
}
