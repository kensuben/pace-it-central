"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

import { type ApiError, apiRequest } from "./api";

export const inputClass =
  "h-10 w-full min-w-0 rounded-lg border border-input bg-[#0c1522] px-3 text-sm text-foreground placeholder:text-muted-foreground/75 outline-none transition-colors focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:opacity-50";
export const textareaClass = cn(inputClass, "h-auto min-h-24 py-2");
export const linkClass = "font-medium text-[#59cbe8] underline-offset-4 hover:underline";

export function PageHeader({ title, eyebrow, description, back, children }: {
  title: React.ReactNode;
  eyebrow?: string;
  description?: React.ReactNode;
  back?: { href: string; label: string };
  children?: React.ReactNode;
}) {
  return (
    <div className="relative flex flex-wrap items-end justify-between gap-4 pb-5">
      <div className="min-w-0">
        {back && <Link className={cn(linkClass, "text-xs")} href={back.href}>← {back.label}</Link>}
        {eyebrow && (
          <p className="mt-1 inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#59cbe8]">
            <span aria-hidden="true" className="h-px w-4 bg-[#59cbe8]/70" />
            {eyebrow}
          </p>
        )}
        <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-foreground break-words sm:text-3xl">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-[#2885f1]/45 via-border to-transparent"
      />
    </div>
  );
}

export type KpiTone = "blue" | "cyan" | "emerald" | "amber" | "rose";

const KPI_ACCENTS: Record<KpiTone, { bar: string; icon: string; glow: string }> = {
  blue: {
    bar: "from-[#2885f1] via-[#59cbe8]/45 to-transparent",
    icon: "border-[#2885f1]/30 bg-[#0047af]/30 text-[#7cc2ff]",
    glow: "bg-[#2885f1]/10",
  },
  cyan: {
    bar: "from-[#59cbe8] via-[#2885f1]/40 to-transparent",
    icon: "border-[#59cbe8]/30 bg-[#59cbe8]/15 text-[#6ce0ff]",
    glow: "bg-[#59cbe8]/10",
  },
  emerald: {
    bar: "from-emerald-400 via-emerald-400/35 to-transparent",
    icon: "border-emerald-400/30 bg-emerald-500/15 text-emerald-300",
    glow: "bg-emerald-400/10",
  },
  amber: {
    bar: "from-[#fecd42] via-[#f99a18]/35 to-transparent",
    icon: "border-[#fecd42]/30 bg-[#fecd42]/12 text-[#fecd42]",
    glow: "bg-[#fecd42]/8",
  },
  rose: {
    bar: "from-rose-400 via-rose-400/35 to-transparent",
    icon: "border-rose-400/30 bg-rose-500/15 text-rose-300",
    glow: "bg-rose-400/10",
  },
};

function kpiGridClass(count: number): string {
  if (count <= 2) return "grid grid-cols-1 gap-3 sm:grid-cols-2";
  if (count === 3) return "grid grid-cols-1 gap-3 sm:grid-cols-3";
  if (count === 4) return "grid grid-cols-2 gap-3 lg:grid-cols-4";
  return "grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5";
}

