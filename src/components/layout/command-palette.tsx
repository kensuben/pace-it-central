"use client";

import { ArrowRight, Briefcase, Laptop, type LucideIcon, Search, Server, Ticket, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

export interface PaletteNavItem {
  href: string;
  label: string;
  description: string;
  group: string;
  icon: LucideIcon;
}

interface SearchResults {
  cases: Array<{ id: string; caseNumber: number; title: string; severity: string; status: string }>;
  assets: Array<{ id: string; assetTag: string; name: string; status: string }>;
  devices: Array<{ id: string; hostname: string; displayName: string; managementIp: string | null }>;
  tickets: Array<{ id: string; ticketNumber: number; title: string; status: string; priority: string }>;
}

interface FlatResult {
  key: string;
  href: string;
  label: string;
  subtitle: string;
  category: string;
  icon: LucideIcon;
}

export function CommandPalette({
  open,
  items,
  onClose,
}: {
  open: boolean;
  items: readonly PaletteNavItem[];
  onClose: () => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [remote, setRemote] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) return null;
          const json = (await res.json()) as { data?: SearchResults };
          return json.data ?? null;
        })
        .then((data) => {
          setRemote(data);
          setLoading(false);
        })
        .catch(() => {
          setLoading(false);
        });
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const flatResults = useMemo<FlatResult[]>(() => {
    const q = query.trim().toLowerCase();
    const navMatches = items
      .filter(
        (item) =>
          !q ||
          item.label.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q) ||
          item.href.toLowerCase().includes(q),
      )
      .slice(0, q ? 8 : 12)
      .map((item) => ({
        key: `nav:${item.href}`,
        href: item.href,
        label: item.label,
        subtitle: `${item.group} · ${item.description}`,
        category: "Điều hướng",
        icon: item.icon,
      }));

    if (q.length < 2 || !remote) return navMatches;

    const dbResults: FlatResult[] = [
      ...remote.cases.map((c) => ({
        key: `case:${c.id}`,
        href: `/soc/cases/${c.id}`,
        label: `#${c.caseNumber} ${c.title}`,
        subtitle: `${c.severity} · ${c.status}`,
        category: "SOC Cases",
        icon: Briefcase,
      })),
      ...remote.assets.map((a) => ({
        key: `asset:${a.id}`,
        href: `/assets/${a.id}`,
        label: `${a.assetTag} · ${a.name}`,
        subtitle: a.status,
        category: "IT Assets",
        icon: Laptop,
      })),
      ...remote.devices.map((d) => ({
        key: `dev:${d.id}`,
        href: `/inventory/${d.id}`,
        label: `${d.displayName} (${d.hostname})`,
        subtitle: d.managementIp ?? "Digital Twin Device",
        category: "Devices",
        icon: Server,
      })),
      ...remote.tickets.map((t) => ({
        key: `tkt:${t.id}`,
        href: `/tickets/${t.id}`,
        label: `#${t.ticketNumber} ${t.title}`,
        subtitle: `${t.priority} · ${t.status}`,
        category: "Tickets",
        icon: Ticket,
      })),
    ];

    return [...navMatches, ...dbResults];
  }, [items, query, remote]);

  if (!open) return null;

  const safeIndex = flatResults.length > 0 ? Math.min(activeIndex, flatResults.length - 1) : 0;

  const handleClose = () => {
    setQuery("");
    setRemote(null);
    setActiveIndex(0);
    onClose();
  };

  const go = (href: string) => {
    handleClose();
    router.push(href);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      handleClose();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (flatResults.length ? (prev + 1) % flatResults.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) =>
        flatResults.length ? (prev - 1 + flatResults.length) % flatResults.length : 0,
      );
    } else if (event.key === "Enter" && flatResults[safeIndex]) {
      event.preventDefault();
      go(flatResults[safeIndex].href);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/65 px-4 pt-[12vh] backdrop-blur-xs"
      onMouseDown={handleClose}
    >
      <div
        aria-label="Tìm kiếm nhanh toàn hệ thống"
        aria-modal="true"
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-popover shadow-[0_28px_80px_rgba(0,0,0,0.6)]"
        onMouseDown={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Search className="shrink-0 text-muted-foreground" size={18} />
          <input
            className="h-8 flex-1 border-none bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-0"
            onChange={(event) => {
              const val = event.target.value;
              setQuery(val);
              setActiveIndex(0);
              if (val.trim().length < 2) setRemote(null);
            }}
            onKeyDown={onKeyDown}
            placeholder="Tìm trang, SOC Case #, Asset Tag, Hostname, IP, Ticket…"
            ref={inputRef}
            value={query}
          />
          {loading && (
            <span className="text-[11px] font-medium text-muted-foreground">Đang tìm…</span>
          )}
          <button
            aria-label="Đóng"
            className="grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
            onClick={handleClose}
            type="button"
          >
            <X size={15} />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2">
          {flatResults.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Không tìm thấy kết quả phù hợp.
            </p>
          ) : (
            flatResults.map((result, idx) => {
              const Icon = result.icon;
              const selected = idx === safeIndex;
              const showCat = idx === 0 || result.category !== flatResults[idx - 1]?.category;
              return (
                <div key={result.key}>
                  {showCat && (
                    <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                      {result.category}
                    </p>
                  )}
                  <button
                    className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                      selected
                        ? "bg-[#2885f1]/18 text-foreground"
                        : "text-foreground/90 hover:bg-secondary/70"
                    }`}
                    onClick={() => go(result.href)}
                    onMouseEnter={() => setActiveIndex(idx)}
                    type="button"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`grid size-7 shrink-0 place-items-center rounded-md border ${
                          selected
                            ? "border-[#2885f1]/45 bg-[#2885f1] text-white"
                            : "border-border bg-card text-muted-foreground"
                        }`}
                      >
                        <Icon size={14} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{result.label}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {result.subtitle}
                        </span>
                      </span>
                    </span>
                    <ArrowRight
                      className={`shrink-0 transition-opacity ${
                        selected ? "text-[#59cbe8] opacity-100" : "opacity-0"
                      }`}
                      size={14}
                    />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
          <span>↑↓ di chuyển · Enter mở · Esc đóng</span>
          <span>Gõ ít nhất 2 ký tự để tìm dữ liệu trực tiếp</span>
        </div>
      </div>
    </div>
  );
}
