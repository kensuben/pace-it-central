"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { EvidenceStats } from "@/server/ai/evidence";
import type { AiAnalysis } from "@/server/ai/types";

import { errorMessage, mitreTechniqueUrl, sendJson } from "./soc-utils";
import { ErrorBanner, SeverityBadge } from "./ui";

export type AnalyzeRequest =
  | { type: "alert"; data: Record<string, unknown> }
  | { type: "logs"; logs: unknown[] };

export function AiAnalysisPanel({ request }: { request: AnalyzeRequest }) {
  const [result, setResult] = useState<{
    analysis: AiAnalysis;
    model: string;
    evidence: EvidenceStats | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function analyze() {
    setBusy(true);
    setError(null);
    try {
      const { data, meta } = await sendJson<AiAnalysis>(
        "/api/soc/ai/analyze",
        "POST",
        request,
      );
      setResult({
        analysis: data,
        model: [meta.provider, meta.model].filter(Boolean).join(" · "),
        evidence: (meta.evidence as EvidenceStats | undefined) ?? null,
      });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} />
      <Button
        disabled={busy}
        onClick={() => void analyze()}
        size="sm"
        type="button"
      >
        <Sparkles size={15} />
        {busy ? "Analyzing…" : result ? "Analyze again" : "Analyze with AI"}
      </Button>
      {result?.evidence && (
        <p className="text-xs text-muted-foreground">
          Read {result.evidence.covered} of {result.evidence.received} events ({result.evidence.groups} distinct).
          {result.evidence.covered < result.evidence.received && " The rest did not fit the model: narrow the search to include them."}
        </p>
      )}
      {result && (
        <AnalysisView analysis={result.analysis} model={result.model} />
      )}
    </div>
  );
}

function TextList({ title, items }: { title: string; items: string[] }) {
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

function AnalysisView({
  analysis,
  model,
}: {
  analysis: AiAnalysis;
  model: string;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SeverityBadge severity={analysis.riskLevel} />
        <span className="text-sm font-semibold">
          Risk score {analysis.riskScore}/100
        </span>
        <span className="text-xs text-muted-foreground">{model}</span>
      </div>
      <p className="text-sm">{analysis.summary}</p>
      {analysis.threats.length > 0 && (
        <section>
          <h3 className="mb-1 text-sm font-semibold">Threats</h3>
          <ul className="space-y-2">
            {analysis.threats.map((threat, index) => {
              const url = threat.mitreId
                ? mitreTechniqueUrl(threat.mitreId)
                : null;
              return (
                <li className="rounded-xl border p-3 text-sm" key={index}>
                  <span className="font-semibold">{threat.name}</span>
                  {url && (
                    <a
                      className="ml-2 text-primary hover:underline"
                      href={url}
                      rel="noreferrer noopener"
                      target="_blank"
                    >
                      {threat.mitreId}
                    </a>
                  )}
                  <p className="text-muted-foreground">{threat.description}</p>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <TextList items={analysis.insights} title="Insights" />
      <TextList items={analysis.recommendations} title="Recommendations" />
    </div>
  );
}
