"use client";

import { type CurrentUser, useResource } from "./api";
import { humanize, TICKET_PRIORITIES, TICKET_STATUSES, toPayload } from "./format";
import type { Asset, DeviceOption, SocCaseOption, Ticket } from "./types";
import { Field, FormModal, inputClass, Select, textareaClass, useFields } from "./ui";

export function TicketFormModal({ ticket, assetId, user, onClose, onSaved }: {
  ticket?: Ticket;
  /** Preselected asset for a new ticket. */
  assetId?: string;
  user: CurrentUser;
  onClose: () => void;
  onSaved: () => void;
}) {
  const assets = useResource<Asset[]>("/api/assets?pageSize=200");
  const devices = useResource<DeviceOption[]>("/api/inventory");
  const cases = useResource<SocCaseOption[]>("/api/soc/cases?limit=100");
  const { values, bind } = useFields(() => ({
    title: ticket?.title ?? "",
    description: ticket?.description ?? "",
    priority: ticket?.priority ?? "MEDIUM",
    status: ticket?.status ?? "OPEN",
    assetProfileId: ticket?.assetProfileId ?? assetId ?? "",
    deviceInstanceId: ticket?.deviceInstanceId ?? "",
    socCaseId: ticket?.socCaseId ?? "",
    assigneeId: ticket?.assigneeId ?? "",
  }));

  return (
    <FormModal
      onClose={onClose}
      onSaved={onSaved}
      save={() => {
        const body = toPayload(values);
        // Leave an untouched assignee out so a since-deactivated user does not block other edits.
        if (ticket && values.assigneeId === (ticket.assigneeId ?? "")) delete body.assigneeId;
        return { url: ticket ? `/api/tickets/${ticket.id}` : "/api/tickets", method: ticket ? "PATCH" : "POST", body };
      }}
      title={ticket ? `Edit ticket #${ticket.ticketNumber}` : "Create ticket"}
    >
      <Field label="Title *" wide><input className={inputClass} maxLength={300} required {...bind("title")} /></Field>
      <Field label="Description *" wide><textarea className={textareaClass} maxLength={10000} required {...bind("description")} /></Field>
      <Field label="Priority"><Select options={TICKET_PRIORITIES.map((value) => ({ value, label: humanize(value) }))} {...bind("priority")} /></Field>
      <Field label="Status"><Select options={TICKET_STATUSES.map((value) => ({ value, label: humanize(value) }))} {...bind("status")} /></Field>
      <Field label="Asset">
        <Select empty="None" options={(assets.data ?? []).map((asset) => ({ value: asset.id, label: `${asset.assetTag} · ${asset.name}` }))} {...bind("assetProfileId")} />
      </Field>
      <Field label="Digital Twin device">
        <Select empty="None" options={(devices.data ?? []).map((device) => ({ value: device.id, label: `${device.hostname} · ${device.displayName}` }))} {...bind("deviceInstanceId")} />
      </Field>
      <Field label="SOC case">
        <Select empty="None" options={(cases.data ?? []).map((item) => ({ value: item.id, label: `#${item.caseNumber} ${item.title}` }))} {...bind("socCaseId")} />
      </Field>
      <Field label="Assignee"><AssigneeSelect current={ticket?.assignee} user={user} {...bind("assigneeId")} /></Field>
    </FormModal>
  );
}

/** There is no assignable-user directory API yet: offer the current assignee and yourself. */
export function AssigneeSelect({ current, user, ...props }: React.ComponentProps<"select"> & { current?: Ticket["assignee"]; user: CurrentUser }) {
  const options = current ? [{ value: current.id, label: current.name }] : [];
  if (current?.id !== user.id) options.push({ value: user.id, label: `${user.name} (me)` });
  return <Select empty="Unassigned" options={options} {...props} />;
}
