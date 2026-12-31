"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const TICK_MS = 200;

export function useElapsed() {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [running, setRunning] = useState(false);
  const startedAtRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTimer = useCallback(() => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const start = useCallback(() => {
    clearTimer();
    const now = performance.now();
    startedAtRef.current = now;
    elapsedRef.current = 0;
    setElapsedMs(0);
    setRunning(true);
    intervalRef.current = setInterval(() => {
      if (startedAtRef.current === null) return;
      const next = Math.max(0, performance.now() - startedAtRef.current);
      elapsedRef.current = next;
      setElapsedMs(next);
    }, TICK_MS);
  }, [clearTimer]);

  const stop = useCallback((): number => {
    clearTimer();
    const finalMs =
      startedAtRef.current === null
        ? elapsedRef.current
        : Math.max(0, performance.now() - startedAtRef.current);
    startedAtRef.current = null;
    elapsedRef.current = finalMs;
    setElapsedMs(finalMs);
    setRunning(false);
    return finalMs;
  }, [clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  return { elapsedMs, running, start, stop };
}
