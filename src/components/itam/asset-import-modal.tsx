"use client";

import { AlertTriangle, CheckCircle2, Download, Upload } from "lucide-react";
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
  errors: Array<{ rowNumber: number; assetTag: string; message: string }>;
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
  mode: ImportMode,
  dryRun: boolean,
  skipInvalid: boolean,
  signal?: AbortSignal,
): Promise<ImportResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("mode", mode);
  form.append("dryRun", dryRun ? "true" : "false");
  form.append("skipInvalid", skipInvalid ? "true" : "false");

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
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [completed, setCompleted] = useState<ImportResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string>();
  const previewAbortRef = useRef<AbortController | null>(null);

  function runPreview(nextFile: File | null, nextMode: ImportMode) {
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
    submitImport(nextFile, nextMode, true, false, controller.signal)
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
  const canConfirm = Boolean(file && preview && !loadingPreview && !importing && actionableCount > 0 && !blockedByErrors);

  async function handleConfirm() {
    if (!file) return;
    setImporting(true);
    setError(undefined);
    try {
      const result = await submitImport(file, mode, false, skipInvalid);
      setCompleted(result);
      onImported();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not import CSV.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <Modal onClose={onClose} title="Import IT Assets from CSV">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 p-3 text-sm">
          <p className="text-muted-foreground">
            Required columns: <strong>Asset Tag</strong>, <strong>Name</strong>, <strong>Category</strong>. Supports UTF-8 CSV (comma or semicolon), up to 2,000 rows / 2 MB.
          </p>
          <a className={buttonVariants({ variant: "outline", size: "sm" })} download href="/api/assets/import">
            <Download size={14} />Download template
          </a>
        </div>

        {completed ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-400/40 bg-emerald-400/10 p-4 text-sm">
              <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-400" size={18} />
              <div>
                <p className="font-semibold">Import completed</p>
                <p className="mt-1 text-muted-foreground">
                  Created <strong>{completed.created}</strong>, updated <strong>{completed.updated}</strong>, skipped <strong>{completed.skipped}</strong>, failed <strong>{completed.failed}</strong> (out of {completed.totalRows} row{completed.totalRows === 1 ? "" : "s"}).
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
                  className={`${inputClass} py-2.5`}
                  onChange={(event) => {
                    const selected = event.target.files?.[0] ?? null;
                    setSkipInvalid(false);
                    setFile(selected);
                    runPreview(selected, mode);
                  }}
                  type="file"
                />
              </Field>
              <Field label="Duplicate Asset Tag behavior">
                <Select
                  onChange={(event) => {
                    const nextMode = event.target.value as ImportMode;
                    setMode(nextMode);
                    runPreview(file, nextMode);
                  }}
                  options={[
                    { value: "upsert", label: "Create new & update existing" },
                    { value: "create_only", label: "Create new only (skip existing)" },
                  ]}
                  value={mode}
                />
              </Field>
            </div>

            {error && <ErrorNotice error={error} />}
            {loadingPreview && <p className="text-sm text-muted-foreground">Validating CSV and building preview…</p>}

            {preview && !loadingPreview && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge>{preview.totalRows} total</Badge>
                  <Badge tone="green">{preview.created} to create</Badge>
                  <Badge tone="blue">{preview.updated} to update</Badge>
                  <Badge tone="gray">{preview.skipped} to skip</Badge>
                  {preview.failed > 0 && <Badge tone="red">{preview.failed} error{preview.failed === 1 ? "" : "s"}</Badge>}
                </div>

                {preview.errors.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-red-400/40 bg-red-400/10 p-3 text-sm">
                    <div className="flex items-center gap-2 font-semibold text-red-300">
                      <AlertTriangle size={16} />
                      <span>Validation errors ({preview.errors.length})</span>
                    </div>
                    <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-red-200">
                      {preview.errors.map((err, idx) => (
                        <li key={`${err.rowNumber}-${idx}`}>
                          <strong>Row {err.rowNumber}</strong>
                          {err.assetTag ? ` (${err.assetTag})` : ""}: {err.message}
                        </li>
                      ))}
                    </ul>
                    {actionableCount > 0 && (
                      <label className="flex items-center gap-2 pt-1 text-xs text-foreground">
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
                              ? <span className="text-red-300">{row.error}</span>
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
