export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

/**
 * Parse complete SSE event frames from an accumulated text buffer.
 * Returns parsed events plus any trailing incomplete frame.
 */
export function parseSseLines(buffer: string): { events: SseEvent[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: SseEvent[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = "message";
    let id: string | undefined;
    const dataLines: string[] = [];

    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const sep = line.indexOf(":");
      const field = sep === -1 ? line : line.slice(0, sep);
      const rawVal = sep === -1 ? "" : line.slice(sep + 1);
      const val = rawVal.startsWith(" ") ? rawVal.slice(1) : rawVal;
      if (field === "event") event = val || "message";
      else if (field === "data") dataLines.push(val);
      else if (field === "id") id = val;
    }

    if (dataLines.length > 0) {
      events.push({ event, data: dataLines.join("\n"), ...(id !== undefined ? { id } : {}) });
    }
  }

  return { events, rest };
}

export interface SseSubscriptionOptions {
  url: string;
  getHeaders?: () => Promise<Record<string, string>>;
  onEvent: (evt: SseEvent) => void;
  onStatusChange?: (connected: boolean) => void;
  onFallback?: (reason: unknown) => void;
  fetchImpl?: typeof fetch;
  initialReconnectMs?: number;
  maxReconnectMs?: number;
}

/**
 * Connect to an authenticated SSE endpoint via streaming fetch.
 * Gracefully falls back when streaming bodies aren't supported (e.g. older RN runtimes)
 * or when the server returns a non-stream response.
 */
export function subscribeSseStream(opts: SseSubscriptionOptions): () => void {
  let closed = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let delay = opts.initialReconnectMs ?? 1500;
  const maxDelay = opts.maxReconnectMs ?? 15000;
  const fetchFn = opts.fetchImpl ?? fetch;

  const scheduleReconnect = () => {
    if (closed) return;
    retryTimer = setTimeout(() => {
      void connect();
    }, delay);
    delay = Math.min(delay * 1.8, maxDelay);
  };

  async function connect() {
    if (closed) return;
    controller = new AbortController();
    try {
      const headers = opts.getHeaders ? await opts.getHeaders() : {};
      const res = await fetchFn(opts.url, {
        method: "GET",
        headers: { Accept: "text/event-stream", ...headers },
        signal: controller.signal,
      });

      if (!res.ok) {
        opts.onStatusChange?.(false);
        opts.onFallback?.(new Error(`SSE HTTP ${res.status}`));
        if (res.status >= 500 || res.status === 429) scheduleReconnect();
        return;
      }

      const reader = res.body?.getReader?.();
      if (!reader) {
        opts.onStatusChange?.(false);
        opts.onFallback?.(new Error("Streaming response body not supported"));
        return;
      }

      delay = opts.initialReconnectMs ?? 1500;
      opts.onStatusChange?.(true);

      const decoder = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;
      let buf = "";

      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          buf += decoder ? decoder.decode(value, { stream: true }) : String.fromCharCode(...value);
          const parsed = parseSseLines(buf);
          buf = parsed.rest;
          for (const evt of parsed.events) {
            opts.onEvent(evt);
          }
        }
      }

      opts.onStatusChange?.(false);
      if (!closed) scheduleReconnect();
    } catch (err) {
      if (closed) return;
      opts.onStatusChange?.(false);
      opts.onFallback?.(err);
      scheduleReconnect();
    }
  }

  void connect();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    controller?.abort();
    opts.onStatusChange?.(false);
  };
}
