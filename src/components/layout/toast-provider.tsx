"use client";

import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";

export type ToastVariant = "success" | "error" | "info";

interface ToastItem {
  id: number;
  variant: ToastVariant;
  message: string;
  href?: string;
  linkLabel?: string;
}

interface ToastApi {
  toast: (message: string, variant?: ToastVariant, link?: { href: string; label: string }) => void;
  success: (message: string, link?: { href: string; label: string }) => void;
  error: (message: string) => void;
  info: (message: string, link?: { href: string; label: string }) => void;
}

const ToastContext = createContext<ToastApi | null>(null);
let nextToastId = 1;

export function ToastProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (message: string, variant: ToastVariant = "info", link?: { href: string; label: string }) => {
      const id = nextToastId++;
      setItems((prev) => [...prev.slice(-4), { id, variant, message, href: link?.href, linkLabel: link?.label }]);
      window.setTimeout(() => dismiss(id), 4500);
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      toast: push,
      success: (message, link) => push(message, "success", link),
      error: (message) => push(message, "error"),
      info: (message, link) => push(message, "info", link),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-[80] flex w-[min(92vw,24rem)] flex-col gap-2"
      >
        {items.map((item) => {
          const Icon =
            item.variant === "success" ? CheckCircle2 : item.variant === "error" ? AlertTriangle : Info;
          const tone =
            item.variant === "success"
              ? "border-emerald-500/40 bg-popover/95 text-emerald-200"
              : item.variant === "error"
                ? "border-rose-500/45 bg-popover/95 text-rose-200"
                : "border-[#2885f1]/40 bg-popover/95 text-foreground";
          return (
            <div
              className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm shadow-[0_14px_38px_rgba(0,0,0,0.42)] backdrop-blur-md ${tone}`}
              key={item.id}
              role="status"
            >
              <Icon className="mt-0.5 shrink-0" size={16} />
              <div className="min-w-0 flex-1">
                <p className="break-words text-xs leading-relaxed text-foreground">{item.message}</p>
                {item.href && item.linkLabel && (
                  <a
                    className="mt-1 inline-block text-xs font-semibold text-[#59cbe8] hover:underline"
                    href={item.href}
                  >
                    {item.linkLabel} →
                  </a>
                )}
              </div>
              <button
                aria-label="Đóng thông báo"
                className="shrink-0 cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
                onClick={() => dismiss(item.id)}
                type="button"
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

const NOOP_TOAST: ToastApi = {
  toast: () => undefined,
  success: () => undefined,
  error: () => undefined,
  info: () => undefined,
};

export function useToast(): ToastApi {
  return useContext(ToastContext) ?? NOOP_TOAST;
}
