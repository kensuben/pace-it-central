"use client";

import { useCallback, useEffect, useState } from "react";

import { apiFetch, errorMessage } from "./soc-utils";

interface State<T> {
  url: string | null;
  data: T | null;
  meta: Record<string, unknown>;
  error: string | null;
  version: number;
}

/**
 * GET with abort-on-change and optional refresh. The last good data stays visible
 * while the same URL reloads; a new URL starts from empty.
 */
export function useApi<T>(url: string | null, refreshMs = 0) {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<State<T>>({
    url: null,
    data: null,
    meta: {},
    error: null,
    version: -1,
  });

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    apiFetch<T>(url, { signal: controller.signal })
      .then(({ data, meta }) =>
        setState({ url, data, meta, error: null, version }),
      )
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState((previous) => ({
          url,
          data: previous.url === url ? previous.data : null,
          meta: previous.url === url ? previous.meta : {},
          error: errorMessage(error),
          version,
        }));
      });
    return () => controller.abort();
  }, [url, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!refreshMs) return;
    const timer = setInterval(reload, refreshMs);
    return () => clearInterval(timer);
  }, [refreshMs, reload]);

  const current = state.url === url;
  return {
    data: current ? state.data : null,
    meta: current ? state.meta : {},
    error: current ? state.error : null,
    loading: url !== null && (!current || state.version !== version),
    reload,
  };
}

export interface CurrentUser {
  id: string;
  name: string;
  username: string;
  role: "ADMIN" | "SOC_ANALYST" | "IT_ENGINEER" | "VIEWER";
}

export function useCurrentUser(): CurrentUser | null {
  const [user, setUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) =>
        response.ok
          ? ((await response.json()) as { user: CurrentUser }).user
          : null,
      )
      .then(setUser)
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return user;
}

export function useDebounced<T>(value: T, delayMs = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
