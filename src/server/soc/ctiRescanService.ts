import type { Prisma } from "@/generated/prisma/client";
import { getPrismaClient } from "@/server/db/client";

import { lookupCisaKev, lookupFirstEpssBatch } from "./ctiEnrichmentService";
import { notifyAlert } from "./notifierService";
import { computeReviewDueAt } from "./riskPolicyEngine";
import type { VulnCaseRollup } from "./vulnDedup";

/** Same boundary as the top EPSS band of the risk policy. */
const EPSS_ESCALATION = 0.5;

interface CtiRescanState {
  kevCveIds: string[];
  highEpssCveIds: string[];
  checkedAt: string;
}

/**
 * Re-checks the CVEs of open cases. Repeated findings are deduplicated before enrichment, so
 * without this a CVE that enters KEV after its case was opened would never escalate.
 */
export async function rescanOpenVulnerabilityCases(
  deps: { kev?: typeof lookupCisaKev; epss?: typeof lookupFirstEpssBatch; now?: Date } = {},
): Promise<{ cases: number; escalated: number; feedAvailable: boolean }> {
  const { kev = lookupCisaKev, epss = lookupFirstEpssBatch, now = new Date() } = deps;
  const prisma = getPrismaClient();
  const events = await prisma.socAlertEvent.findMany({
    where: { cveId: { not: null }, case: { status: { notIn: ["RESOLVED", "CLOSED"] } } },
    select: { cveId: true, caseId: true },
    distinct: ["caseId", "cveId"],
  });
  const byCase = new Map<string, string[]>();
  for (const { caseId, cveId } of events) {
    if (caseId && cveId) byCase.set(caseId, [...(byCase.get(caseId) ?? []), cveId.toUpperCase()]);
  }
  if (byCase.size === 0) return { cases: 0, escalated: 0, feedAvailable: true };

  const allCves = [...new Set([...byCase.values()].flat())];
  const probe = await kev(allCves[0]!);
  const feedAvailable = probe !== null;
  const listed = new Set<string>();
  if (feedAvailable) for (const cve of allCves) if (await kev(cve)) listed.add(cve);
  const scores = await epss(allCves);

  let escalated = 0;
  for (const [caseId, cves] of byCase) {
    const socCase = await prisma.socCase.findUnique({ where: { id: caseId } });
    if (!socCase || socCase.status === "RESOLVED" || socCase.status === "CLOSED") continue;
    const assessment = (socCase.assessmentJson ?? {}) as Record<string, unknown>;
    const rollup = assessment.vulnRollup as VulnCaseRollup | undefined;
    const previous = assessment.ctiRescan as CtiRescanState | undefined;
    const known = new Set([...(previous?.kevCveIds ?? []), ...(rollup?.kevCveIds ?? [])]);
    const kevNow = cves.filter((cve) => listed.has(cve));
    const epssNow = cves.filter((cve) => (scores.get(cve) ?? 0) >= EPSS_ESCALATION);
    const newKev = kevNow.filter((cve) => !known.has(cve));
    const newEpss = epssNow.filter((cve) => !(previous?.highEpssCveIds ?? []).includes(cve));
    if (newKev.length === 0 && newEpss.length === 0) continue;

    // A priority set by a person is kept; only the evidence and the notification change.
    const raise = !assessment.priorityOverride && socCase.priority !== "P1" && socCase.priority !== "P2";
    const state: CtiRescanState = {
      kevCveIds: [...new Set([...known, ...kevNow])],
      highEpssCveIds: [...new Set([...(previous?.highEpssCveIds ?? []), ...epssNow])],
      checkedAt: now.toISOString(),
    };
    await prisma.$transaction([
      prisma.socCase.update({
        where: { id: caseId },
        data: {
          ...(raise ? { priority: "P2", reviewDueAt: computeReviewDueAt("P2", now) } : {}),
          assessmentJson: {
            ...assessment,
            ctiRescan: state,
            ...(rollup ? { vulnRollup: { ...rollup, kevCveIds: state.kevCveIds } } : {}),
          } as unknown as Prisma.InputJsonValue,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: "vigil-ai",
          action: "SOC_CASE_CTI_ESCALATED",
          entityType: "SocCase",
          entityId: caseId,
          afterJson: { newKev, newEpss },
        },
      }),
    ]);
    escalated += 1;
    const reason = newKev.length
      ? `now in CISA KEV: ${newKev.join(", ")}`
      : `EPSS >= ${EPSS_ESCALATION}: ${newEpss.join(", ")}`;
    await notifyAlert({
      ruleId: "PACE-CTI-RESCAN",
      ruleDescription: `Case #${socCase.caseNumber}: ${reason}`.slice(0, 500),
      level: 12,
      timestamp: now.toISOString(),
      eventClass: "VULNERABILITY",
      remediationKey: socCase.remediationKey ?? caseId,
      kevListed: newKev.length > 0,
    }).catch((error: unknown) => console.warn("CTI rescan notification failed", error));
  }
  return { cases: byCase.size, escalated, feedAvailable };
}
