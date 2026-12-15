export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  maxSteps: number;
}

export function createHistory<T>(initial: T, maxSteps = 50): HistoryState<T> {
  return { past: [], present: initial, future: [], maxSteps };
}

export function pushHistory<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  const nextPast = [...state.past, state.present];
  const trimmedPast = nextPast.length > state.maxSteps ? nextPast.slice(nextPast.length - state.maxSteps) : nextPast;
  return {
    past: trimmedPast,
    present: next,
    future: [],
    maxSteps: state.maxSteps,
  };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
    maxSteps: state.maxSteps,
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const [next, ...restFuture] = state.future;
  return {
    past: [...state.past, state.present],
    present: next,
    future: restFuture,
    maxSteps: state.maxSteps,
  };
}
