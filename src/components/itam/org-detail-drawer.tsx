"use client";

import {
  Building2,
  Crosshair,
  ExternalLink,
  GitBranch,
  Layers,
  Laptop,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { useResource } from "./api";
import { humanize } from "./format";
import { hasDistinctCode, type OrgHierarchyTier, resolveOrgTier } from "./org-layout";
import type { Asset, OrgUnit, Person } from "./types";

const HEAD_TITLE_RE =
  /\b(head|director|lead|manager|chief|vp|ceo|cto|ciso|principal|trưởng|giám đốc|phó giám đốc)\b/i;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export interface OrgDetailDrawerProps {
  unit: OrgUnit;
  parent: OrgUnit | null;
  childrenUnits: OrgUnit[];
  pathUnits: OrgUnit[];
  tier?: OrgHierarchyTier;
  variant: "desktop" | "sheet";
  canEdit: boolean;
  isFocusedBranch: boolean;
  onClose: () => void;
  onSelectUnit: (id: string) => void;
  onFocusBranch: (id: string | null) => void;
  onViewMembers: (unit: OrgUnit) => void;
  onAddChild: (parentId: string) => void;
  onEdit: (unit: OrgUnit) => void;
  onDelete: (unit: OrgUnit) => void;
}

export function OrgDetailDrawer({
  unit,
  parent,
  childrenUnits,
  pathUnits,
  tier: tierProp,
  variant,
  canEdit,
  isFocusedBranch,
  onClose,
  onSelectUnit,
  onFocusBranch,
  onViewMembers,
  onAddChild,
  onEdit,
  onDelete,
}: OrgDetailDrawerProps) {
  const isLocation = unit.kind === "LOCATION";
  const depth = Math.max(0, pathUnits.length - 1);
  const tier = tierProp ?? resolveOrgTier(unit.kind, depth);
  const showCode = hasDistinctCode(unit);

  const peopleUrl = isLocation
    ? `/api/people?locationId=${encodeURIComponent(unit.id)}&pageSize=8`
    : `/api/people?departmentId=${encodeURIComponent(unit.id)}&pageSize=8`;
  const assetsUrl = isLocation
    ? `/api/assets?locationId=${encodeURIComponent(unit.id)}&pageSize=6`
    : `/api/assets?orgUnitId=${encodeURIComponent(unit.id)}&pageSize=6`;

  const peopleRes = useResource<Person[]>(peopleUrl);
  const assetsRes = useResource<Asset[]>(assetsUrl);

  const members = useMemo(() => peopleRes.data ?? [], [peopleRes.data]);
  const assets = useMemo(() => assetsRes.data ?? [], [assetsRes.data]);

  const departmentHead = useMemo(
    () => members.find((person) => person.title && HEAD_TITLE_RE.test(person.title)) ?? null,
    [members],
  );

  const relatedUnits = useMemo(() => {
    const map = new Map<string, { id: string; code: string; name: string }>();
    for (const person of members) {
      const ref = isLocation ? person.department : person.location;
      if (ref && ref.id !== unit.id) map.set(ref.id, ref);
    }
    for (const asset of assets) {
      const ref = isLocation ? asset.orgUnit : asset.location;
      if (ref && ref.id !== unit.id) map.set(ref.id, ref);
    }
    return [...map.values()];
  }, [members, assets, isLocation, unit.id]);

  const TierIcon =
    unit.kind === "ORGANIZATION"
      ? Building2
      : unit.kind === "LOCATION"
        ? MapPin
        : tier === "DIVISION"
          ? Layers
          : GitBranch;

  const assetsHref = isLocation
    ? `/assets?locationId=${encodeURIComponent(unit.id)}`
    : `/assets?orgUnitId=${encodeURIComponent(unit.id)}`;

  const drawerContent = (
    <aside
      aria-label={`Details for ${unit.name}`}
      className={cn(
        "flex flex-col overflow-hidden bg-[#0d1826] text-foreground",
        variant === "desktop"
          ? "h-full w-[400px] shrink-0 border-l border-[var(--org-border-subtle)]"
          : "max-h-[82dvh] w-full rounded-t-2xl border-t border-[var(--org-border-strong)] shadow-[0_-18px_50px_rgba(0,0,0,0.65)]",
      )}
    >
      {variant === "sheet" && (
        <div className="flex justify-center pt-2.5">
          <span aria-hidden="true" className="h-1 w-10 rounded-full bg-white/20" />
        </div>
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-[var(--org-border-subtle)] px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-lg border",
                tier === "ROOT"
                  ? "border-[#59cbe8]/35 bg-[#0047af] text-white"
                  : isLocation
                    ? "border-[#59cbe8]/25 bg-[#59cbe8]/12 text-[#59cbe8]"
                    : "border-[#2885f1]/30 bg-[#2885f1]/15 text-[#59cbe8]",
              )}
            >
              <TierIcon size={14} />
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#59cbe8]">
              {tier === "DIVISION" ? "Division" : tier === "TEAM" ? "Team" : humanize(unit.kind)}
            </span>
            {showCode && (
              <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                {unit.code}
              </span>
            )}
          </div>
          <h2 className="mt-2 break-words font-display text-xl font-semibold leading-tight text-white">
            {unit.name}
          </h2>
          {parent && (
            <button
              className="mt-1 inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-[#59cbe8]"
              onClick={() => onSelectUnit(parent.id)}
              type="button"
            >
              Parent: <span className="font-medium text-foreground">{parent.name}</span>
            </button>
          )}
        </div>

        <button
          aria-label="Close details"
          className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#59cbe8]"
          onClick={onClose}
          type="button"
        >
          <X size={18} />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-sm">
        {/* Organization Path */}
        {pathUnits.length > 1 && (
          <section>
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Organization path
            </h3>
            <nav aria-label="Organization path" className="mt-1.5 flex flex-wrap items-center gap-1 text-xs">
              {pathUnits.map((node, index) => {
                const isLast = index === pathUnits.length - 1;
                return (
                  <span className="inline-flex items-center gap-1" key={node.id}>
                    {index > 0 && <span className="text-muted-foreground/50">/</span>}
                    {isLast ? (
                      <span className="font-semibold text-foreground">{node.name}</span>
                    ) : (
                      <button
                        className="cursor-pointer text-[#59cbe8] hover:underline"
                        onClick={() => onSelectUnit(node.id)}
                        type="button"
                      >
                        {node.name}
                      </button>
                    )}
                  </span>
                );
              })}
            </nav>
          </section>
        )}

        {/* Summary Metrics */}
        <section className="grid grid-cols-2 gap-2.5">
          <StatTile
            direct={unit.personCount}
            icon={<Users size={13} />}
            label="People"
            total={unit.subtree.personCount}
          />
          <StatTile
            direct={unit.assetCount}
            icon={<Laptop size={13} />}
            label="IT Assets"
            total={unit.subtree.assetCount}
          />
          {(unit.subtree.activeDeviceCount > 0 || unit.subtree.offlineDeviceCount > 0) && (
            <>
              <StatTile
                direct={unit.activeDeviceCount}
                label="Wazuh Active"
                total={unit.subtree.activeDeviceCount}
                valueClass="text-emerald-300"
              />
              <StatTile
                direct={unit.offlineDeviceCount}
                label="Wazuh Offline"
                total={unit.subtree.offlineDeviceCount}
                valueClass={unit.subtree.offlineDeviceCount > 0 ? "text-rose-300" : undefined}
              />
            </>
          )}
        </section>

        {/* Department Head */}
        {departmentHead && (
          <section>
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              {isLocation ? "Site Lead" : "Department Head"}
            </h3>
            <div className="mt-2 flex items-center gap-3 rounded-lg border border-[var(--org-border-subtle)] bg-white/[0.03] p-2.5">
              <span
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#0047af] font-display text-xs font-semibold text-white"
              >
                {initials(departmentHead.fullName)}
              </span>
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{departmentHead.fullName}</p>
                <p className="truncate text-xs text-muted-foreground">{departmentHead.title}</p>
              </div>
            </div>
          </section>
        )}

        {/* Support Team / Description */}
        {(unit.supportTeam || unit.description) && (
          <section className="space-y-3">
            {unit.supportTeam && (
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Support team
                </h3>
                <p className="mt-1 text-sm text-foreground">{unit.supportTeam}</p>
              </div>
            )}
            {unit.description && (
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Description
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{unit.description}</p>
              </div>
            )}
          </section>
        )}

        {/* Child Units */}
        {childrenUnits.length > 0 && (
          <section>
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Direct sub-units ({childrenUnits.length})
            </h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {childrenUnits.map((child) => (
                <button
                  className="min-h-8 cursor-pointer rounded-md border border-[var(--org-border-subtle)] bg-white/[0.03] px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-[#59cbe8]/50 hover:text-[#59cbe8]"
                  key={child.id}
                  onClick={() => onSelectUnit(child.id)}
                  type="button"
                >
                  {child.name}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Related Locations / Departments */}
        {relatedUnits.length > 0 && (
          <section>
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              {isLocation ? "Related departments" : "Related locations"}
            </h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {relatedUnits.map((ref) => (
                <button
                  className="min-h-8 cursor-pointer rounded-md border border-white/10 bg-white/[0.02] px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-[#59cbe8]/40 hover:text-foreground"
                  key={ref.id}
                  onClick={() => onSelectUnit(ref.id)}
                  type="button"
                >
                  {ref.name}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Members Preview */}
        <section>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Members ({unit.personCount})
            </h3>
            <button
              className="cursor-pointer text-xs font-medium text-[#59cbe8] hover:underline"
              onClick={() => onViewMembers(unit)}
              type="button"
            >
              View members
            </button>
          </div>
          {peopleRes.loading && !peopleRes.data ? (
            <div className="mt-2 space-y-1.5">
              <div className="h-9 animate-pulse rounded-md bg-white/[0.05]" />
              <div className="h-9 animate-pulse rounded-md bg-white/[0.05]" />
            </div>
          ) : members.length === 0 ? (
            <p className="mt-1.5 text-xs text-muted-foreground">No members directly assigned.</p>
          ) : (
            <ul className="mt-2 divide-y divide-white/[0.06] rounded-lg border border-[var(--org-border-subtle)]">
              {members.slice(0, 4).map((person) => (
                <li className="flex items-center gap-2.5 px-3 py-2" key={person.id}>
                  <span
                    aria-hidden="true"
                    className="grid size-7 shrink-0 place-items-center rounded-md bg-white/[0.06] font-display text-[11px] font-semibold text-foreground"
                  >
                    {initials(person.fullName)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-foreground">{person.fullName}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {person.title ?? person.email}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Assigned IT Assets Preview */}
        <section>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Assigned IT assets ({unit.assetCount})
            </h3>
            <Link
              className="inline-flex items-center gap-1 text-xs font-medium text-[#59cbe8] hover:underline"
              href={assetsHref}
            >
              View all
              <ExternalLink size={11} />
            </Link>
          </div>
          {assetsRes.loading && !assetsRes.data ? (
            <div className="mt-2 space-y-1.5">
              <div className="h-9 animate-pulse rounded-md bg-white/[0.05]" />
              <div className="h-9 animate-pulse rounded-md bg-white/[0.05]" />
            </div>
          ) : assets.length === 0 ? (
            <p className="mt-1.5 text-xs text-muted-foreground">No IT assets directly assigned.</p>
          ) : (
            <ul className="mt-2 divide-y divide-white/[0.06] rounded-lg border border-[var(--org-border-subtle)]">
              {assets.slice(0, 4).map((asset) => (
                <li className="flex items-center justify-between gap-2 px-3 py-2" key={asset.id}>
                  <Link
                    className="min-w-0 flex-1 hover:text-[#59cbe8]"
                    href={`/assets/${encodeURIComponent(asset.id)}`}
                  >
                    <p className="truncate text-xs font-medium text-foreground">{asset.name}</p>
                    <p className="truncate font-mono text-[10.5px] text-muted-foreground">
                      {asset.assetTag}
                    </p>
                  </Link>
                  <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {humanize(asset.category)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Quick Navigation */}
        <div className="grid gap-2 pt-1">
          <Button
            className="w-full justify-center"
            onClick={() => onFocusBranch(isFocusedBranch ? null : unit.id)}
            size="sm"
            type="button"
            variant={isFocusedBranch ? "secondary" : "outline"}
          >
            <Crosshair size={14} />
            {isFocusedBranch ? "Exit branch focus" : "Focus this branch"}
          </Button>
          <Link
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "w-full justify-between",
            )}
            href={assetsHref}
          >
            <span>View assigned assets</span>
            <ExternalLink size={13} />
          </Link>
        </div>
      </div>

      {/* RBAC Actions Footer */}
      {canEdit && (
        <div className="flex items-center gap-2 border-t border-[var(--org-border-subtle)] bg-[#0b1320] px-5 py-3">
          <Button
            className="min-h-10 flex-1"
            onClick={() => onAddChild(unit.id)}
            size="sm"
            type="button"
          >
            <Plus size={14} />
            Add child
          </Button>
          <Button
            aria-label={`Edit ${unit.name}`}
            className="min-h-10 min-w-10"
            onClick={() => onEdit(unit)}
            size="sm"
            type="button"
            variant="outline"
          >
            <Pencil size={14} />
          </Button>
          <Button
            aria-label={`Delete ${unit.name}`}
            className="min-h-10 min-w-10"
            onClick={() => onDelete(unit)}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Trash2 className="text-rose-300" size={14} />
          </Button>
        </div>
      )}
    </aside>
  );

  if (variant === "desktop") return drawerContent;

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/65 backdrop-blur-[1px]">
      <button
        aria-label="Dismiss details backdrop"
        className="absolute inset-0 cursor-default"
        onClick={onClose}
        type="button"
      />
      <div className="relative z-10 w-full">{drawerContent}</div>
    </div>
  );
}

function StatTile({
  label,
  direct,
  total,
  icon,
  valueClass,
}: {
  label: string;
  direct: number;
  total: number;
  icon?: React.ReactNode;
  valueClass?: string;
}) {
  return (
    <div className="rounded-lg border border-[var(--org-border-subtle)] bg-white/[0.025] px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        {icon && <span className="opacity-75">{icon}</span>}
        <span>{label}</span>
      </div>
      <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
        <span className={cn("font-display text-xl font-semibold text-foreground", valueClass)}>
          {total}
        </span>
        {total !== direct && (
          <span className="text-[11px] text-muted-foreground">({direct} direct)</span>
        )}
      </div>
    </div>
  );
}
