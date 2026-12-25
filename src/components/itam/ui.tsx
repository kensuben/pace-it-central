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

export function PageHeader({ title, description, back, children }: {
  title: React.ReactNode;
  description?: React.ReactNode;
  back?: { href: string; label: string };
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
      <div className="min-w-0">
        {back && <Link className={cn(linkClass, "text-xs")} href={back.href}>← {back.label}</Link>}
        <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-foreground break-words sm:text-3xl">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function KpiStrip({ items }: { items: { label: string; value: number | undefined; hint?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      {items.map((item) => (
        <Card className="relative gap-1 overflow-hidden py-4 sm:gap-1 sm:py-4" key={item.label}>
          <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#2885f1]/70 via-[#59cbe8]/40 to-transparent" />
          <CardContent>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{item.label}</p>
            <p className="mt-1.5 font-display text-3xl font-semibold tabular-nums text-foreground">{item.value ?? "—"}</p>
            {item.hint && <p className="mt-0.5 text-xs text-muted-foreground">{item.hint}</p>}
          </CardContent>
        </Card>
      ))}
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
    <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.3)]">
      <table className="w-full min-w-[48rem] text-left text-sm [&_td]:px-3.5 [&_td]:py-3 [&_td]:align-top [&_th]:px-3.5 [&_th]:py-2.5">
        <thead className="border-b border-border bg-[#0e1726] text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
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

export function Tabs<T extends string>({ tabs, active, onChange }: { tabs: readonly { id: T; label: string }[]; active: T; onChange: (id: T) => void }) {
  return (
    <div className="flex gap-1 rounded-xl border border-border bg-[#0e1726] p-1" role="tablist">
      {tabs.map((tab) => (
        <button aria-selected={active === tab.id} className={cn("h-9 flex-1 cursor-pointer rounded-lg px-4 text-sm font-medium transition-colors", active === tab.id ? "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]" : "text-muted-foreground hover:bg-white/[0.04] hover:text-foreground")} key={tab.id} onClick={() => onChange(tab.id)} role="tab" type="button">{tab.label}</button>
      ))}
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

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog aria-labelledby={titleId} className="m-auto max-h-[90vh] w-[min(95vw,44rem)] overflow-y-auto rounded-xl border border-border bg-popover p-0 text-popover-foreground shadow-[0_28px_80px_rgba(0,0,0,0.65)] backdrop:bg-black/75 backdrop:backdrop-blur-xs" onCancel={(event) => { event.preventDefault(); onClose(); }} ref={ref}>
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