export function KpiStrip({ items }: {
  items: { label: string; value: number | string | undefined; hint?: string; icon?: React.ReactNode; tone?: KpiTone }[];
}) {
  return (
    <div className={kpiGridClass(items.length)}>
      {items.map((item) => {
        const accent = KPI_ACCENTS[item.tone ?? "blue"];
        return (
          <Card
            className="group relative gap-1 overflow-hidden py-4 transition-colors duration-150 hover:border-[#2885f1]/45 sm:gap-1 sm:py-4"
            key={item.label}
          >
            <span aria-hidden="true" className={cn("absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r", accent.bar)} />
            <span aria-hidden="true" className={cn("pointer-events-none absolute -right-8 -top-8 size-24 rounded-full blur-2xl opacity-70", accent.glow)} />
            <CardContent className="relative flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{item.label}</p>
                <p
                  className={cn(
                    "mt-1.5 truncate font-display font-semibold tabular-nums text-foreground",
                    typeof item.value === "string" && item.value.length > 8 ? "text-xl" : "text-3xl",
                  )}
                >
                  {item.value ?? "—"}
                </p>
                {item.hint && <p className="mt-0.5 text-xs text-muted-foreground">{item.hint}</p>}
              </div>
              {item.icon && (
                <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg border transition-transform duration-150 group-hover:scale-105", accent.icon)}>
                  {item.icon}
                </span>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-2" role="status">
      {Array.from({ length: rows }, (_, index) => <div className="h-10 animate-pulse rounded-lg bg-muted" key={index} />)}
    </div>
  );
}

export function ErrorNotice({ error, onRetry }: { error: ApiError | string; onRetry?: () => void }) {
  const message = typeof error === "string" ? error : error.message;
  const status = typeof error === "string" ? undefined : error.status;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/50 bg-destructive/10 p-4 text-sm" role="alert">
      <span>{status === 403 ? `Access denied: ${message}` : message}</span>
      {status === 401 && <Link className={linkClass} href="/login">Sign in again</Link>}
      {onRetry && <Button onClick={onRetry} size="sm" type="button" variant="outline">Retry</Button>}
    </div>
  );
}

export function EmptyState({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center">
      <p className="font-semibold">{title}</p>
      {description && <p className="max-w-lg text-sm text-muted-foreground">{description}</p>}
      {children && <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

export function ReadOnlyNotice() {
  return <p className="rounded-xl border bg-muted/40 px-4 py-2 text-sm text-muted-foreground">Read-only access: your role cannot change these records.</p>;
}

export function DataTable({ headers, children }: { headers: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-gradient-to-b from-[#132033]/90 to-[#0f1928]/95 shadow-[0_6px_24px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.04)]">
      <table className="w-full min-w-[48rem] text-left text-sm [&_td]:px-3.5 [&_td]:py-3 [&_td]:align-middle [&_th]:px-3.5 [&_th]:py-3">
        <thead className="border-b border-border bg-[#0c1522]/95 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
          <tr>{headers.map((header, index) => <th key={`${header}-${index}`} scope="col">{header}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">{children}</tbody>
      </table>
    </div>
  );
}

export function Pager({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
      <span>{total} record{total === 1 ? "" : "s"} · page {page} of {pages}</span>
      <div className="flex gap-2">
        <Button disabled={page <= 1} onClick={() => onChange(page - 1)} size="sm" type="button" variant="outline">Previous</Button>
        <Button disabled={page >= pages} onClick={() => onChange(page + 1)} size="sm" type="button" variant="outline">Next</Button>
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, active, onChange }: {
  tabs: readonly { id: T; label: string; icon?: React.ReactNode; count?: number }[];
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div
      className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-border bg-[#0c1522]/90 p-1 shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]"
      role="tablist"
    >
      {tabs.map((tab) => {
        const isActive = active === tab.id;
        return (
          <button
            aria-selected={isActive}
            className={cn(
              "inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-4 text-sm font-medium whitespace-nowrap transition-all duration-150",
              isActive
                ? "bg-gradient-to-b from-[#2885f1] to-[#1d6fd6] text-white shadow-[0_2px_10px_rgba(40,133,241,0.35),inset_0_1px_0_rgba(255,255,255,0.22)]"
                : "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
            )}
            key={tab.id}
            onClick={() => onChange(tab.id)}
            role="tab"
            type="button"
          >
            {tab.icon && <span className={cn("shrink-0", isActive ? "text-white" : "opacity-75")}>{tab.icon}</span>}
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none",
                  isActive ? "bg-white/20 text-white" : "bg-white/[0.07] text-muted-foreground",
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={cn("grid content-start gap-1.5 text-sm font-medium", wide && "sm:col-span-2")}>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Modal({ title, size = "default", onClose, children }: { title: string; size?: "default" | "wide"; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog aria-labelledby={titleId} className={cn("m-auto max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-popover p-0 text-popover-foreground shadow-[0_28px_80px_rgba(0,0,0,0.65)] backdrop:bg-black/75 backdrop:backdrop-blur-xs open:animate-in open:fade-in-0 open:zoom-in-95 open:duration-150", size === "wide" ? "w-[min(95vw,60rem)]" : "w-[min(95vw,44rem)]")} onCancel={(event) => { event.preventDefault(); onClose(); }} ref={ref}>
      <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-3.5">
        <h2 className="font-display text-lg font-semibold tracking-tight" id={titleId}>{title}</h2>
        <Button aria-label="Close" onClick={onClose} size="icon" type="button" variant="ghost"><X size={18} /></Button>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}

/** Modal form that saves through the API and reports server errors inline. */
export function FormModal({ title, onClose, onSaved, save, children }: {
  title: string;
  onClose: () => void;
  onSaved: () => void;
  save: () => { url: string; method: "POST" | "PATCH"; body: unknown };
  children: React.ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    try {
      const { url, ...init } = save();
      await apiRequest(url, init);
      onSaved();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose} title={title}>
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-4 sm:grid-cols-2">{children}</div>
        {error && <ErrorNotice error={error} />}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} type="button" variant="outline">Cancel</Button>
          <Button disabled={saving} type="submit">{saving ? "Saving…" : "Save"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Controlled string fields for one form. */
export function useFields<T extends Record<string, string>>(initial: () => T) {
  const [values, setValues] = useState<T>(initial);
  const bind = (name: keyof T & string) => ({
    name,
    value: values[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      const { value } = event.target;
      setValues((current) => ({ ...current, [name]: value }));
    },
  });
  return { values, bind };
}

export function Select({ options, empty, className, ...props }: React.ComponentProps<"select"> & {
  options: readonly { value: string; label: string }[];
  empty?: string;
}) {
  // A saved reference can be missing from a capped option list; keep it selected instead of silently clearing it.
  const current = typeof props.value === "string" ? props.value : "";
  const missing = current !== "" && !options.some((option) => option.value === current);
  return (
    <select className={cn(inputClass, className)} {...props}>
      {empty !== undefined && <option value="">{empty}</option>}
      {missing && <option value={current}>Current selection</option>}
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}
