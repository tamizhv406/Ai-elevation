import type { BuildingInput } from "@aes/shared";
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
export async function uploadInput(
  projectId: string,
  file: LocalFile,
  kind: string,
  view: string,
  onProgress: (p: number) => void,
  frontEdge = "bottom",
  pageNumber = 1,
): Promise<BuildingInput> {
  await api.auth.me();
  const headers = await api.authHeaders();
  const body = new FormData();
  body.append("file", file as unknown as Blob);
  body.append("kind", kind);
  body.append("view", view);
  body.append("front_edge", frontEdge);
  body.append("page_number", String(pageNumber));
  return new Promise<BuildingInput>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", api.url(`/projects/${projectId}/uploads`));
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as BuildingInput);
        } catch {
          reject(new Error("Invalid server response after upload"));
        }
        return;
      }
      try { reject(new Error(JSON.parse(xhr.responseText).error.message)); } catch { reject(new Error(`Upload failed (${xhr.status})`)); }
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(body);
  });
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Pure-JS ArrayBuffer -> base64 encoder that works identically in Hermes, Web, and Node. */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(triple >> 18) & 63];
    out += B64_CHARS[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? B64_CHARS[(triple >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64_CHARS[triple & 63] : "=";
  }
  return out;
}

/** Fetch an authenticated binary resource as an ArrayBuffer. */
export async function fetchBinaryWithAuth(url: string): Promise<ArrayBuffer> {
  const headers = await api.authHeaders();
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Could not load file (${res.status})`);
  return res.arrayBuffer();
}

/** Read a local file URI as an ArrayBuffer using expo-file-system with fetch fallback. */
export async function readLocalFileBuffer(uri: string): Promise<ArrayBuffer> {
  try {
    const file = new File(uri);
    return await file.arrayBuffer();
  } catch {
    const res = await fetch(uri);
    if (!res.ok) throw new Error("Could not read selected file");
    return res.arrayBuffer();
  }
}

/** Convert a GLView snapshot URI or Blob into a data:image/png;base64,... URL for photoreal rendering. */
export async function snapshotToDataUrl(uriOrBlob: string | Blob, mimeType = "image/png"): Promise<string> {
  if (typeof uriOrBlob === "string") {
    if (uriOrBlob.startsWith("data:")) return uriOrBlob;
    const buf = await readLocalFileBuffer(uriOrBlob);
    return `data:${mimeType};base64,${arrayBufferToBase64(buf)}`;
  }
  const buf = await uriOrBlob.arrayBuffer();
  return `data:${mimeType};base64,${arrayBufferToBase64(buf)}`;
}

/** Fetch a private image URL (e.g. saved elevation snapshot) as a base64 data URL. */
export async function fetchImageDataUrl(url: string, mimeType = "image/png"): Promise<string> {
  const buf = await fetchBinaryWithAuth(url);
  return `data:${mimeType};base64,${arrayBufferToBase64(buf)}`;
}
