"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { DeviceLinksSnapshot } from "@/server/soc/deviceReconciliationService";

import { linuxInstallCommand, linuxInstallScript, windowsInstallCommand } from "./enrollCommands";

const FIELD = "h-11 w-full rounded-xl border bg-background px-3 text-sm";

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      aria-label={title}
      className="m-auto max-h-[90vh] w-[min(92vw,46rem)] overflow-y-auto rounded-2xl border bg-card p-6 text-card-foreground backdrop:bg-black/70"
      onClose={onClose}
      ref={ref}
    >
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 className="text-xl font-bold">{title}</h2>
        <Button onClick={onClose} size="sm" type="button" variant="ghost">
          Close
        </Button>
      </div>
      {children}
    </dialog>
  );
}

export function LinkModal({
  snapshot,
  initial,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  snapshot: DeviceLinksSnapshot;
  initial: { deviceInstanceId?: string; wazuhAgentId?: string };
  busy: boolean;
  error: string;
  onSubmit: (deviceInstanceId: string, wazuhAgentId: string) => void;
  onClose: () => void;
}) {
  const [deviceInstanceId, setDevice] = useState(initial.deviceInstanceId ?? "");
  const [wazuhAgentId, setAgent] = useState(initial.wazuhAgentId ?? "");
  const replaces = snapshot.linked.some(
    (link) => link.device.id === deviceInstanceId || link.wazuhAgentId === wazuhAgentId,
  );

  return (
    <Modal onClose={onClose} title="Link device to Wazuh agent">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(deviceInstanceId, wazuhAgentId);
        }}
      >
        <label className="block space-y-1 text-sm">
          <span className="font-semibold">Digital Twin device</span>
          <select className={FIELD} onChange={(e) => setDevice(e.target.value)} required value={deviceInstanceId}>
            <option value="">Select a device</option>
            {snapshot.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.hostname} · {d.managementIp ?? "no IP"} · {d.scenarioName}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-sm">
          <span className="font-semibold">Wazuh agent</span>
          {snapshot.wazuhAvailable ? (
            <select className={FIELD} onChange={(e) => setAgent(e.target.value)} required value={wazuhAgentId}>
              <option value="">Select an agent</option>
              {snapshot.agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.id} · {a.name} · {a.ip ?? "no IP"}
                </option>
              ))}
            </select>
          ) : (
            <input
              className={FIELD}
              inputMode="numeric"
              onChange={(e) => setAgent(e.target.value)}
              pattern="\d{1,8}"
              placeholder="Agent ID (Wazuh is unreachable, so it cannot be verified)"
              required
              value={wazuhAgentId}
            />
          )}
        </label>
        {replaces && <p className="text-sm text-amber-500">The existing link for this device or agent will be replaced.</p>}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <Button disabled={busy} type="submit">
          {busy ? "Saving…" : "Link"}
        </Button>
      </form>
    </Modal>
  );
}

function downloadShellScript(filename: string, rawScript: string) {
  const lf = rawScript.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blob = new Blob([lf], { type: "text/x-shellscript;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function CommandBlock({
  title,
  command,
  hint,
  download,
}: {
  title: string;
  command: string | null;
  hint: string;
  download?: { filename: string; content: string | null };
}) {
  const [status, setStatus] = useState("");
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Copied");
    } catch {
      setStatus("Copy failed: select the text manually");
    }
  }
  const canDownload = Boolean(download?.content);
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{title}</h3>
        <div className="flex items-center gap-2">
          {canDownload && download?.content && (
            <Button
              onClick={() => downloadShellScript(download.filename, download.content!)}
              size="sm"
              type="button"
              variant="outline"
            >
              Download .sh
            </Button>
          )}
          {command && (
            <Button onClick={() => void copy(command)} size="sm" type="button" variant="outline">
              {status || "Copy"}
            </Button>
          )}
        </div>
      </div>
      {canDownload && download && (
        <p className="text-xs text-muted-foreground">
          Run: <code className="font-mono text-foreground">sudo bash {download.filename}</code> · Do not open and re-save this file in a Windows text editor (must keep LF line endings).
        </p>
      )}
      {command ? (
        <pre className="overflow-x-auto rounded-xl border bg-background p-3 text-xs">{command}</pre>
      ) : (
        <p className="text-sm text-muted-foreground">{hint}</p>
      )}
    </section>
  );
}

export function EnrollModal({
  enrollment,
  onClose,
}: {
  enrollment: DeviceLinksSnapshot["enrollment"];
  onClose: () => void;
}) {
  const [host, setHost] = useState(enrollment.managerHost ?? "");
  const [version, setVersion] = useState(enrollment.managerVersion ?? "");

  return (
    <Modal onClose={onClose} title="Enroll device">
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1 text-sm">
            <span className="font-semibold">Wazuh Manager host</span>
            <input className={FIELD} onChange={(e) => setHost(e.target.value.trim())} placeholder="Hostname or IP" value={host} />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-semibold">Agent version (not newer than the Manager)</span>
            <input className={FIELD} onChange={(e) => setVersion(e.target.value.trim())} placeholder="4.x.y" value={version} />
          </label>
        </div>
        <CommandBlock
          command={linuxInstallCommand(host, version)}
          download={{
            filename: "pace-wazuh-agent.sh",
            content: linuxInstallScript(host, version),
          }}
          hint="Enter a valid Manager host (and a full x.y.z version, or leave it empty)."
          title="Ubuntu / Debian"
        />
        <CommandBlock
          command={windowsInstallCommand(host, version)}
          hint="Enter a valid Manager host and a full x.y.z version."
          title="Windows (PowerShell as Administrator)"
        />
      </div>
    </Modal>
  );
}
