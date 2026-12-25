"use client";

import { Plus } from "lucide-react";
import { useState } from "react";

import { useApi, useCurrentUser } from "@/components/soc/hooks";
import { errorMessage, sendJson } from "@/components/soc/soc-utils";
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorBanner,
  inputClass,
  Loading,
  Modal,
  PageHeader,
  Panel,
  Select,
  SeverityBadge,
} from "@/components/soc/ui";
import { Button } from "@/components/ui/button";
import type { SocRule } from "@/generated/prisma/client";
import { parseRuleForm, ruleToForm, type RuleForm } from "./rule-form";

const SEVERITIES = ["critical", "high", "medium", "low", "info"].map(
  (s) => [s, s] as const,
);
const ACTIONS = ["alert", "block", "notify"].map((s) => [s, s] as const);

export function RulesView() {
  const { data, error, reload } = useApi<{ rules: SocRule[] }>(
    "/api/soc/rules",
  );
  const isAdmin = useCurrentUser()?.role === "ADMIN";
  const [editing, setEditing] = useState<{
    id: string | null;
    form: RuleForm;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function mutate(run: () => Promise<unknown>) {
    setActionError(null);
    try {
      await run();
      reload();
    } catch (failure) {
      setActionError(errorMessage(failure));
    }
  }

  return (
    <>
      <PageHeader
        description="Exclusion rules mark matching alerts as Excluded before AI triage"
        title="Detection & Exclusion Rules"
      >
        {isAdmin && (
          <Button
            onClick={() => setEditing({ id: null, form: ruleToForm() })}
            size="sm"
            type="button"
          >
            <Plus size={15} /> New rule
          </Button>
        )}
      </PageHeader>
      <ErrorBanner message={error ?? actionError} />
      <Panel
        description={
          isAdmin
            ? undefined
            : "Read-only: only administrators can change rules."
        }
        title="Rules"
      >
        {!data ? (
          !error && <Loading />
        ) : data.rules.length === 0 ? (
          <EmptyState title="No rules defined" />
        ) : (
          <DataTable
            headers={[
              "Rule",
              "Type",
              "Severity",
              "Wazuh IDs",
              "MITRE",
              "State",
              ...(isAdmin ? ["Actions"] : []),
            ]}
          >
            {data.rules.map((rule) => (
              <tr key={rule.id}>
                <td className="max-w-sm">
                  <span className="font-semibold">
                    {rule.code} · {rule.name}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {rule.description}
                  </span>
                </td>
                <td>
                  <Badge
                    className={
                      rule.isExclusion
                        ? "border-slate-400/50 text-slate-300"
                        : ""
                    }
                  >
                    {rule.isExclusion ? "Exclusion" : "Detection"}
                  </Badge>
                </td>
                <td>
                  <SeverityBadge severity={rule.severity} />
                </td>
                <td className="max-w-40 break-words">
                  {rule.wazuhRuleIds.join(", ") || "—"}
                </td>
                <td>{rule.mitreTechniqueId ?? rule.mitreTactic ?? "—"}</td>
                <td>{rule.enabled ? "Enabled" : "Disabled"}</td>
                {isAdmin && (
                  <td>
                    <div className="flex gap-1">
                      <Button
                        onClick={() =>
                          void mutate(() =>
                            sendJson("/api/soc/rules", "PUT", {
                              id: rule.id,
                              enabled: !rule.enabled,
                            }),
                          )
                        }
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        {rule.enabled ? "Disable" : "Enable"}
                      </Button>
                      <Button
                        onClick={() =>
                          setEditing({ id: rule.id, form: ruleToForm(rule) })
                        }
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Edit
                      </Button>
                      <Button
                        onClick={() => {
                          if (window.confirm(`Delete rule ${rule.code}?`)) {
                            void mutate(() =>
                              sendJson(
                                `/api/soc/rules?id=${encodeURIComponent(rule.id)}`,
                                "DELETE",
                              ),
                            );
                          }
                        }}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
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
  const set = (patch: Partial<RuleForm>) =>
    setForm((f) => ({ ...f, ...patch }));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = parseRuleForm(form);
      await sendJson(
        "/api/soc/rules",
        id ? "PUT" : "POST",
        id ? { id, ...body } : body,
      );
      onSaved();
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  }

  const field = (
    key: keyof RuleForm &
      (
        | "code"
        | "name"
        | "category"
        | "description"
        | "conditions"
        | "wazuhRuleIds"
        | "mitreTactic"
        | "mitreTechnique"
        | "mitreTechniqueId"
      ),
    label: string,
    required = true,
  ) => (
    <label className="grid gap-1 text-sm">
      {label}
      <input
        className={inputClass}
        onChange={(e) => set({ [key]: e.target.value })}
        required={required}
        value={form[key]}
      />
    </label>
  );

  return (
    <Modal onClose={onClose} title={id ? "Edit rule" : "New rule"}>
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
        {field("code", "Code")}
        {field("name", "Name")}
        {field("category", "Category")}
        {field("wazuhRuleIds", "Wazuh rule IDs (comma separated)", false)}
        {field("description", "Description")}
        {field("conditions", "Conditions")}
        {field("mitreTactic", "MITRE tactic", false)}
        {field("mitreTechnique", "MITRE technique", false)}
        {field("mitreTechniqueId", "Technique ID (T1110)", false)}
        <div className="flex gap-2 self-end">
          <Select
            label="Severity"
            onChange={(severity) => set({ severity })}
            options={SEVERITIES}
            value={form.severity}
          />
          <Select
            label="Action"
            onChange={(action) => set({ action })}
            options={ACTIONS}
            value={form.action}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            checked={form.isExclusion}
            onChange={(e) => set({ isExclusion: e.target.checked })}
            type="checkbox"
          />
          Exclusion rule
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            checked={form.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
            type="checkbox"
          />
          Enabled
        </label>
        <Button className="sm:col-span-2" disabled={busy} type="submit">
          {busy ? "Saving…" : "Save rule"}
        </Button>
      </form>
    </Modal>
  );
}
