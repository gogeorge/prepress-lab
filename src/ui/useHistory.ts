import { useCallback, useRef, useState } from "react";

interface History<T> { past: T[]; future: T[] }
const LIMIT = 100;
/** Typing without a longer pause than this is undone in one step. */
const PAUSE_MS = 900;

/** Undo and redo for a document that is replaced on every change. */
export function useHistory<T>() {
  const ref = useRef<History<T>>({ past: [], future: [] });
  const last = useRef<{ at: number; field: string | undefined }>({ at: 0, field: undefined });
  const [can, setCan] = useState({ undo: false, redo: false });
  const show = () => setCan({ undo: ref.current.past.length > 0, redo: ref.current.future.length > 0 });

  /** `typedIn` names the field being typed in; anything else is always its own step. */
  const record = useCallback((before: T, typedIn: string | undefined) => {
    const now = Date.now();
    const h = ref.current;
    const goesOn = typedIn !== undefined && typedIn === last.current.field && now - last.current.at < PAUSE_MS;
    if (!goesOn) h.past = [...h.past.slice(1 - LIMIT), before];
    last.current = { at: now, field: typedIn };
    h.future = [];
    show();
  }, []);
  const step = useCallback((from: "past" | "future", current: T): T | undefined => {
    const h = ref.current;
    const to = from === "past" ? "future" : "past";
    const next = h[from].at(-1);
    if (next === undefined) return undefined;
    h[from] = h[from].slice(0, -1);
    h[to] = [...h[to], current];
    last.current = { at: 0, field: undefined };
    show();
    return next;
  }, []);
  return { can, record, step };
}
