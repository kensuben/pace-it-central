"use client";

import { BookOpenCheck, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { RemediationAdvice, RemediationRequestInput } from "@/server/ai/remediationAdvisor";

import { errorMessage, formatDuration, sendJson } from "./soc-utils";
import { Badge, ErrorBanner } from "./ui";
import { useElapsed } from "./use-elapsed";

type Advice = RemediationAdvice & { kevCves: string[]; kevComplete: boolean };

export function RemediationPanel({ request }: { request: RemediationRequestInput }) {
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [timing, setTiming] = useState<{
    ok: boolean;
    totalMs: number;
    serverMs?: number;
  } | null>(null);
  const elapsed = useElapsed();

  async function suggest() {
    setBusy(true);
    setError(null);
    setTiming(null);
    elapsed.start();
    try {
      const { data, meta } = await sendJson<Advice>(
        "/api/soc/ai/remediation",
        "POST",
        request,
      );
      const totalMs = elapsed.stop();
      const serverMs =
        typeof meta.durationMs === "number" &&
        Number.isFinite(meta.durationMs) &&
        meta.durationMs >= 0
          ? meta.durationMs
          : undefined;
      setTiming({ ok: true, totalMs, serverMs });
      setAdvice(data);
    } catch (failure) {
      const totalMs = elapsed.stop();
      setTiming({ ok: false, totalMs });
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={() => void suggest()} size="sm" type="button" variant="outline">
          <BookOpenCheck size={15} />
          {busy ? "Searching playbooks…" : advice ? "Suggest again" : "Suggest fix from playbooks"}
        </Button>
        {busy && (
          <span className="text-xs tabular-nums text-muted-foreground">
            Elapsed {formatDuration(elapsed.elapsedMs)}
          </span>
        )}
        {!busy && timing && (
          <span
            aria-live="polite"
            className="text-xs tabular-nums text-muted-foreground"
            role="status"
          >
            {timing.ok
              ? `Completed in ${formatDuration(timing.totalMs)}${
                  timing.serverMs !== undefined
                    ? ` · AI ${formatDuration(timing.serverMs)}`
                    : ""
                }`
              : `Failed after ${formatDuration(timing.totalMs)}`}
          </span>
        )}
      </div>
      {busy && <p className="text-xs text-muted-foreground">The local model can take up to a few minutes.</p>}
      {advice && <AdviceView advice={advice} />}
    </div>
  );
}

function Lines({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function AdviceView({ advice }: { advice: Advice }) {
  return (
    <div className="space-y-4">
      <p className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
        <TriangleAlert className="mt-0.5 shrink-0" size={14} />
        <span>
          {advice.grounded
            ? "AI suggestion. Check every command before running it, and take a backup first."
            : "No playbook matched. This is the model's general knowledge: verify it with the vendor before acting."}
        </span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {advice.playbooks.map((id) => (
          <Badge key={id}>{id}</Badge>
        ))}
        {advice.kevCves.map((cve) => (
          <Badge key={cve}>KEV: {cve}</Badge>
        ))}
        {!advice.kevComplete && <Badge>KEV check incomplete</Badge>}
      </div>
      <p className="text-sm">{advice.summary}</p>
      <Lines items={advice.immediate} title="Do first" />
      {advice.steps.length > 0 && (
        <section>
          <h3 className="mb-1 text-sm font-semibold">Steps</h3>
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            {advice.steps.map((step, index) => (
              <li key={index}>
                {step.action}
                {step.command && (
                  <code className="mt-1 block rounded-lg border bg-background p-2 text-xs break-all whitespace-pre-wrap">
                    {step.command}
                  </code>
                )}
                {step.commandRemoved && (
                  <span className="mt-1 block text-xs text-rose-300">
                    A command was removed because it could destroy data or weaken protection.
                  </span>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      <Lines items={advice.verify} title="Verify" />
      <Lines items={advice.rollback} title="Roll back" />
      <Lines items={advice.missingInfo} title="Still needed" />
    </div>
  );
}
