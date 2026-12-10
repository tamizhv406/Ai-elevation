"use client";

import dynamic from "next/dynamic";
import { Spinner } from "@/components/ui";

export const LazyViewer = dynamic(() => import("./building-viewer").then((m) => m.BuildingViewer), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-mist">
      <Spinner label="Loading 3D viewer" />
    </div>
  ),
});

export const LazyImportedModelViewer = dynamic(() => import("./imported-model-viewer").then((m) => m.ImportedModelViewer), {
  ssr: false,
  loading: () => (
    <div className="flex h-[58vh] min-h-[360px] w-full items-center justify-center rounded-xl border border-line bg-mist">
      <Spinner label="Loading 3D model viewer" />
    </div>
  ),
});
