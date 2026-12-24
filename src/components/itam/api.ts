"use client";

import { useCallback, useEffect, useState } from "react";

import type { Role } from "./format";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code = "REQUEST_FAILED") {
    super(message);
  }
}

interface Envelope<T> {
  data: T;
  meta: Record<string, unknown>;
  errors?: { code: string; message: string }[];
}

export async function apiRequest<T>(
  url: string,
  { method = "GET", body, signal }: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<Envelope<T>> {
  const response = await fetch(url, {
    method,
    signal,
    cache: "no-store",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as Envelope<T> | null;
  if (!response.ok || !payload) {
    const error = payload?.errors?.[0];
    const fallback = response.status === 403 ? "You do not have permission to do this." : "The request failed.";
    throw new ApiError(error?.message ?? fallback, response.status, error?.code);
  }
  return payload;
}

interface Result<T> {
  url: string | null;
  data?: T;
  meta: Record<string, unknown>;
  error?: ApiError;
}

/** GET resource. Previous data stays visible while a new URL or a reload is in flight. */
export function useResource<T>(url: string | null) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<Result<T>>({ url: null, meta: {} });

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    apiRequest<T>(url, { signal: controller.signal })
      .then(({ data, meta }) => setResult({ url, data, meta }))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        const error = cause instanceof ApiError ? cause : new ApiError("Could not reach the server.", 0);
        setResult({ url, meta: {}, error });
      });
    return () => controller.abort();
  }, [url, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);
  return {
    data: result.data,
    meta: result.meta,
    error: result.url === url ? result.error : undefined,
    loading: Boolean(url) && result.url !== url,
    reload,
  };
}

export interface CurrentUser { id: string; name: string; role: Role }

/** `undefined` until known; write controls stay hidden meanwhile. */
export function useUser(): CurrentUser | undefined {
  const [user, setUser] = useState<CurrentUser>();
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setUser(((await response.json()) as { user: CurrentUser }).user);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return user;
}
