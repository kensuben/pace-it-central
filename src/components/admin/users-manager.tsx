"use client";

import { Plus } from "lucide-react";
import { useState } from "react";

import { apiRequest, useResource, useUser } from "@/components/itam/api";
import { Badge } from "@/components/itam/status-badges";
import { DataTable, EmptyState, ErrorNotice, Field, FormModal, inputClass, PageHeader, Select, Skeleton, useFields } from "@/components/itam/ui";
import { Button } from "@/components/ui/button";

const ROLES = ["ADMIN", "SOC_ANALYST", "IT_ENGINEER", "VIEWER"] as const;
const ROLE_OPTIONS = ROLES.map((value) => ({ value, label: value.replace("_", " ") }));
const ROLE_TONES = { ADMIN: "violet", SOC_ANALYST: "blue", IT_ENGINEER: "green", VIEWER: undefined } as const;

interface AdminUser {
  id: string;
  username: string;
  email: string;
  name: string;
  role: (typeof ROLES)[number];
  isActive: boolean;
  lastLoginAt: string | null;
  totpEnabled?: boolean;
  totpEnabledAt?: string | null;
}

type Editing = { type: "create" } | { type: "edit" | "password"; user: AdminUser } | null;

export function UsersManager() {
  const me = useUser();
  const users = useResource<AdminUser[]>("/api/admin/users");
  const [editing, setEditing] = useState<Editing>(null);
  const [error, setError] = useState<string>();

  async function change(url: string, method: "PATCH" | "DELETE", body?: unknown) {
    setError(undefined);
    try {
      await apiRequest(url, { method, body });
      users.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change failed.");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader description="Accounts, roles and access. Deactivating a user or resetting a password signs them out everywhere." title="Users">
        <Button onClick={() => setEditing({ type: "create" })} type="button"><Plus size={16} />Create user</Button>
      </PageHeader>
      <p className="rounded-xl border bg-muted/40 px-4 py-2 text-sm text-muted-foreground">
        You cannot deactivate, demote or delete your own account, and at least one active administrator must remain.
      </p>
      {error && <ErrorNotice error={error} />}
      {users.error ? <ErrorNotice error={users.error} onRetry={users.reload} />
        : !users.data ? <Skeleton />
        : users.data.length === 0 ? <EmptyState title="No users yet" />
        : (
          <DataTable headers={["User", "Email", "Role", "2FA", "Active", "Last sign-in", ""]}>
            {users.data.map((user) => {
              const self = user.id === me?.id;
              const url = `/api/admin/users/${user.id}`;
              return (
                <tr key={user.id}>
                  <td><strong>{user.name}</strong>{self && <span className="ml-2"><Badge>You</Badge></span>}<span className="block text-xs text-muted-foreground">{user.username}</span></td>
                  <td>{user.email}</td>
                  <td><Badge tone={ROLE_TONES[user.role]}>{user.role.replace("_", " ")}</Badge></td>
                  <td>{user.totpEnabled ? <Badge tone="green">Enabled</Badge> : <Badge>Off</Badge>}</td>
                  <td>
                    <label className="flex items-center gap-2">
                      <input aria-label={`${user.username} is active`} checked={user.isActive} disabled={self || !me} onChange={(event) => void change(url, "PATCH", { isActive: event.target.checked })} type="checkbox" />
                      {user.isActive ? "Active" : "Inactive"}
                    </label>
                  </td>
                  <td>{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : "Never"}</td>
                  <td>
                    <div className="flex justify-end gap-2">
                      <Button onClick={() => setEditing({ type: "edit", user })} size="sm" type="button" variant="outline">Edit</Button>
                      <Button onClick={() => setEditing({ type: "password", user })} size="sm" type="button" variant="outline">Reset password</Button>
                      {user.totpEnabled && (
                        <Button onClick={() => { if (window.confirm(`Reset 2FA for ${user.username}? They will be signed out and must enroll again.`)) void change(url, "PATCH", { resetTotp: true }); }} size="sm" type="button" variant="outline">Reset 2FA</Button>
                      )}
                      <Button disabled={self || !me} onClick={() => { if (window.confirm(`Delete ${user.username}? This cannot be undone.`)) void change(url, "DELETE"); }} size="sm" type="button" variant="ghost">Delete</Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        )}
      {editing?.type === "create" && <CreateUser onClose={() => setEditing(null)} onSaved={users.reload} />}
      {editing?.type === "edit" && <EditUser onClose={() => setEditing(null)} onSaved={users.reload} self={editing.user.id === me?.id} user={editing.user} />}
      {editing?.type === "password" && <ResetPassword onClose={() => setEditing(null)} onSaved={users.reload} self={editing.user.id === me?.id} user={editing.user} />}
    </div>
  );
}

interface ModalProps { onClose: () => void; onSaved: () => void }

const passwordProps = { autoComplete: "new-password", className: inputClass, maxLength: 200, minLength: 10, required: true, type: "password" } as const;

function CreateUser(props: ModalProps) {
  const { values, bind } = useFields(() => ({ username: "", email: "", name: "", role: "VIEWER", password: "" }));
  return (
    <FormModal {...props} save={() => ({ url: "/api/admin/users", method: "POST", body: values })} title="Create user">
      <Field label="Username"><input autoComplete="off" className={inputClass} maxLength={64} minLength={3} pattern="[A-Za-z0-9._\-]+" required {...bind("username")} /></Field>
      <Field label="Full name"><input className={inputClass} maxLength={120} required {...bind("name")} /></Field>
      <Field label="Email"><input className={inputClass} maxLength={254} required type="email" {...bind("email")} /></Field>
      <Field label="Role"><Select options={ROLE_OPTIONS} {...bind("role")} /></Field>
      <Field label="Password (10+ characters)" wide><input {...passwordProps} {...bind("password")} /></Field>
    </FormModal>
  );
}

function EditUser({ user, self, ...props }: ModalProps & { user: AdminUser; self: boolean }) {
  const { values, bind } = useFields(() => ({ name: user.name, role: user.role as string }));
  return (
    <FormModal {...props} save={() => ({ url: `/api/admin/users/${user.id}`, method: "PATCH", body: self ? { name: values.name } : values })} title={`Edit ${user.username}`}>
      <Field label="Full name"><input className={inputClass} maxLength={120} required {...bind("name")} /></Field>
      <Field label={self ? "Role (your own role is locked)" : "Role"}><Select disabled={self} options={ROLE_OPTIONS} {...bind("role")} /></Field>
    </FormModal>
  );
}

function ResetPassword({ user, self, ...props }: ModalProps & { user: AdminUser; self: boolean }) {
  const { values, bind } = useFields(() => ({ newPassword: "" }));
  return (
    <FormModal {...props} save={() => ({ url: `/api/admin/users/${user.id}`, method: "PATCH", body: values })} title={`Reset password for ${user.username}`}>
      <Field label="New password (10+ characters)" wide><input {...passwordProps} {...bind("newPassword")} /></Field>
      {self && <p className="text-sm text-muted-foreground sm:col-span-2">This signs you out. Sign in again with the new password.</p>}
    </FormModal>
  );
}
