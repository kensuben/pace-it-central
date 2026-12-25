"use client";

import { AlertTriangle, Building2, CheckCircle2, Download, Info, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";

import { Badge, type Tone } from "./status-badges";
import { DataTable, ErrorNotice, Field, inputClass, Modal, Select } from "./ui";

type ImportMode = "upsert" | "create_only";
type ImportAction = "CREATE" | "UPDATE" | "SKIP" | "ERROR";

interface ImportResult {
  dryRun: boolean;
  mode: ImportMode;
  totalRows: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  autoCreatedUnits: number;
  errors: Array<{ rowNumber: number; assetTag: string; message: string }>;
  warnings: Array<{ rowNumber: number; assetTag: string; message: string }>;
  unitsToCreate: Array<{
    code: string;
    name: string;
    kind: "DEPARTMENT" | "LOCATION";
    parentName?: string | null;
  }>;
  preview: Array<{
    rowNumber: number;
    action: ImportAction;
    assetTag: string;
    name: string;
    category: string;
    status: string;
    owner?: string | null;
    department?: string | null;
    location?: string | null;
    error?: string;
  }>;
}

const ACTION_TONES: Record<ImportAction, Tone> = {
  CREATE: "green",
  UPDATE: "blue",
  SKIP: "gray",
  ERROR: "red",
};

async function submitImport(
  file: File,
  options: {
    mode: ImportMode;
    dryRun: boolean;
    skipInvalid: boolean;
    autoCreateUnits: boolean;
    strictRefs: boolean;
  },
  signal?: AbortSignal,
): Promise<ImportResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("mode", options.mode);
  form.append("dryRun", options.dryRun ? "true" : "false");
  form.append("skipInvalid", options.skipInvalid ? "true" : "false");
  form.append("autoCreateUnits", options.autoCreateUnits ? "true" : "false");
  form.append("strictRefs", options.strictRefs ? "true" : "false");

  const response = await fetch("/api/assets/import", {
    method: "POST",
    body: form,
    cache: "no-store",
    signal,
  });
  const payload = (await response.json().catch(() => null)) as
    | { data: ImportResult; errors?: Array<{ message: string }> }
    | null;
  if (!response.ok || !payload) {
    throw new Error(payload?.errors?.[0]?.message ?? "CSV import request failed.");
  }
  return payload.data;
}

