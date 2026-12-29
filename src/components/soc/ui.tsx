"use client";

import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Inbox,
  PlugZap,
  X,
} from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export const inputClass =
  "h-10 min-w-0 rounded-lg border border-input bg-[#0c1522] px-3 text-sm text-foreground placeholder:text-muted-foreground/75 outline-none transition-colors focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25";

export function PageHeader({
  title,
  eyebrow,
  description,
  children,
}: {
  title: string;
  eyebrow?: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="relative mb-6 flex flex-wrap items-end justify-between gap-4 pb-5">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-1 inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#59cbe8]">
            <span aria-hidden="true" className="h-px w-4 bg-[#59cbe8]/70" />
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {title}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {children && (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      )}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-[#2885f1]/45 via-border to-transparent"
      />
    </div>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>{title}</CardTitle>
          {description && (
            <p className="mt-1.5 text-xs text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {actions}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const SEVERITY_TONES: Record<string, string> = {
  critical: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  high: "border-orange-500/40 bg-orange-500/15 text-orange-300",
  medium: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  low: "border-sky-500/40 bg-sky-500/15 text-sky-300",
};

export function Badge({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: string }) {
  return (
    <Badge className={SEVERITY_TONES[severity.toLowerCase()]}>
      {severity.toUpperCase()}
    </Badge>
  );
}

const STATUS_TONES: Record<string, string> = {
  NEEDS_APPROVAL: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  PENDING: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  INVESTIGATING: "border-cyan-500/40 bg-cyan-500/15 text-cyan-300",
  OPEN: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  RESOLVED: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  APPROVED: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge className={STATUS_TONES[status]}>
      {status.replaceAll("_", " ")}
    </Badge>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <Inbox className="text-muted-foreground" size={26} />
      <p className="text-sm font-semibold">{title}</p>
      {hint && <p className="max-w-md text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Loading({ label = "Loading…", rows = 5 }: { label?: string; rows?: number }) {
  return (
    <div aria-busy="true" aria-label={label} className="space-y-2.5 py-2" role="status">
      <div className="h-8 w-full animate-pulse rounded-lg bg-muted/80" />
      {Array.from({ length: rows }, (_, idx) => (
        <div
          className="h-11 w-full animate-pulse rounded-lg bg-muted/50"
          key={idx}
          style={{ opacity: Math.max(0.35, 1 - idx * 0.12) }}
        />
      ))}
    </div>
  );
}

export function ErrorBanner({
  message,
}: {
  message: string | null | undefined;
}) {
  if (!message) return null;
  return (
    <p
      className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200"
      role="alert"
    >
      <AlertTriangle className="mt-0.5 shrink-0" size={16} />
      {message}
    </p>
  );
}

/** Shown when an integration answers `available: false`. */
export function Unavailable({ message }: { message?: string }) {
  return (
    <p
      className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200"
      role="status"
    >
      <PlugZap className="mt-0.5 shrink-0" size={16} />
      {message ?? "This integration is not configured or is unreachable."} An
      administrator can check Admin → Integrations.
    </p>
  );
}

export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = "blue",
  href,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ReactNode;
  tone?: "blue" | "cyan" | "emerald" | "amber" | "rose";
  href?: string;
}) {
  const barTone =
    tone === "rose"
      ? "from-rose-400 via-rose-400/40 to-transparent"
      : tone === "amber"
        ? "from-[#fecd42] via-[#f99a18]/40 to-transparent"
        : tone === "emerald"
          ? "from-emerald-400 via-emerald-400/40 to-transparent"
          : tone === "cyan"
            ? "from-[#59cbe8] via-[#2885f1]/40 to-transparent"
            : "from-[#2885f1] via-[#59cbe8]/45 to-transparent";
  const body = (
    <div className="relative h-full overflow-hidden rounded-xl border border-border bg-card/95 p-4 shadow-[0_4px_18px_rgba(0,0,0,0.16)] transition-colors duration-150 hover:border-[#2885f1]/45">
      <span aria-hidden="true" className={cn("absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r", barTone)} />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            {label}
          </p>
          <p className="mt-1.5 font-display text-3xl font-semibold tabular-nums text-foreground">{value}</p>
          {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {icon && (
          <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-secondary/70 text-[#59cbe8]">
            {icon}
          </span>
        )}
      </div>
    </div>
  );
  if (href) {
    return (
      <a className="block h-full" href={href}>
        {body}
      </a>
    );
  }
  return body;
}

export function SlideOverDrawer({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]"
      onMouseDown={onClose}
    >
      <div
        aria-label={title}
        aria-modal="true"
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-popover shadow-[-24px_0_60px_rgba(0,0,0,0.45)] outline-none"
        onMouseDown={(event) => event.stopPropagation()}
        ref={ref}
        role="dialog"
        tabIndex={-1}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg font-semibold text-foreground">{title}</h2>
            {subtitle && <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          <Button
            aria-label="Close"
            onClick={onClose}
            size="sm"
            type="button"
            variant="ghost"
          >
            <X size={18} />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onMouseDown={onClose}
    >
      <div
        aria-label={title}
        aria-modal="true"
        className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-border bg-popover shadow-[0_28px_80px_rgba(0,0,0,0.65)] outline-none"
        onMouseDown={(event) => event.stopPropagation()}
        ref={ref}
        role="dialog"
        tabIndex={-1}
      >
        <div className="flex items-center justify-between gap-4 border-b px-5 py-3">
          <h2 className="min-w-0 truncate font-semibold">{title}</h2>
          <Button
            aria-label="Close"
            onClick={onClose}
            size="sm"
            type="button"
            variant="ghost"
          >
            <X size={18} />
          </Button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function Pagination({
  page,
  limit,
  total,
  onPage,
}: {
  page: number;
  limit: number;
  total: number;
  onPage: (page: number) => void;
}) {
  // The APIs cap the result window at 10,000 rows.
  const pages = Math.max(1, Math.ceil(Math.min(total, 10_000) / limit));
  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-sm text-muted-foreground">
      <span>{total.toLocaleString()} results</span>
      <div className="flex items-center gap-2">
        <Button
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          size="sm"
          type="button"
          variant="outline"
        >
          <ChevronLeft size={16} />
        </Button>
        <span>
          Page {page} / {pages}
        </span>
        <Button
          aria-label="Next page"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          size="sm"
          type="button"
          variant="outline"
        >
          <ChevronRight size={16} />
        </Button>
      </div>
    </div>
  );
}

export function DataTable({
  headers,
  density = "comfortable",
  children,
}: {
  headers: React.ReactNode[];
  density?: "comfortable" | "compact";
  children: React.ReactNode;
}) {
  return (
    <div className="max-h-[70vh] overflow-auto rounded-lg border border-border/60">
      <table
        className={cn(
          "w-full min-w-[40rem] text-left text-sm [&_td]:px-3.5 [&_td]:py-2.5 [&_td]:align-top [&_tbody_tr]:border-t [&_tbody_tr]:border-border/50",
          density === "compact" && "density-compact",
        )}
      >
        <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur-xs">
          <tr className="border-b border-border/70">
            {headers.map((header, idx) => (
              <th
                className="px-3.5 py-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground"
                key={typeof header === "string" ? header : idx}
                scope="col"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [string, string])[];
}) {
  return (
    <select
      aria-label={label}
      className={inputClass}
      onChange={(event) => onChange(event.target.value)}
      value={value}
    >
      {options.map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
    </select>
  );
}
