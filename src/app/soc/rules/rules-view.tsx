"use client";

import { Archive, ArchiveRestore, CheckCircle2, FlaskConical, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { useState } from "react";

import { useToast } from "@/components/layout/toast-provider";
import { useApi, useCurrentUser } from "@/components/soc/hooks";
import { errorMessage, formatDateTime, sendJson } from "@/components/soc/soc-utils";
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorBanner,
  inputClass,
  Loading,
  PageHeader,
  Panel,
  Select,
  SeverityBadge,
  SlideOverDrawer,
} from "@/components/soc/ui";
import { Button } from "@/components/ui/button";
import type { SocRule } from "@/generated/prisma/client";
import {
  EXCLUSION_TEMPLATES,
  RULE_KINDS,
  TARGET_PLATFORMS,
  VALIDATION_STATUSES,
  type ExclusionTemplate,
  type TargetPlatform,
} from "@/server/soc/rulePolicy";

import { parseRuleForm, ruleToForm, type RuleForm } from "./rule-form";

const TABS = [
  ["DETECTION", "Detection"],
  ["CORRELATION", "Correlation"],
  ["EXCLUSION", "Exclusions"],
  ["HEALTH", "Source Health"],
  ["ARCHIVED", "Archived"],
] as const;

type RuleTab = (typeof TABS)[number][0];

const SEVERITIES = ["critical", "high", "medium", "low", "info"].map((s) => [s, s] as const);
const ACTIONS = ["alert", "block", "notify"].map((s) => [s, s] as const);
const KIND_OPTIONS = RULE_KINDS.map((k) => [k, k] as const);
const VALIDATION_OPTIONS = VALIDATION_STATUSES.map((v) => [v, v] as const);

interface SimulationResult {
  days: number;
  scannedAlerts: number;
  wouldSuppress: number;
  bypassedP1: number;
  safety: { valid: boolean; errors: string[]; warnings: string[] };
  sampleMatched: Array<{
    id: string;
    ruleId: string | null;
    ruleLevel: number;
    agentName: string | null;
    ruleDescription: string;
    action: "EXCLUDED" | "BYPASSED_P1";
  }>;
}

function ValidationBadge({ status }: { status?: string }) {
  const s = status ?? "MAPPED";
  const cls =
    s === "VALIDATED"
      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
      : s === "READY"
        ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
        : s === "GAP"
          ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
          : "border-amber-500/40 bg-amber-500/15 text-amber-300";
  return <Badge className={cls}>{s}</Badge>;
}

