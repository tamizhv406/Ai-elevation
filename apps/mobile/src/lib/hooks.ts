import { useFocusEffect } from "expo-router";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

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
