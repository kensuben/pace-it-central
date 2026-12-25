"use client";

import { AlertTriangle, Clock, Loader2, Plus, Sparkles, Ticket as TicketIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { AppShell } from "@/components/app-shell";
import { useResource, useUser } from "@/components/itam/api";
import { buildQuery, canEditTickets, formatDateTime, humanize, safeExternalUrl, TICKET_PRIORITIES, TICKET_SOURCES, TICKET_STATUSES } from "@/components/itam/format";
import { Badge, SourceBadge, TicketPriorityBadge, TicketStatusBadge } from "@/components/itam/status-badges";
import { TicketFormModal } from "@/components/itam/ticket-form-modal";
import type { Ticket } from "@/components/itam/types";
import { DataTable, EmptyState, ErrorNotice, inputClass, KpiStrip, linkClass, PageHeader, Pager, ReadOnlyNotice, Select, Skeleton } from "@/components/itam/ui";
import { Button } from "@/components/ui/button";

const PAGE_SIZE = 50;
const NO_FILTERS = { search: "", status: "", priority: "", source: "" };

/** Total number of tickets matching one filter. */
function useTicketCount(query: string) {
  const resource = useResource<Ticket[]>(`/api/tickets?pageSize=1&${query}`);
  return { value: resource.data ? Number(resource.meta.total ?? 0) : undefined, reload: resource.reload };
}

const options = (values: readonly string[]) => values.map((value) => ({ value, label: humanize(value) }));

export default function TicketsPage() {
  const user = useUser();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const tickets = useResource<Ticket[]>(`/api/tickets${buildQuery({ ...filters, page, pageSize: PAGE_SIZE })}`);
  const open = useTicketCount("status=OPEN");
  const inProgress = useTicketCount("status=IN_PROGRESS");
  const waiting = useTicketCount("status=WAITING");
  const soc = useTicketCount("source=SOC_AI");
  const critical = useTicketCount("priority=CRITICAL");
  const high = useTicketCount("priority=HIGH");
  const canEdit = canEditTickets(user?.role);
  const filtered = Object.values(filters).some(Boolean);

  const update = (patch: Partial<typeof NO_FILTERS>) => { setFilters((current) => ({ ...current, ...patch })); setPage(1); };
  const reload = () => { for (const resource of [tickets, open, inProgress, waiting, soc, critical, high]) resource.reload(); };

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader description="IT service requests and SOC incidents." eyebrow="IT Service Management" title="Tickets">
          {canEdit && <Button onClick={() => setCreating(true)} type="button"><Plus size={16} />Create Ticket</Button>}
        </PageHeader>
        {user && !canEdit && <ReadOnlyNotice />}
        <KpiStrip items={[
          { label: "Open", value: open.value, icon: <TicketIcon size={17} />, tone: "blue" },
          { label: "In progress", value: inProgress.value, icon: <Loader2 size={17} />, tone: "cyan" },
          { label: "Waiting", value: waiting.value, icon: <Clock size={17} />, tone: "amber" },
          { label: "SOC AI tickets", value: soc.value, hint: "All statuses", icon: <Sparkles size={17} />, tone: "emerald" },
          { label: "Critical / High", value: critical.value === undefined || high.value === undefined ? undefined : critical.value + high.value, hint: "All statuses", icon: <AlertTriangle size={17} />, tone: "rose" },
        ]} />
        <div className="grid gap-2 sm:grid-cols-4">
          <input aria-label="Search tickets" className={inputClass} maxLength={200} onChange={(event) => update({ search: event.target.value })} placeholder="Search title, text or #number…" type="search" value={filters.search} />
          <Select aria-label="Status" empty="All statuses" onChange={(event) => update({ status: event.target.value })} options={options(TICKET_STATUSES)} value={filters.status} />
          <Select aria-label="Priority" empty="All priorities" onChange={(event) => update({ priority: event.target.value })} options={options(TICKET_PRIORITIES)} value={filters.priority} />
          <Select aria-label="Source" empty="All sources" onChange={(event) => update({ source: event.target.value })} options={options(TICKET_SOURCES)} value={filters.source} />
        </div>

        {tickets.error ? <ErrorNotice error={tickets.error} onRetry={tickets.reload} />
          : tickets.loading || !tickets.data ? <Skeleton />
          : tickets.data.length === 0 ? (
            filtered ? (
              <EmptyState title="No tickets match these filters"><Button onClick={() => update(NO_FILTERS)} type="button" variant="outline">Clear filters</Button></EmptyState>
            ) : (
              <EmptyState description="Tickets raised by your team, SOC AI or a connected GLPI / Jira appear here." title="No tickets yet">
                {canEdit && <Button onClick={() => setCreating(true)} type="button">Create your first ticket</Button>}
                {user?.role === "ADMIN" && <Link className={linkClass} href="/admin/integrations">Configure GLPI / Jira connector</Link>}
              </EmptyState>
            )
          ) : (
            <>
              <DataTable headers={["Ticket", "Priority", "Status", "Source", "Assignee", "Created"]}>
                {tickets.data.map((ticket) => {
                  const external = safeExternalUrl(ticket.externalUrl);
                  return (
                    <tr className="hover:bg-muted/30" key={ticket.id}>
                      <td>
                        <Link className={linkClass} href={`/tickets/${ticket.id}`}>#{ticket.ticketNumber} {ticket.title}</Link>
                        {external && <a className="mt-1 block w-fit" href={external} rel="noopener noreferrer" target="_blank"><Badge tone="violet">{ticket.externalSource ?? "External"} {ticket.externalId} ↗</Badge></a>}
                      </td>
                      <td><TicketPriorityBadge priority={ticket.priority} /></td>
                      <td><TicketStatusBadge status={ticket.status} /></td>
                      <td><SourceBadge source={ticket.source} /></td>
                      <td>{ticket.assignee?.name ?? "Unassigned"}</td>
                      <td>{formatDateTime(ticket.createdAt)}</td>
                    </tr>
                  );
                })}
              </DataTable>
              <Pager onChange={setPage} page={page} pageSize={PAGE_SIZE} total={Number(tickets.meta.total ?? 0)} />
            </>
          )}
      </div>
      {creating && user && <TicketFormModal onClose={() => setCreating(false)} onSaved={reload} user={user} />}
    </AppShell>
  );
}
