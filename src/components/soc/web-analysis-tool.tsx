"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { analyzeWebsite, Finding } from "@/server/soc/webAnalyzerService";

import { errorMessage, sendJson } from "./soc-utils";
import { Badge, ErrorBanner, inputClass, Panel, StatTile } from "./ui";

type Report = Awaited<ReturnType<typeof analyzeWebsite>>;

const TONES: Record<Finding["status"], string> = {
  pass: "border-emerald-500/40 text-emerald-300",
  fail: "border-rose-500/40 text-rose-300",
  warning: "border-amber-500/40 text-amber-300",
  info: "border-sky-500/40 text-sky-300",
};

function Findings({
  title,
  findings,
}: {
  title: string;
  findings: [string, Finding][];
}) {
  if (!findings.length) return null;
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <ul className="space-y-2 text-sm">
        {findings.map(([key, finding]) => (
          <li className="flex items-start gap-2" key={key}>
            <Badge className={TONES[finding.status]}>{finding.status}</Badge>
            <span className="min-w-0 break-words">
              {finding.message}
              {finding.details && (
                <span className="block text-xs whitespace-pre-wrap text-muted-foreground">
                  {finding.details}
                </span>
              )}
              {finding.remediation && (
                <span className="block text-xs text-primary">
                  {finding.remediation}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function WebAnalysisTool() {
  const [url, setUrl] = useState("");
  const [deep, setDeep] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function analyze() {
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const { data } = await sendJson<{ report: Report }>(
        "/api/soc/tools/web-analyze",
        "POST",
        {
          url,
          scanType: deep ? "deep" : "basic",
        },
      );
      setReport(data.report);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      description="Headers, cookies, TLS and content of a public website. Internal addresses are blocked."
      title="Web surface analyzer"
    >
      <form
        className="mb-4 flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void analyze();
        }}
      >
        <input
          aria-label="Website URL"
          className={`${inputClass} flex-1`}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com"
          required
          value={url}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            checked={deep}
            onChange={(e) => setDeep(e.target.checked)}
            type="checkbox"
          />
          Deep scan
        </label>
        <Button disabled={busy} size="sm" type="submit">
          {busy ? "Analyzing…" : "Analyze"}
        </Button>
      </form>
      <ErrorBanner message={error} />
      {report && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <StatTile
              hint="100 is best"
              label="Posture score"
              value={`${report.riskScore}/100`}
            />
            <StatTile
              hint={report.general.ip}
              label="HTTP status"
              value={report.general.status}
            />
            <StatTile
              label="Response time"
              value={`${report.general.durationMs} ms`}
            />
          </div>
          <Findings
            findings={[
              ["ssl", report.ssl],
              ["robots", report.robots],
            ]}
            title="Transport and crawling"
          />
          <Findings
            findings={Object.entries(report.headers)}
            title="Security headers"
          />
          <Findings
            findings={report.cookies.map((f, i) => [String(i), f])}
            title="Cookies"
          />
          <Findings
            findings={report.supplyChain.map((f, i) => [String(i), f])}
            title="Supply chain"
          />
          <Findings
            findings={report.content.map((f, i) => [String(i), f])}
            title="Discovered paths"
          />
          <Findings
            findings={report.tech.map((f, i) => [String(i), f])}
            title="Technology"
          />
        </div>
      )}
    </Panel>
  );
}
