"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface AsyncState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (fn: T | ((prev: T | undefined) => T)) => void;
}

const depsChanged = (a: unknown[], b: unknown[]) => a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));

/** Keep a ref pointing at the latest value without writing to it during render. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** Fetch data on mount / when deps change, with loading and error state. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setDataState] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(true);
  const [prevDeps, setPrevDeps] = useState(deps);
  const seq = useRef(0);
  const fnRef = useLatest(fn);

  // Deps changed: show the loading state in the same render (no extra effect pass).
  if (depsChanged(prevDeps, deps)) {
    setPrevDeps(deps);
    setLoading(true);
  }

  /** Start a request; state is only updated once it settles. */
  const run = useCallback(() => {
    const id = ++seq.current;
    return fnRef.current().then(
      (d) => {
        if (id !== seq.current) return;
        setDataState(d);
        setError(undefined);
        setLoading(false);
      },
      (e: unknown) => {
        if (id !== seq.current) return;
        setError(e as Error);
        setLoading(false);
      },
    );
  }, [fnRef]);

  const reload = useCallback(() => {
    setLoading(true);
    return run();
  }, [run]);

  useEffect(() => {
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const setData = useCallback((v: T | ((prev: T | undefined) => T)) => {
    setDataState((prev) => (typeof v === "function" ? (v as (p: T | undefined) => T)(prev) : v));
  }, []);

  return { data, error, loading, reload, setData };
}

/** Run `fn` every `ms` while `active`. */
export function useInterval(fn: () => void, ms: number, active = true) {
  const ref = useLatest(fn);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms, active, ref]);
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Coalesce high-frequency updates (e.g. 2D CAD pointer drags) to animation frames. */
export function useRafThrottled<T>(value: T): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = requestAnimationFrame(() => setV(value));
    return () => cancelAnimationFrame(id);
  }, [value]);
  return v;
}
