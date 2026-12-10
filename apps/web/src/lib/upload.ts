"use client";

import type { BuildingInput, InputKind } from "@aes/shared";

/** Multipart upload with progress reporting (fetch has no upload progress events). */
export function uploadWithProgress(projectId: string, file: File, kind: InputKind, view: string, onProgress: (p: number) => void, frontEdge = "bottom", pageNumber = 1): Promise<BuildingInput> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/projects/${projectId}/uploads`);
    xhr.setRequestHeader("X-Requested-With", "aes-web");
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data: unknown;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as BuildingInput);
      else reject(new Error((data as { error?: { message?: string } })?.error?.message ?? `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    const fd = new FormData();
    fd.append("file", file, file.name);
    fd.append("kind", kind);
    fd.append("view", view);
    fd.append("front_edge", frontEdge);
    fd.append("page_number", String(pageNumber));
    xhr.send(fd);
  });
}
