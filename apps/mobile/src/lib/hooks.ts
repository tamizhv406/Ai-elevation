import type { GenerationJob } from "@aes/shared";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { API_URL, api, realtimeJobsStreamUrl, realtimeNotificationsStreamUrl } from "./api";
import { subscribeSseStream, type SseEvent } from "./realtime";

/** Load data whenever the screen gains focus (and on demand), with loading/error state. */
export function useFocusData<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const fnRef = useRef(fn);
  useLayoutEffect(() => { fnRef.current = fn; });
  const seq = useRef(0);

  const run = useCallback((pull: boolean) => {
    const id = ++seq.current;
    if (pull) setRefreshing(true);
    return fnRef.current().then(
      (d) => { if (id === seq.current) { setData(d); setError(undefined); } },
      (e: unknown) => { if (id === seq.current) setError(e as Error); },
    ).finally(() => { if (id === seq.current) { setLoading(false); setRefreshing(false); } });
  }, []);

  const key = JSON.stringify(deps);
  // `key` re-subscribes the focus effect when the caller's deps change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useFocusEffect(useCallback(() => { void run(false); }, [run, key]));
  return { data, error, loading, refreshing, reload: () => run(false), pullToRefresh: () => run(true), setData };
}

export interface RealtimeNotificationOptions {
  enabled?: boolean;
  pollIntervalMs?: number;
  onEvent?: (evt: SseEvent) => void;
}

/**
 * Subscribe to live notification events via SSE (`/api/realtime/notifications/stream`)
 * with automatic polling fallback for unread count and resilience across network drops.
 */
export function useRealtimeNotifications({
  enabled = true,
  pollIntervalMs = 30_000,
  onEvent,
}: RealtimeNotificationOptions = {}) {
  const [rawUnreadCount, setRawUnreadCount] = useState(0);
  const [rawConnected, setRawConnected] = useState(false);
  const onEventRef = useRef(onEvent);
  useLayoutEffect(() => { onEventRef.current = onEvent; });

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const r = await api.notifications.unreadCount();
      setRawUnreadCount(r.count);
    } catch {
      // Ignore transient poll errors
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    let active = true;
    void api.notifications
      .unreadCount()
      .then((r) => {
        if (active) setRawUnreadCount(r.count);
      })
      .catch(() => {});
    const pollId = setInterval(() => {
      void refresh();
    }, pollIntervalMs);

    const unsubscribe = API_URL
      ? subscribeSseStream({
          url: realtimeNotificationsStreamUrl(),
          getHeaders: () => api.authHeaders(),
          onStatusChange: setRawConnected,
          onEvent: (evt) => {
            try {
              const payload = JSON.parse(evt.data) as { unread_count?: number; count?: number };
              if (typeof payload.unread_count === "number") {
                setRawUnreadCount(payload.unread_count);
              } else if (typeof payload.count === "number") {
                setRawUnreadCount(payload.count);
              } else {
                void refresh();
              }
            } catch {
              void refresh();
            }
            onEventRef.current?.(evt);
          },
        })
      : undefined;

    return () => {
      active = false;
      clearInterval(pollId);
      unsubscribe?.();
    };
  }, [enabled, pollIntervalMs, refresh]);

  return {
    unreadCount: enabled ? rawUnreadCount : 0,
    connected: enabled ? rawConnected : false,
    refresh,
  };
}

export interface JobStreamOptions {
  jobId: string | null;
  projectId?: string;
  onUpdate?: (job: GenerationJob) => void;
  onComplete?: (job: GenerationJob) => void;
}

const TERMINAL_JOB_STATUSES = new Set(["succeeded", "failed", "cancelled"]);

/**
 * Track an active generation/analysis job over SSE (`/api/realtime/jobs/stream`)
 * with adaptive polling fallback until the job reaches a terminal state.
 */
export function useJobStream({ jobId, projectId, onUpdate, onComplete }: JobStreamOptions) {
  const [state, setState] = useState<{
    jobId: string | null;
    job: GenerationJob | null;
    connected: boolean;
    error: string | null;
  }>({ jobId: null, job: null, connected: false, error: null });
  const doneSentRef = useRef<string | null>(null);
  const onUpdateRef = useRef(onUpdate);
  const onCompleteRef = useRef(onComplete);
  useLayoutEffect(() => {
    onUpdateRef.current = onUpdate;
    onCompleteRef.current = onComplete;
  });

  useEffect(() => {
    if (!jobId) {
      doneSentRef.current = null;
      return;
    }

    let alive = true;
    doneSentRef.current = null;

    const handleJob = (next: GenerationJob) => {
      if (!alive || next.id !== jobId) return;
      setState((prev) => ({ ...prev, jobId, job: next, error: null }));
      onUpdateRef.current?.(next);
      if (TERMINAL_JOB_STATUSES.has(next.status) && doneSentRef.current !== next.id) {
        doneSentRef.current = next.id;
        onCompleteRef.current?.(next);
      }
    };

    const pollOnce = async () => {
      try {
        const latest = await api.jobs.get(jobId);
        handleJob(latest);
        return TERMINAL_JOB_STATUSES.has(latest.status);
      } catch (err) {
        if (alive) {
          setState((prev) => ({
            ...prev,
            jobId,
            error: err instanceof Error ? err.message : "Could not check job status",
          }));
        }
        return false;
      }
    };

    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    const schedulePoll = (ms: number) => {
      if (!alive) return;
      pollTimer = setTimeout(async () => {
        const finished = await pollOnce();
        if (!finished && alive) schedulePoll(ms);
      }, ms);
    };

    void pollOnce().then((finished) => {
      if (!finished && alive) schedulePoll(1500);
    });

    const unsubscribe = API_URL
      ? subscribeSseStream({
          url: realtimeJobsStreamUrl(projectId, jobId),
          getHeaders: () => api.authHeaders(),
          onStatusChange: (connected) => {
            if (alive) setState((prev) => ({ ...prev, jobId, connected }));
          },
          onEvent: (evt) => {
            try {
              const payload = JSON.parse(evt.data) as GenerationJob & { job?: GenerationJob; jobs?: GenerationJob[] };
              if (Array.isArray(payload.jobs)) {
                const match = payload.jobs.find((j) => j.id === jobId);
                if (match) handleJob(match);
                return;
              }
              const candidate = payload.job ?? payload;
              if (candidate && candidate.id === jobId) {
                handleJob(candidate);
              }
            } catch {
              // Ignore non-JSON keepalive or unrecognized frame
            }
          },
        })
      : undefined;

    return () => {
      alive = false;
      if (pollTimer) clearTimeout(pollTimer);
      unsubscribe?.();
    };
  }, [jobId, projectId]);

  const active = jobId && state.jobId === jobId;
  return {
    job: active ? state.job : null,
    connected: active ? state.connected : false,
    error: active ? state.error : null,
  };
}
