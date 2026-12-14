import { ApiClient, type TokenStore } from "@aes/shared";
import * as SecureStore from "expo-secure-store";

const ACCESS = "aes.access";
const REFRESH = "aes.refresh";

/** Tokens live in the platform keychain / keystore, never in plain storage. */
export const tokens: TokenStore = {
  getAccess: () => SecureStore.getItemAsync(ACCESS),
  getRefresh: () => SecureStore.getItemAsync(REFRESH),
  set: async (access, refresh) => {
    await SecureStore.setItemAsync(ACCESS, access);
    await SecureStore.setItemAsync(REFRESH, refresh);
  },
  clear: async () => {
    await SecureStore.deleteItemAsync(ACCESS);
    await SecureStore.deleteItemAsync(REFRESH);
  },
};

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/+$/, "");

let onSignedOut: (() => void) | null = null;
export const setSignedOutHandler = (fn: () => void) => { onSignedOut = fn; };

export const api = new ApiClient({
  baseUrl: API_URL,
  mode: "bearer",
  tokens,
  onUnauthorized: () => onSignedOut?.(),
});

export function realtimeNotificationsStreamUrl(): string {
  return api.url("/realtime/notifications/stream");
}

export function realtimeJobsStreamUrl(projectId?: string, jobId?: string): string {
  return api.url("/realtime/jobs/stream", {
    ...(projectId ? { project_id: projectId } : {}),
    ...(jobId ? { job_id: jobId } : {}),
  });
}

export function errorMessage(e: unknown, fallback = "Something went wrong"): string {
  if (e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string") return (e as { message: string }).message;
  return fallback;
}
