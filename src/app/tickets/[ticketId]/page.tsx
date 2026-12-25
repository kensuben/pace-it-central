"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";

import { AppShell } from "@/components/app-shell";
import { apiRequest, type CurrentUser, useResource, useUser } from "@/components/itam/api";
import { confirmDelete } from "@/components/itam/delete";
import { canEditItam, canEditTickets, formatDateTime, humanize, safeExternalUrl, TICKET_PRIORITIES, TICKET_STATUSES, toPayload } from "@/components/itam/format";
import { SourceBadge, TicketPriorityBadge, TicketStatusBadge } from "@/components/itam/status-badges";
import { AssigneeSelect, TicketFormModal } from "@/components/itam/ticket-form-modal";
import type { DeviceOption, Ticket } from "@/components/itam/types";
import { ErrorNotice, Field, linkClass, PageHeader, ReadOnlyNotice, Select, Skeleton, textareaClass, useFields } from "@/components/itam/ui";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** Quick status/priority/assignee/resolution editor. Remounted whenever the ticket changes. */
function Workflow({ ticket, user, onSaved }: { ticket: Ticket; user: CurrentUser; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const { values, bind } = useFields(() => ({
    status: ticket.status as string,
    priority: ticket.priority as string,
    assigneeId: ticket.assigneeId ?? "",
    resolutionNote: ticket.resolutionNote ?? "",
  }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    try {
      // Send only what changed so an untouched (possibly inactive) assignee is not re-validated.
      const body = toPayload(values);
      if (values.assigneeId === (ticket.assigneeId ?? "")) delete body.assigneeId;
      await apiRequest(`/api/tickets/${ticket.id}`, { method: "PATCH", body });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save.");
    }
    setSaving(false);
  }

  return (
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <Field label="Status"><Select options={TICKET_STATUSES.map((value) => ({ value, label: humanize(value) }))} {...bind("status")} /></Field>
      <Field label="Priority"><Select options={TICKET_PRIORITIES.map((value) => ({ value, label: humanize(value) }))} {...bind("priority")} /></Field>
      <Field label="Assignee"><AssigneeSelect current={ticket.assignee} user={user} {...bind("assigneeId")} /></Field>
      <Field label="Resolution note"><textarea className={textareaClass} maxLength={10000} {...bind("resolutionNote")} /></Field>
      {error && <ErrorNotice error={error} />}
      <Button disabled={saving} type="submit">{saving ? "Saving…" : "Save changes"}</Button>
    </form>
  );
}

export default function TicketDetailPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const router = useRouter();
  const user = useUser();
  const [editing, setEditing] = useState(false);
  const id = encodeURIComponent(ticketId);
  const resource = useResource<Ticket>(`/api/tickets/${id}`);
  const ticket = resource.data?.id === ticketId ? resource.data : undefined;
  const devices = useResource<DeviceOption[]>(ticket?.deviceInstanceId ? "/api/inventory" : null);
  const device = devices.data?.find((item) => item.id === ticket?.deviceInstanceId);
  const canEdit = canEditTickets(user?.role);
  const back = { href: "/tickets", label: "All tickets" };

  async function remove() {
    if (await confirmDelete(`/api/tickets/${id}`, `ticket #${ticket?.ticketNumber}`)) router.push("/tickets");
  }

  if (!ticket) {
    return (
      <AppShell>
        <div className="space-y-6">
          <PageHeader back={back} title="Ticket" />
          {resource.error ? <ErrorNotice error={resource.error} onRetry={resource.reload} /> : <Skeleton rows={6} />}
        </div>
      </AppShell>
    );
  }

  const external = safeExternalUrl(ticket.externalUrl);
  const linkButton = buttonVariants({ size: "sm", variant: "outline" });
  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader back={back} description={`Opened ${formatDateTime(ticket.createdAt)}${ticket.createdBy ? ` by ${ticket.createdBy.name}` : ""}`} title={`#${ticket.ticketNumber} ${ticket.title}`}>
          {canEdit && <Button onClick={() => setEditing(true)} type="button">Edit</Button>}
          {canEditItam(user?.role) && <Button onClick={() => void remove()} type="button" variant="destructive">Delete</Button>}
        </PageHeader>
        <div className="flex flex-wrap gap-2">
          <TicketStatusBadge status={ticket.status} />
          <TicketPriorityBadge priority={ticket.priority} />
          <SourceBadge source={ticket.source} />
        </div>
        {user && !canEdit && <ReadOnlyNotice />}
        {resource.error && <ErrorNotice error={resource.error} onRetry={resource.reload} />}

        <div className="grid items-start gap-4 lg:grid-cols-[2fr_1fr]">
          <div className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Description</CardTitle></CardHeader>
              <CardContent><p className="text-sm break-words whitespace-pre-wrap">{ticket.description}</p></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Related records</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap items-center gap-2">
                {ticket.socCaseId && <Link className={linkButton} href={`/soc/cases/${ticket.socCaseId}`}>SOC Case</Link>}
                {device && <Link className={linkButton} href={`/inventory/${device.id}?scenarioId=${encodeURIComponent(device.scenarioId)}`}>Device: {device.hostname}</Link>}
                {ticket.assetProfileId && <Link className={linkButton} href={`/assets/${ticket.assetProfileId}`}>Asset</Link>}
                {external && <a className={linkClass} href={external} rel="noopener noreferrer" target="_blank">Open in {ticket.externalSource ?? "external system"} {ticket.externalId} ↗</a>}
                {!ticket.socCaseId && !ticket.deviceInstanceId && !ticket.assetProfileId && !external && <p className="text-sm text-muted-foreground">No linked records.</p>}
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader><CardTitle>Workflow</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {canEdit && user ? <Workflow key={ticket.updatedAt} onSaved={resource.reload} ticket={ticket} user={user} /> : (
                <div className="space-y-2 text-sm">
                  <p>Assignee: {ticket.assignee?.name ?? "Unassigned"}</p>
                  <p className="whitespace-pre-wrap">Resolution: {ticket.resolutionNote ?? "—"}</p>
                </div>
              )}
              <p className="border-t pt-3 text-xs text-muted-foreground">Resolved: {formatDateTime(ticket.resolvedAt)}<br />Closed: {formatDateTime(ticket.closedAt)}</p>
            </CardContent>
          </Card>
        </div>
      </div>
      {editing && user && <TicketFormModal onClose={() => setEditing(false)} onSaved={resource.reload} ticket={ticket} user={user} />}
    </AppShell>
  );
}
