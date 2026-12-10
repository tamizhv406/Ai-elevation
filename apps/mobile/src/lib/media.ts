import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useEffect, useState } from "react";
import { api } from "./api";

/** Auth headers for <Image source={{ uri, headers }}> — images are private and need the bearer token. */
export function useAuthHeaders() {
  const [h, setH] = useState<Record<string, string> | null>(null);
  useEffect(() => { api.authHeaders().then(setH).catch(() => setH({})); }, []);
  return h;
}

/** Download a private file (e.g. the PDF presentation) and open the system share sheet. */
export async function downloadAndShare(url: string, filename: string, mimeType: string) {
  await api.auth.me(); // refreshes the access token if it expired
  const headers = await api.authHeaders();
  const target = new File(Paths.cache, filename);
  if (target.exists) target.delete();
  const task = File.createDownloadTask(url, target, { headers });
  const file = await task.downloadAsync();
  if (!file) throw new Error("Download was interrupted");
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename });
  return file.uri;
}

export interface LocalFile { uri: string; name: string; type: string; size?: number }

/** Multipart upload with progress (XMLHttpRequest supports React Native's {uri, name, type} file parts). */
export async function uploadInput(projectId: string, file: LocalFile, kind: string, view: string, onProgress: (p: number) => void, frontEdge = "bottom") {
  await api.auth.me();
  const headers = await api.authHeaders();
  const body = new FormData();
  body.append("file", file as unknown as Blob);
  body.append("kind", kind);
  body.append("view", view);
  body.append("front_edge", frontEdge);
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", api.url(`/projects/${projectId}/uploads`));
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      try { reject(new Error(JSON.parse(xhr.responseText).error.message)); } catch { reject(new Error(`Upload failed (${xhr.status})`)); }
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(body);
  });
}