export function AssetImportModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<ImportMode>("upsert");
  const [autoCreateUnits, setAutoCreateUnits] = useState(true);
  const [strictRefs, setStrictRefs] = useState(false);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [completed, setCompleted] = useState<ImportResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string>();
  const previewAbortRef = useRef<AbortController | null>(null);

  function runPreview(
    nextFile: File | null,
    nextOpts: { mode: ImportMode; autoCreateUnits: boolean; strictRefs: boolean },
  ) {
    previewAbortRef.current?.abort();
    setCompleted(null);
    setError(undefined);
    setPreview(null);
    if (!nextFile) {
      setLoadingPreview(false);
      return;
    }
    const controller = new AbortController();
    previewAbortRef.current = controller;
    setLoadingPreview(true);
    submitImport(
      nextFile,
      { ...nextOpts, dryRun: true, skipInvalid: false },
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) setPreview(result);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setPreview(null);
        setError(cause instanceof Error ? cause.message : "Could not validate CSV file.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingPreview(false);
      });
  }

  const actionableCount = preview ? preview.created + preview.updated : 0;
  const blockedByErrors = Boolean(preview && preview.errors.length > 0 && !skipInvalid);
  const canConfirm = Boolean(
    file && preview && !loadingPreview && !importing && actionableCount > 0 && !blockedByErrors,
  );

  async function handleConfirm() {
    if (!file) return;
    setImporting(true);
    setError(undefined);
    try {
      const result = await submitImport(file, {
        mode,
        dryRun: false,
        skipInvalid,
        autoCreateUnits,
        strictRefs,
      });
      setCompleted(result);
      onImported();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not import CSV.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <Modal onClose={onClose} size="wide" title="Import IT Assets from CSV">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-white/[0.03] p-3 text-sm">
          <p className="text-muted-foreground">
            Required columns: <strong className="text-foreground">Asset Tag</strong>,{" "}
            <strong className="text-foreground">Name</strong>,{" "}
            <strong className="text-foreground">Category</strong>. Supports UTF-8 CSV (comma or semicolon), up to 2,000 rows / 2 MB.
          </p>
          <a className={buttonVariants({ variant: "outline", size: "sm" })} download href="/api/assets/import">
            <Download size={14} />Download template
          </a>
        </div>

        {completed ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-400/35 bg-emerald-500/12 p-4 text-sm">
              <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-300" size={18} />
              <div>
                <p className="font-semibold text-foreground">Import completed</p>
                <p className="mt-1 text-muted-foreground">
                  Created <strong className="text-foreground">{completed.created}</strong>, updated{" "}
                  <strong className="text-foreground">{completed.updated}</strong>, skipped{" "}
                  <strong className="text-foreground">{completed.skipped}</strong>, failed{" "}
                  <strong className="text-foreground">{completed.failed}</strong> (out of{" "}
                  {completed.totalRows} row{completed.totalRows === 1 ? "" : "s"}).
                  {completed.autoCreatedUnits > 0 && (
                    <>
                      {" "}Auto-created <strong className="text-[#6ce0ff]">{completed.autoCreatedUnits}</strong>{" "}
                      location/department unit{completed.autoCreatedUnits === 1 ? "" : "s"}.
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <Button onClick={onClose} type="button">Close</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="CSV file *">
                <input
                  accept=".csv,text/csv"
                  className={`${inputClass} py-2`}
                  onChange={(event) => {
                    const selected = event.target.files?.[0] ?? null;
                    setSkipInvalid(false);
                    setFile(selected);
                    runPreview(selected, { mode, autoCreateUnits, strictRefs });
                  }}
                  type="file"
                />
              </Field>
              <Field label="Duplicate Asset Tag behavior">
                <Select
                  onChange={(event) => {
                    const nextMode = event.target.value as ImportMode;
                    setMode(nextMode);
                    runPreview(file, { mode: nextMode, autoCreateUnits, strictRefs });
                  }}
                  options={[
                    { value: "upsert", label: "Create new & update existing" },
                    { value: "create_only", label: "Create new only (skip existing)" },
                  ]}
                  value={mode}
                />
              </Field>
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-xl border border-border bg-white/[0.02] px-3.5 py-2.5 text-xs">
              <label className="flex cursor-pointer items-center gap-2 text-foreground">
                <input
                  checked={autoCreateUnits}
                  onChange={(event) => {
                    const next = event.target.checked;
                    setAutoCreateUnits(next);
                    runPreview(file, { mode, autoCreateUnits: next, strictRefs });
                  }}
                  type="checkbox"
                />
                <span>Auto-create missing Locations &amp; Departments</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
                <input
                  checked={strictRefs}
                  onChange={(event) => {
                    const next = event.target.checked;
                    setStrictRefs(next);
                    runPreview(file, { mode, autoCreateUnits, strictRefs: next });
                  }}
                  type="checkbox"
                />
                <span>Strict reference check (fail rows if Owner / Device Hostname not found)</span>
              </label>
            </div>

            {error && <ErrorNotice error={error} />}
            {loadingPreview && <p className="text-sm text-muted-foreground">Validating CSV and building preview…</p>}

            {preview && !loadingPreview && (
              <div className="space-y-3.5">
                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge>{preview.totalRows} total</Badge>
                  <Badge tone="green">{preview.created} to create</Badge>
                  <Badge tone="blue">{preview.updated} to update</Badge>
                  <Badge tone="gray">{preview.skipped} to skip</Badge>
                  {preview.unitsToCreate.length > 0 && (
                    <Badge tone="violet">{preview.unitsToCreate.length} new unit{preview.unitsToCreate.length === 1 ? "" : "s"}</Badge>
                  )}
                  {preview.warnings.length > 0 && (
                    <Badge tone="amber">{preview.warnings.length} warning{preview.warnings.length === 1 ? "" : "s"}</Badge>
                  )}
                  {preview.failed > 0 && (
                    <Badge tone="red">{preview.failed} error{preview.failed === 1 ? "" : "s"}</Badge>
                  )}
                </div>

                {preview.unitsToCreate.length > 0 && (
                  <div className="space-y-1.5 rounded-xl border border-[#2885f1]/35 bg-[#0047af]/15 p-3 text-xs">
                    <div className="flex items-center gap-2 font-semibold text-[#7cc2ff]">
                      <Building2 size={14} />
                      <span>
                        Will auto-create {preview.unitsToCreate.length} location/department unit
                        {preview.unitsToCreate.length === 1 ? "" : "s"} in Organization
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {preview.unitsToCreate.map((unit) => (
                        <span
                          className="rounded-md border border-[#59cbe8]/30 bg-[#0c1522]/70 px-2 py-0.5 font-mono text-[11px] text-[#caf1ff]"
                          key={`${unit.kind}-${unit.code}`}
                          title={unit.parentName ? `Under ${unit.parentName}` : undefined}
                        >
                          {unit.name}
                          {unit.parentName ? ` → ${unit.parentName}` : ""}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {preview.warnings.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-[#fecd42]/35 bg-[#fecd42]/10 p-3 text-sm">
                    <div className="flex items-center gap-2 font-semibold text-[#fecd42]">
                      <Info size={15} />
                      <span>Warnings ({preview.warnings.length} — non-blocking, rows will still import)</span>
                    </div>
                    <ul className="max-h-32 space-y-1 overflow-y-auto text-xs text-[#ffe78b]">
                      {preview.warnings.map((warn, idx) => (
                        <li key={`${warn.rowNumber}-${idx}`}>
                          <strong>Row {warn.rowNumber}</strong>
                          {warn.assetTag ? ` (${warn.assetTag})` : ""}: {warn.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {preview.errors.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-rose-400/40 bg-rose-500/12 p-3 text-sm">
                    <div className="flex items-center gap-2 font-semibold text-rose-300">
                      <AlertTriangle size={16} />
                      <span>Validation errors ({preview.errors.length})</span>
                    </div>
                    <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-rose-200">
                      {preview.errors.map((err, idx) => (
                        <li key={`${err.rowNumber}-${idx}`}>
                          <strong>Row {err.rowNumber}</strong>
                          {err.assetTag ? ` (${err.assetTag})` : ""}: {err.message}
                        </li>
                      ))}
                    </ul>
                    {actionableCount > 0 && (
                      <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-foreground">
                        <input
                          checked={skipInvalid}
                          onChange={(event) => setSkipInvalid(event.target.checked)}
                          type="checkbox"
                        />
                        Skip invalid rows and import valid rows only ({actionableCount} row{actionableCount === 1 ? "" : "s"})
                      </label>
                    )}
                  </div>
                )}

                {preview.preview.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">
                      Preview{preview.totalRows > preview.preview.length ? ` (first ${preview.preview.length} of ${preview.totalRows} rows)` : ""}
                    </p>
                    <DataTable headers={["Row", "Action", "Asset tag", "Name", "Category", "Status", "Owner / Dept / Location"]}>
                      {preview.preview.map((row) => (
                        <tr key={`${row.rowNumber}-${row.assetTag}`}>
                          <td className="tabular-nums text-muted-foreground">{row.rowNumber}</td>
                          <td><Badge tone={ACTION_TONES[row.action]}>{row.action}</Badge></td>
                          <td className="font-mono text-xs">{row.assetTag || "—"}</td>
                          <td>{row.name || "—"}</td>
                          <td>{row.category || "—"}</td>
                          <td>{row.status}</td>
                          <td className="text-xs text-muted-foreground">
                            {row.error
                              ? <span className="text-rose-300">{row.error}</span>
                              : [row.owner, row.department, row.location].filter(Boolean).join(" · ") || "—"}
                          </td>
                        </tr>
                      ))}
                    </DataTable>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button onClick={onClose} type="button" variant="outline">Cancel</Button>
              <Button disabled={!canConfirm} onClick={() => void handleConfirm()} type="button">
                <Upload size={16} />
                {importing ? "Importing…" : `Import ${actionableCount} asset${actionableCount === 1 ? "" : "s"}`}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
