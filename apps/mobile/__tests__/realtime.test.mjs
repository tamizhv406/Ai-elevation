import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSseLines, subscribeSseStream } from "../src/lib/realtime.ts";

describe("mobile realtime SSE parser and stream subscriber", () => {
  it("parses multi-event SSE chunks, comments, ids, and trailing incomplete frames", () => {
    const chunk1 = [
      ": keepalive",
      "",
      "event: notification",
      "id: n-1",
      'data: {"unread_count":3}',
      "",
      "data: line one",
      "data: line two",
      "",
      "event: job_update",
      'data: {"id":"j1"',
    ].join("\n");

    const first = parseSseLines(chunk1);
    assert.equal(first.events.length, 2);
    assert.deepEqual(first.events[0], {
      event: "notification",
      id: "n-1",
      data: '{"unread_count":3}',
    });
    assert.deepEqual(first.events[1], {
      event: "message",
      data: "line one\nline two",
    });
    assert.equal(first.rest, 'event: job_update\ndata: {"id":"j1"');

    const second = parseSseLines(first.rest + ',"status":"running"}\n\n');
    assert.equal(second.events.length, 1);
    assert.deepEqual(second.events[0], {
      event: "job_update",
      data: '{"id":"j1","status":"running"}',
    });
    assert.equal(second.rest, "");
  });

  it("handles CRLF line endings cleanly", () => {
    const res = parseSseLines('event: ping\r\ndata: {"ok":true}\r\n\r\n');
    assert.equal(res.events.length, 1);
    assert.equal(res.events[0].event, "ping");
    assert.equal(res.events[0].data, '{"ok":true}');
  });

  it("streams SSE events via fetchImpl with auth headers and cleans up on unsubscribe", async () => {
    const enc = new TextEncoder();
    const received = [];
    const statuses = [];

    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(enc.encode('event: notification\ndata: {"unread_count":4}\n\n'));
      },
    });

    let seenAuth = "";
    const mockFetch = async (_input, init) => {
      const headers = init?.headers ?? {};
      seenAuth = headers.Authorization ?? "";
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };

    const stop = subscribeSseStream({
      url: "https://example.test/api/realtime/notifications/stream",
      getHeaders: async () => ({ Authorization: "Bearer tok-123" }),
      onEvent: (evt) => received.push(evt),
      onStatusChange: (c) => statuses.push(c),
      fetchImpl: mockFetch,
    });

    await new Promise((r) => setTimeout(r, 30));
    stop();

    assert.equal(seenAuth, "Bearer tok-123");
    assert.equal(received.length, 1);
    assert.equal(received[0].event, "notification");
    assert.equal(received[0].data, '{"unread_count":4}');
    assert.ok(statuses.includes(true));
  });

  it("invokes onFallback cleanly when server returns 404 or no readable stream", async () => {
    let fallbackErr = null;
    const stop = subscribeSseStream({
      url: "https://example.test/api/realtime/jobs/stream",
      onEvent: () => {},
      onFallback: (err) => {
        fallbackErr = err;
      },
      fetchImpl: async () => new Response("Not found", { status: 404 }),
    });

    await new Promise((r) => setTimeout(r, 20));
    stop();
    assert.ok(fallbackErr instanceof Error);
    assert.match(fallbackErr.message, /404/);
  });
});
