"use client";

import { useState } from "react";

import { useResource } from "@/components/itam/api";
import { buildQuery } from "@/components/itam/format";
import { DataTable, EmptyState, ErrorNotice, inputClass, PageHeader, Pager, Skeleton } from "@/components/itam/ui";

const PAGE_SIZE = 50;

interface Entry {
  id: string;
  timestamp: string;
  action: string;
  entityType: string;
  entityId: string;
  actorId: string;
  actorUserId: string | null;
  actorUser: { username: string; name: string } | null;
  beforeJson: unknown;
  afterJson: unknown;
}

const FILTERS = [
  ["search", "Search"],
  ["action", "Action"],
  ["entityType", "Entity type (exact)"],
  ["actorUserId", "Actor user ID"],
] as const;

export function AuditViewer() {
  const [filters, setFilters] = useState({ search: "", action: "", entityType: "", actorUserId: "" });
  const [page, setPage] = useState(1);
  const logs = useResource<Entry[]>(`/api/admin/audit${buildQuery({ ...filters, page, limit: PAGE_SIZE })}`);
  const filtered = Object.values(filters).some(Boolean);

  return (
    <div className="space-y-6">
      <PageHeader description="Who changed what, and when." title="Audit Log" />
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {FILTERS.map(([key, label]) => (
          <input aria-label={label} className={inputClass} key={key} maxLength={200} onChange={(event) => { setFilters((current) => ({ ...current, [key]: event.target.value })); setPage(1); }} placeholder={label} type="search" value={filters[key]} />
        ))}
      </div>
      {logs.error ? <ErrorNotice error={logs.error} onRetry={logs.reload} />
        : logs.loading || !logs.data ? <Skeleton />
        : logs.data.length === 0 ? <EmptyState title={filtered ? "No entries match these filters" : "No audit entries yet"} />
        : (
          <>
            <DataTable headers={["Time", "Actor", "Action", "Entity", "Changes"]}>
              {logs.data.map((entry) => (
                <tr key={entry.id}>
                  <td className="whitespace-nowrap">{new Date(entry.timestamp).toLocaleString()}</td>
                  <td>{entry.actorUser?.name ?? entry.actorId}{entry.actorUser && <span className="block text-xs text-muted-foreground">{entry.actorUser.username}</span>}</td>
                  <td><code>{entry.action}</code></td>
                  <td>{entry.entityType}<span className="block text-xs break-all text-muted-foreground">{entry.entityId}</span></td>
                  <td className="max-w-md">
                    {entry.beforeJson == null && entry.afterJson == null ? "—" : (
                      <details>
                        <summary className="cursor-pointer font-semibold text-primary">View</summary>
                        {([["Before", entry.beforeJson], ["After", entry.afterJson]] as const).map(([label, value]) => value != null && (
                          <div key={label}>
                            <p className="mt-2 text-xs font-bold uppercase text-muted-foreground">{label}</p>
                            <pre className="max-h-72 overflow-auto rounded-lg bg-muted p-2 text-xs">{JSON.stringify(value, null, 2)}</pre>
                          </div>
                        ))}
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </DataTable>
            <Pager onChange={setPage} page={page} pageSize={PAGE_SIZE} total={Number(logs.meta.total ?? 0)} />
          </>
        )}
    </div>
  );
}
