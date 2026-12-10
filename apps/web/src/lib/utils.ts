export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

export function errorMessage(e: unknown, fallback = "Something went wrong"): string {
  if (e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string") {
    return (e as { message: string }).message || fallback;
  }
  return fallback;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Download an authenticated URL (same-origin cookie session). */
export async function downloadUrl(url: string, filename: string) {
  const res = await fetch(url, { credentials: "same-origin", headers: { "X-Requested-With": "aes-web" } });
  if (!res.ok) {
    let msg = "Download failed";
    try {
      msg = (await res.json())?.error?.message ?? msg;
    } catch {}
    throw new Error(msg);
  }
  downloadBlob(await res.blob(), filename);
}