export function RulesView() {
  const toast = useToast();
  const [tab, setTab] = useState<RuleTab>("DETECTION");
  const [nowMs] = useState(() => Date.now());
  const { data, error, reload } = useApi<{ rules: SocRule[] }>(
    "/api/soc/rules?includeArchived=true",
  );
  const isAdmin = useCurrentUser()?.role === "ADMIN";
  const [editing, setEditing] = useState<{ id: string | null; form: RuleForm } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  async function mutate(run: () => Promise<unknown>, successMsg?: string) {
    setActionError(null);
    try {
      await run();
      if (successMsg) toast.success(successMsg);
      reload();
    } catch (failure) {
      const msg = errorMessage(failure);
      setActionError(msg);
      toast.error(msg);
    }
  }

  async function syncCatalog() {
    setSyncing(true);
    setActionError(null);
    try {
      const res = await sendJson<{ created: number; updated: number; total: number }>(
        "/api/soc/rules/seed-catalog",
        "POST",
        {},
      );
      toast.success(
        `PACE catalog synced: ${res.data.created} created, ${res.data.updated} updated (${res.data.total} total)`,
      );
      reload();
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setSyncing(false);
    }
  }

  function openTemplate(tpl: ExclusionTemplate) {
    const expiresAt = new Date(nowMs + tpl.defaultHours * 3_600_000).toISOString().slice(0, 16);
    setEditing({
      id: null,
      form: ruleToForm({
        code: `${tpl.codePrefix}-${nowMs.toString(36).slice(-3).toUpperCase()}${(data?.rules?.length ?? 0) + 1}`,
        name: tpl.name,
        category: tpl.category,
        severity: "low",
        ruleKind: "EXCLUSION",
        description: tpl.description,
        mitreTactic: null,
        mitreTechnique: null,
        mitreTechniqueId: null,
        wazuhRuleIds: [],
        nativeRuleUuids: [],
        owner: "",
        targetPlatforms: ["Ubuntu"],
        validationStatus: "READY",
        gapReason: null,
        expiresAt,
        changeRef: "",
        conditions: tpl.conditionsTemplate,
        action: "alert",
        isExclusion: true,
        enabled: true,
      }),
    });
  }

  const allRules = data?.rules ?? [];
  const filtered = allRules.filter((rule) => {
    if (tab === "ARCHIVED") return Boolean(rule.archivedAt);
    if (rule.archivedAt) return false;
    const kind = rule.isExclusion ? "EXCLUSION" : rule.ruleKind || "DETECTION";
    return kind === tab;
  });

  const tabCount = (key: RuleTab) =>
    allRules.filter((rule) => {
      if (key === "ARCHIVED") return Boolean(rule.archivedAt);
      if (rule.archivedAt) return false;
      const kind = rule.isExclusion ? "EXCLUSION" : rule.ruleKind || "DETECTION";
      return kind === key;
    }).length;

  return (
    <>
      <PageHeader
        description="Versioned detection, correlation, source-health, and controlled exclusions with P1 guardrails"
        eyebrow="SOC Monitor"
        title="Detection Rules & Exclusions"
      >
        {isAdmin && (
          <>
            <Button
              disabled={syncing}
              onClick={() => void syncCatalog()}
              size="sm"
              type="button"
              variant="outline"
            >
              <RefreshCw className={syncing ? "animate-spin" : undefined} size={14} />
              Sync PACE Rule Catalog
            </Button>
            <Button
              onClick={() =>
                setEditing({
                  id: null,
                  form: {
                    ...ruleToForm(),
                    ruleKind: tab === "ARCHIVED" ? "DETECTION" : tab,
                    isExclusion: tab === "EXCLUSION",
                  },
                })
              }
              size="sm"
              type="button"
            >
              <Plus size={15} /> New rule
            </Button>
          </>
        )}
      </PageHeader>
      <ErrorBanner message={error ?? actionError} />

      <div className="mb-4 flex flex-wrap gap-1.5">
        {TABS.map(([key, label]) => (
          <Button
            aria-pressed={tab === key}
            key={key}
            onClick={() => setTab(key)}
            size="sm"
            type="button"
            variant={tab === key ? "default" : "outline"}
          >
            {label}
            <span className="ml-1.5 rounded-full bg-background/40 px-1.5 py-0.5 text-[10px]">
              {tabCount(key)}
            </span>
          </Button>
        ))}
      </div>

      {tab === "EXCLUSION" && isAdmin && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs">
          <ShieldAlert className="shrink-0 text-amber-300" size={16} />
          <span className="font-semibold text-amber-200">Controlled Exclusion Templates:</span>
          {EXCLUSION_TEMPLATES.map((tpl) => (
            <button
              className="cursor-pointer rounded-md border border-amber-400/35 bg-background/60 px-2 py-1 text-[11px] font-medium text-foreground hover:border-amber-300"
              key={tpl.id}
              onClick={() => openTemplate(tpl)}
              type="button"
            >
              + {tpl.id}: {tpl.name}
            </button>
          ))}
          <span className="ml-auto text-[11px] text-muted-foreground">
            P1/CRITICAL (level ≥ 15) always bypass exclusions.
          </span>
        </div>
      )}

      <Panel
        description={
          isAdmin
            ? "Rules with match history are archived rather than deleted to preserve audit history."
            : "Read-only: only administrators can modify detection or exclusion rules."
        }
        title={`${TABS.find(([k]) => k === tab)?.[1] ?? "Rules"} (${filtered.length})`}
      >
        {!data ? (
          !error && <Loading />
        ) : filtered.length === 0 ? (
          <EmptyState
            hint={
              tab === "DETECTION" && isAdmin
                ? "Click 'Sync Release A Catalog' to seed the revised baseline + OBS/IAM/LIN/DEF/LOG rules."
                : "No rules in this category."
            }
            title="No rules to show"
          />
        ) : (
          <DataTable
            headers={[
              "Rule / Rev",
              "Severity",
              "Validation",
              "Bindings (UUID / ID)",
              "MITRE",
              "Owner / Telemetry",
              "State",
              ...(isAdmin ? ["Actions"] : []),
            ]}
          >
            {filtered.map((rule) => {
              const expired =
                rule.expiresAt && new Date(rule.expiresAt).getTime() <= nowMs;
              return (
                <tr key={rule.id}>
                  <td className="min-w-60 max-w-sm">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">
                        {rule.code} · {rule.name}
                      </span>
                      <Badge className="text-[10px]">r{rule.revision}</Badge>
                    </div>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {rule.description}
                    </span>
                    {rule.changeRef && (
                      <span className="mt-0.5 block font-mono text-[10px] text-[#59cbe8]">
                        Ref: {rule.changeRef}
                      </span>
                    )}
                    {rule.gapReason && (
                      <span className="mt-0.5 block text-[11px] text-amber-300">
                        Gap: {rule.gapReason}
                      </span>
                    )}
                  </td>
                  <td>
                    <SeverityBadge severity={rule.severity} />
                  </td>
                  <td>
                    <ValidationBadge status={rule.validationStatus} />
                  </td>
                  <td className="max-w-44 text-xs">
                    {rule.wazuhRuleIds.length > 0 && (
                      <div className="break-words font-mono">{rule.wazuhRuleIds.join(", ")}</div>
                    )}
                    {rule.nativeRuleUuids.length > 0 && (
                      <div className="mt-0.5 break-all font-mono text-[10px] text-[#59cbe8]">
                        {rule.nativeRuleUuids.map((u) => u.slice(0, 8)).join(", ")}
                      </div>
                    )}
                    {rule.wazuhRuleIds.length === 0 && rule.nativeRuleUuids.length === 0 && (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="text-xs">
                    {rule.mitreTechniqueId ? (
                      <>
                        <span className="block font-mono font-semibold">{rule.mitreTechniqueId}</span>
                        <span className="text-[11px] text-muted-foreground">{rule.mitreTactic}</span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">Ops / —</span>
                    )}
                  </td>
                  <td className="text-xs">
                    <span className="block font-medium">{rule.owner ?? "Unassigned"}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      Suppressed: {rule.suppressedCount} · FP: {rule.falsePositiveCount}
                    </span>
                    {rule.lastTestedAt && (
                      <span className="block text-[10px] text-emerald-300">
                        Tested {formatDateTime(rule.lastTestedAt)}
                      </span>
                    )}
                    {rule.expiresAt && (
                      <span
                        className={`block text-[10px] ${
                          expired ? "font-semibold text-rose-400" : "text-amber-300"
                        }`}
                      >
                        {expired ? "EXPIRED" : "Expires"} {formatDateTime(rule.expiresAt)}
                      </span>
                    )}
                  </td>
                  <td className="text-xs">
                    {rule.archivedAt ? "Archived" : rule.enabled ? "Enabled" : "Disabled"}
                  </td>
                  {isAdmin && (
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {!rule.archivedAt ? (
                          <>
                            <Button
                              onClick={() =>
                                void mutate(
                                  () =>
                                    sendJson("/api/soc/rules", "PUT", {
                                      id: rule.id,
                                      enabled: !rule.enabled,
                                    }),
                                  `${rule.code} ${rule.enabled ? "disabled" : "enabled"}`,
                                )
                              }
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              {rule.enabled ? "Disable" : "Enable"}
                            </Button>
                            {rule.validationStatus !== "VALIDATED" && !rule.isExclusion && (
                              <Button
                                onClick={() =>
                                  void mutate(
                                    () =>
                                      sendJson("/api/soc/rules", "PATCH", {
                                        id: rule.id,
                                        operation: "mark_validated",
                                      }),
                                    `${rule.code} marked VALIDATED`,
                                  )
                                }
                                size="sm"
                                title="Mark rule validated after positive/negative/missing-data tests"
                                type="button"
                                variant="ghost"
                              >
                                <CheckCircle2 size={14} />
                              </Button>
                            )}
                            <Button
                              onClick={() => setEditing({ id: rule.id, form: ruleToForm(rule) })}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              Edit
                            </Button>
                            <Button
                              onClick={() => {
                                if (window.confirm(`Archive or delete rule ${rule.code}?`)) {
                                  void mutate(
                                    () =>
                                      sendJson(
                                        `/api/soc/rules?id=${encodeURIComponent(rule.id)}`,
                                        "DELETE",
                                      ),
                                    `Processed ${rule.code}`,
                                  );
                                }
                              }}
                              size="sm"
                              title="Archive (if rule has history) or delete"
                              type="button"
                              variant="ghost"
                            >
                              <Archive size={14} />
                            </Button>
                          </>
                        ) : (
                          <Button
                            onClick={() =>
                              void mutate(
                                () =>
                                  sendJson("/api/soc/rules", "PATCH", {
                                    id: rule.id,
                                    operation: "restore",
                                  }),
                                `${rule.code} restored`,
                              )
                            }
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            <ArchiveRestore size={14} /> Restore
                          </Button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </DataTable>
        )}
      </Panel>

      {editing && (
        <RuleDialog
          id={editing.id}
          initial={editing.form}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast.success("Rule saved");
            reload();
          }}
        />
      )}
    </>
  );
}

function RuleDialog({
  id,
  initial,
  onClose,
  onSaved,
}: {
  id: string | null;
  initial: RuleForm;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);

  const set = (patch: Partial<RuleForm>) => setForm((f) => ({ ...f, ...patch }));

  const togglePlatform = (platform: TargetPlatform) => {
    setForm((prev) => ({
      ...prev,
      targetPlatforms: prev.targetPlatforms.includes(platform)
        ? prev.targetPlatforms.filter((p) => p !== platform)
        : [...prev.targetPlatforms, platform],
    }));
  };

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = parseRuleForm(form);
      await sendJson("/api/soc/rules", id ? "PUT" : "POST", id ? { id, ...body } : body);
      onSaved();
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  }

  async function runSimulation() {
    setSimulating(true);
    setError(null);
    try {
      const body = parseRuleForm(form);
      const res = await sendJson<SimulationResult>("/api/soc/rules/simulate", "POST", {
        code: body.code,
        wazuhRuleIds: body.wazuhRuleIds,
        nativeRuleUuids: body.nativeRuleUuids,
        conditions: body.conditions,
        owner: body.owner,
        expiresAt: body.expiresAt,
        changeRef: body.changeRef,
        days: 14,
      });
      setSimResult(res.data);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSimulating(false);
    }
  }

  const textField = (
    key: keyof RuleForm &
      (
        | "code"
        | "name"
        | "category"
        | "description"
        | "conditions"
        | "wazuhRuleIds"
        | "nativeRuleUuids"
        | "mitreTactic"
        | "mitreTechnique"
        | "mitreTechniqueId"
        | "owner"
        | "changeRef"
        | "gapReason"
      ),
    label: string,
    required = true,
    placeholder?: string,
  ) => (
    <label className="grid gap-1 text-xs font-medium">
      <span className="text-muted-foreground">{label}</span>
      <input
        className={inputClass}
        onChange={(e) => set({ [key]: e.target.value })}
        placeholder={placeholder}
        required={required}
        value={form[key]}
      />
    </label>
  );

  return (
    <SlideOverDrawer
      onClose={onClose}
      subtitle="Updating detection logic automatically increments revision & revokes VALIDATED status"
      title={id ? `Edit ${form.code}` : "New SOC Rule"}
    >
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="sm:col-span-2">
          <ErrorBanner message={error} />
        </div>
        {textField("code", "Rule Code")}
        {textField("name", "Name")}
        {textField("category", "Category")}
        {textField("owner", "Owner", false, "e.g. SOC Lead / System Admin")}
        {textField("wazuhRuleIds", "Wazuh 4.x Numeric IDs", false, "100300, 100401")}
        {textField("nativeRuleUuids", "Wazuh 5.0 Rule UUIDs", false, "uuid-1, uuid-2")}
        <div className="sm:col-span-2">
          {textField("description", "Description")}
        </div>
        <div className="sm:col-span-2">
          {textField("conditions", "Conditions (JSON for strict exclusion match)", true, '{"agentIds":["001"],"srcIps":["..."]}')}
        </div>
        {textField("mitreTactic", "MITRE Tactic (v20.2)", false, "Stealth / Defense Impairment / ...")}
        {textField("mitreTechniqueId", "Technique ID", false, "T1078.003")}
        {textField("mitreTechnique", "Technique Name", false)}
        {textField("changeRef", "Change Ticket Ref", false, "CHG-2026-001")}
        {textField("gapReason", "Gap Reason (if any)", false)}
        <label className="grid gap-1 text-xs font-medium">
          <span className="text-muted-foreground">Expiry (UTC, optional)</span>
          <input
            className={inputClass}
            onChange={(e) => set({ expiresAt: e.target.value })}
            type="datetime-local"
            value={form.expiresAt}
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-xs font-medium">
            <span className="text-muted-foreground">Kind</span>
            <Select
              label="Rule Kind"
              onChange={(ruleKind) => set({ ruleKind, isExclusion: ruleKind === "EXCLUSION" })}
              options={KIND_OPTIONS}
              value={form.isExclusion ? "EXCLUSION" : form.ruleKind}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium">
            <span className="text-muted-foreground">Validation</span>
            <Select
              label="Validation Status"
              onChange={(validationStatus) => set({ validationStatus })}
              options={VALIDATION_OPTIONS}
              value={form.validationStatus}
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-xs font-medium">
            <span className="text-muted-foreground">Severity</span>
            <Select
              label="Severity"
              onChange={(severity) => set({ severity })}
              options={SEVERITIES}
              value={form.severity}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium">
            <span className="text-muted-foreground">Action</span>
            <Select
              label="Action"
              onChange={(action) => set({ action })}
              options={ACTIONS}
              value={form.action}
            />
          </label>
        </div>

        <div className="sm:col-span-2">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Target Platforms</p>
          <div className="flex flex-wrap gap-1.5">
            {TARGET_PLATFORMS.map((platform) => {
              const active = form.targetPlatforms.includes(platform);
              return (
                <button
                  className={`cursor-pointer rounded-md border px-2 py-1 text-xs transition-colors ${
                    active
                      ? "border-[#2885f1] bg-[#2885f1]/20 text-[#59cbe8]"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                  key={platform}
                  onClick={() => togglePlatform(platform)}
                  type="button"
                >
                  {platform}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
          <label className="flex items-center gap-2 text-xs">
            <input
              checked={form.isExclusion}
              onChange={(e) =>
                set({
                  isExclusion: e.target.checked,
                  ruleKind: e.target.checked ? "EXCLUSION" : "DETECTION",
                })
              }
              type="checkbox"
            />
            Exclusion rule
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              checked={form.enabled}
              onChange={(e) => set({ enabled: e.target.checked })}
              type="checkbox"
            />
            Enabled
          </label>
        </div>

        {(form.isExclusion || form.ruleKind === "EXCLUSION") && (
          <div className="space-y-2 rounded-xl border border-border bg-card/50 p-3 sm:col-span-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">14-day Exclusion Impact Simulation</span>
              <Button
                disabled={simulating}
                onClick={() => void runSimulation()}
                size="sm"
                type="button"
                variant="outline"
              >
                <FlaskConical size={13} /> {simulating ? "Simulating…" : "Simulate 14d Impact"}
              </Button>
            </div>
            {simResult && (
              <div className="space-y-1.5 text-xs">
                <p>
                  Scanned <strong>{simResult.scannedAlerts}</strong> alerts ({simResult.days}d) →{" "}
                  <strong className="text-amber-300">{simResult.wouldSuppress}</strong> would be suppressed,{" "}
                  <strong className="text-emerald-300">{simResult.bypassedP1}</strong> P1 bypassed.
                </p>
                {simResult.safety.errors.map((err) => (
                  <p className="text-rose-400" key={err}>✕ {err}</p>
                ))}
                {simResult.safety.warnings.map((warn) => (
                  <p className="text-amber-300" key={warn}>⚠ {warn}</p>
                ))}
              </div>
            )}
          </div>
        )}

        <Button className="sm:col-span-2" disabled={busy} type="submit">
          {busy ? "Saving…" : "Save rule"}
        </Button>
      </form>
    </SlideOverDrawer>
  );
}
