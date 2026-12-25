"use client";

import {
  Building2,
  ChevronRight,
  Crosshair,
  GitBranch,
  Layers,
  Laptop,
  MapPin,
  Users,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import {
  getAncestorIds,
  hasDistinctCode,
  resolveOrgTier,
} from "./org-layout";
import type { OrgTreeNode, OrgUnit } from "./types";

interface OrgMobileTreeProps {
  tree: OrgTreeNode[];
  fullTree: OrgTreeNode[];
  byId: ReadonlyMap<string, OrgUnit>;
  selectedId: string | null;
  matchIds: ReadonlySet<string>;
  hasSearch: boolean;
  focusedBranchId: string | null;
  onSelect: (id: string) => void;
  onFocusBranch: (id: string | null) => void;
}

export function OrgMobileTree({
  tree,
  fullTree,
  byId,
  selectedId,
  matchIds,
  hasSearch,
  focusedBranchId,
  onSelect,
  onFocusBranch,
}: OrgMobileTreeProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    const seed = (node: OrgTreeNode, depth: number, singleChain: boolean) => {
      if (node.children.length === 0) return;
      if (depth < 2 || singleChain) {
        initial.add(node.id);
        const nextSingle = singleChain && node.children.length === 1;
        for (const child of node.children) seed(child, depth + 1, nextSingle);
      }
    };
    for (const root of tree) seed(root, 0, true);
    return initial;
  });

  // When searching, automatically expand every ancestor of every matching unit.
  const effectiveExpanded = useMemo(() => {
    if (!hasSearch) return expandedIds;
    const next = new Set(expandedIds);
    for (const id of matchIds) {
      for (const anc of getAncestorIds(fullTree, id)) next.add(anc);
    }
    return next;
  }, [expandedIds, hasSearch, matchIds, fullTree]);

  const toggle = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const breadcrumbIds = useMemo(
    () => (focusedBranchId ? getAncestorIds(fullTree, focusedBranchId) : []),
    [fullTree, focusedBranchId],
  );

  const renderNode = (node: OrgTreeNode, depth: number) => {
    const tier = resolveOrgTier(node.kind, depth);
    const hasChildren = node.children.length > 0;
    const isExpanded = effectiveExpanded.has(node.id);
    const isMatch = matchIds.has(node.id);
    const isSelected = selectedId === node.id;
    const showCode = hasDistinctCode(node);
    const Icon =
      node.kind === "ORGANIZATION"
        ? Building2
        : node.kind === "LOCATION"
          ? MapPin
          : tier === "DIVISION"
            ? Layers
            : GitBranch;

    const indent = Math.min(depth, 5) * 16;

    return (
      <div key={node.id}>
        <div
          className={cn(
            "relative flex min-h-12 items-center gap-1.5 border-b border-white/[0.06] pr-3 transition-colors",
            isSelected
              ? "bg-[#2885f1]/15"
              : isMatch
                ? "bg-[#ffc942]/10"
                : "active:bg-white/[0.05]",
          )}
          style={{ paddingLeft: `${8 + indent}px` }}
        >
          {depth > 0 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 top-0 w-px bg-white/[0.08]"
              style={{ left: `${indent}px` }}
            />
          )}

          {hasChildren ? (
            <button
              aria-expanded={isExpanded}
              aria-label={`${isExpanded ? "Collapse" : "Expand"} ${node.name}`}
              className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground active:bg-white/[0.08]"
              onClick={() => toggle(node.id)}
              type="button"
            >
              <ChevronRight
                className={cn("transition-transform duration-150", isExpanded && "rotate-90 text-[#59cbe8]")}
                size={17}
              />
            </button>
          ) : (
            <span aria-hidden="true" className="size-11 shrink-0" />
          )}

          <button
            className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2 text-left"
            onClick={() => onSelect(node.id)}
            type="button"
          >
            <span
              aria-hidden="true"
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-lg border",
                tier === "ROOT"
                  ? "border-[#59cbe8]/35 bg-[#0047af] text-white"
                  : tier === "DIVISION"
                    ? "border-[#2885f1]/35 bg-[#2885f1]/15 text-[#59cbe8]"
                    : node.kind === "LOCATION"
                      ? "border-[#59cbe8]/25 bg-[#59cbe8]/10 text-[#59cbe8]"
                      : "border-white/10 bg-white/[0.04] text-muted-foreground",
              )}
            >
              <Icon size={14} />
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span
                  className={cn(
                    "truncate font-display text-[14.5px] leading-snug",
                    tier === "ROOT" ? "font-bold text-white" : "font-semibold text-foreground",
                  )}
                >
                  {node.name}
                </span>
                {isMatch && (
                  <span className="shrink-0 rounded bg-[#ffc942]/18 px-1.5 py-0.5 text-[10px] font-semibold text-[#ffc942]">
                    Match
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
                {showCode && <span className="font-mono">{node.code}</span>}
                {node.children.length > 0 && (
                  <span>
                    {node.children.length} {node.children.length === 1 ? "unit" : "units"}
                  </span>
                )}
                {node.subtree.personCount > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Users size={11} />
                    {node.subtree.personCount}
                  </span>
                )}
                {node.subtree.assetCount > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Laptop size={11} />
                    {node.subtree.assetCount}
                  </span>
                )}
              </div>
            </div>
          </button>
        </div>

        {hasChildren && isExpanded && (
          <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-h-[22rem] flex-col overflow-hidden bg-[var(--org-canvas-bg)]">
      {focusedBranchId && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-[#0c1522] px-3 py-2 text-xs">
          <Crosshair className="shrink-0 text-[#59cbe8]" size={13} />
          <button
            className="min-h-8 cursor-pointer font-medium text-[#59cbe8] hover:underline"
            onClick={() => onFocusBranch(null)}
            type="button"
          >
            All
          </button>
          {breadcrumbIds.map((id) => {
            const unit = byId.get(id);
            if (!unit) return null;
            const current = id === focusedBranchId;
            return (
              <span className="inline-flex items-center gap-1.5" key={id}>
                <span className="text-muted-foreground/50">/</span>
                <button
                  className={cn(
                    "min-h-8 max-w-36 cursor-pointer truncate",
                    current ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => onFocusBranch(id)}
                  type="button"
                >
                  {unit.name}
                </button>
              </span>
            );
          })}
          <Button
            className="ml-auto h-8 px-2 text-xs"
            onClick={() => onFocusBranch(null)}
            size="sm"
            type="button"
            variant="ghost"
          >
            <X size={13} />
            Exit
          </Button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {tree.map((root) => renderNode(root, 0))}
      </div>
    </div>
  );
}
