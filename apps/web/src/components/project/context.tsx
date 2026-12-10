"use client";

import type { Material, Project } from "@aes/shared";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";

interface ProjectCtx {
  project: Project;
  reload: () => Promise<void>;
  canEdit: boolean;
}

const Ctx = createContext<ProjectCtx | null>(null);
export const ProjectProvider = Ctx.Provider;

export function useProject(): ProjectCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useProject must be used inside a project route");
  return v;
}

let materialsPromise: Promise<Material[]> | null = null;
/** Material library, cached for the session. */
export function useMaterials(): Material[] | undefined {
  const [m, setM] = useState<Material[]>();
  useEffect(() => {
    materialsPromise ??= api.materials.list().catch((e) => {
      materialsPromise = null;
      throw e;
    });
    materialsPromise.then(setM).catch(() => setM([]));
  }, []);
  return m;
}

export function ProjectSection({ children }: { children: ReactNode }) {
  return <div className="mt-6">{children}</div>;
}
