import fs from 'node:fs';
import path from 'node:path';
import type { PhaseNumber, WorkerSpec } from './types.js';

export const PHASE_DESCRIPTIONS: Record<PhaseNumber, string> = {
  0: 'Platform Foundation: Prisma schema + migration, Auth/RBAC, Crypto, Security/Env, 4-pillar AppShell',
  1: 'Core Backends: Wazuh/Indexer/SOC core, Vigil AI Triage Engine & Worker, Native ITAM/ITSM backend',
  2: 'UI & Bridge: Vigil Sankey SOC UI, 1-1 Device<->Wazuh Bridge, Native ITAM/Tickets UI',
  3: 'Connectors & Ops: GLPI/Jira ITAM Connectors + Sync Worker, Admin UI, Docker/Caddy/Wazuh infra',
  4: 'Final Gate: Security audit, dead code cleanup, Playwright E2E smoke, docs & release verification',
};

export const WORKERS: WorkerSpec[] = [
  // Phase 0 (Sequential - 1 worker)
  {
    id: '0-platform-foundation',
    phase: 0,
    title: 'Prisma schema/migration, Auth/RBAC, crypto, security/env & 4-pillar AppShell',
    promptFile: '0-platform-foundation.md',
    ownedPaths: [
      'prisma/schema.prisma',
      'prisma/migrations/**',
      'prisma/seed.ts',
      'package.json',
      'package-lock.json',
      'next.config.ts',
      'src/proxy.ts',
      'src/lib/security.ts',
      'src/lib/env.ts',
      'src/server/crypto.ts',
      'src/server/auth/**',
      'src/app/login/**',
      'src/app/api/auth/**',
      'src/components/app-shell.tsx',
      'src/app/layout.tsx',
      'tests/unit/security/**',
      'tests/unit/auth/**',
    ],
    maxTurns: 75,
    maxBudgetUsd: 7.0,
    runAppChecks: true,
  },

  // Phase 1 (Parallel - 3 workers)
  {
    id: '1a-soc-wazuh-core',
    phase: 1,
    title: 'Hardened Wazuh/Indexer clients, alerts/logs/SSE/vulns/MITRE/GeoIP/notifier APIs',
    promptFile: '1a-soc-wazuh-core.md',
    ownedPaths: [
      'src/server/soc/wazuhClient.ts',
      'src/server/soc/indexerClient.ts',
      'src/server/soc/geoipService.ts',
      'src/server/soc/emailService.ts',
      'src/server/soc/notifierService.ts',
      'src/server/soc/rulesService.ts',
      'src/server/soc/syscollectorService.ts',
      'src/server/soc/vulnerabilityService.ts',
      'src/server/soc/mitreService.ts',
      'src/server/soc/alertStreamService.ts',
      'src/server/soc/webAnalyzerService.ts',
      'src/server/soc/metricsService.ts',
      'src/app/api/soc/agents/**',
      'src/app/api/soc/alerts/**',
      'src/app/api/soc/logs/**',
      'src/app/api/soc/syscollector/**',
      'src/app/api/soc/vulnerabilities/**',
      'src/app/api/soc/mitre/**',
      'src/app/api/soc/geoip/**',
      'src/app/api/soc/rules/**',
      'src/app/api/soc/notifications/**',
      'src/app/api/soc/tools/**',
      'src/app/api/soc/metrics/**',
      'src/app/api/soc/system/**',
      'tests/unit/soc/core/**',
    ],
    maxTurns: 85,
    maxBudgetUsd: 8.0,
    runAppChecks: true,
  },
  {
    id: '1b-vigil-ai-engine',
    phase: 1,
    title: 'Multi-LLM adapter (Claude/Gemini/Ollama), Vigil AI Engine, worker & flow/cases/approvals APIs',
    promptFile: '1b-vigil-ai-engine.md',
    ownedPaths: [
      'src/server/ai/**',
      'src/server/soc/vigilEngine.ts',
      'src/server/soc/alertSources/**',
      'src/server/soc/caseService.ts',
      'src/workers/socTriageWorker.ts',
      'src/app/api/soc/flow/**',
      'src/app/api/soc/cases/**',
      'src/app/api/soc/approvals/**',
      'src/app/api/soc/ai/**',
      'tests/unit/soc/vigil/**',
    ],
    maxTurns: 85,
    maxBudgetUsd: 8.0,
    runAppChecks: true,
  },
  {
    id: '1c-native-itam-backend',
    phase: 1,
    title: 'Native ITAM/CMDB/Tickets services, repositories & REST APIs',
    promptFile: '1c-native-itam-backend.md',
    ownedPaths: [
      'src/server/itam/organizationService.ts',
      'src/server/itam/personService.ts',
      'src/server/itam/assetService.ts',
      'src/server/itam/contractService.ts',
      'src/server/itam/ticketService.ts',
      'src/server/itam/index.ts',
      'src/app/api/organization/**',
      'src/app/api/people/**',
      'src/app/api/assets/**',
      'src/app/api/contracts/**',
      'src/app/api/tickets/**',
      'tests/unit/itam/core/**',
    ],
    maxTurns: 75,
    maxBudgetUsd: 6.5,
    runAppChecks: true,
  },

  // Phase 2 (Parallel - 3 workers)
  {
    id: '2a-vigil-soc-ui',
    phase: 2,
    title: 'Vigil Sankey /soc Command Center, Cases/Approvals, Alerts/Logs/Vulns/MITRE/Rules/Reports/Tools UI',
    promptFile: '2a-vigil-soc-ui.md',
    ownedPaths: [
      'src/app/soc/page.tsx',
      'src/app/soc/cases/**',
      'src/app/soc/alerts/**',
      'src/app/soc/logs/**',
      'src/app/soc/vulnerabilities/**',
      'src/app/soc/mitre/**',
      'src/app/soc/rules/**',
      'src/app/soc/reports/**',
      'src/app/soc/tools/**',
      'src/components/soc/**',
      'public/data/countries-110m.json',
    ],
    maxTurns: 95,
    maxBudgetUsd: 9.0,
    runAppChecks: true,
  },
  {
    id: '2b-device-soc-bridge',
    phase: 2,
    title: '1-1 DeviceInstance<->Wazuh Agent reconciliation, /soc/devices & Digital Twin security panel',
    promptFile: '2b-device-soc-bridge.md',
    ownedPaths: [
      'src/server/soc/deviceReconciliationService.ts',
      'src/app/api/soc/device-links/**',
      'src/app/soc/devices/**',
      'src/components/inventory/device-security-panel.tsx',
      'src/app/inventory/[deviceId]/page.tsx',
      'tests/unit/soc/bridge/**',
    ],
    maxTurns: 70,
    maxBudgetUsd: 6.0,
    runAppChecks: true,
  },
  {
    id: '2c-native-itam-ui',
    phase: 2,
    title: 'Native ITAM UI: /assets, /assets/contracts, /organization & /tickets',
    promptFile: '2c-native-itam-ui.md',
    ownedPaths: [
      'src/app/assets/**',
      'src/app/organization/**',
      'src/app/tickets/**',
      'src/components/itam/**',
    ],
    maxTurns: 80,
    maxBudgetUsd: 7.0,
    runAppChecks: true,
  },

  // Phase 3 (Parallel - 2 workers)
  {
    id: '3a-glpi-jira-connectors',
    phase: 3,
    title: 'GLPI & Jira Service Management/Assets connectors, itamSyncWorker & /admin/integrations UI',
    promptFile: '3a-glpi-jira-connectors.md',
    ownedPaths: [
      'src/server/itam/connectors/**',
      'src/workers/itamSyncWorker.ts',
      'src/app/api/integrations/itam/**',
      'src/app/admin/integrations/**',
      'src/components/admin/itam-integrations-panel.tsx',
      'tests/unit/itam/connectors/**',
    ],
    maxTurns: 80,
    maxBudgetUsd: 7.0,
    runAppChecks: true,
  },
  {
    id: '3b-admin-deploy-wazuh-infra',
    phase: 3,
    title: 'Admin Users/Settings/Audit UI, Dockerfile workers, compose/Caddy & hardened Wazuh configs',
    promptFile: '3b-admin-deploy-wazuh-infra.md',
    ownedPaths: [
      'src/server/admin/**',
      'src/app/api/admin/**',
      'src/app/admin/users/**',
      'src/app/admin/settings/**',
      'src/app/admin/audit/**',
      'src/components/admin/users-manager.tsx',
      'src/components/admin/settings-manager.tsx',
      'src/components/admin/audit-viewer.tsx',
      'Dockerfile',
      'compose.yaml',
      'deploy/**',
      'infra/wazuh/**',
      'tests/unit/admin/**',
    ],
    maxTurns: 80,
    maxBudgetUsd: 7.0,
    runAppChecks: true,
  },

  // Phase 4 (Sequential - 1 worker)
  {
    id: '4-e2e-security-release',
    phase: 4,
    title: 'Security audit, dead code cleanup, Playwright E2E smoke, docs & full release gate',
    promptFile: '4-e2e-security-release.md',
    ownedPaths: [
      'tests/e2e/**',
      'README.md',
      'deploy/README.md',
      '.env.example',
      'src/**',
    ],
    maxTurns: 65,
    maxBudgetUsd: 5.5,
    runAppChecks: true,
  },
];

export const ALL_PHASES: PhaseNumber[] = [0, 1, 2, 3, 4];

export function getWorkersForPhase(phase: PhaseNumber): WorkerSpec[] {
  return WORKERS.filter((w) => w.phase === phase);
}

export function getWorkerById(id: string): WorkerSpec | undefined {
  return WORKERS.find((w) => w.id === id);
}

function normalizePathPattern(pattern: string): string {
  return pattern.replace(/\\/g, '/').replace(/\/+$/, '');
}

function patternsMayOverlap(aRaw: string, bRaw: string): boolean {
  const a = normalizePathPattern(aRaw);
  const b = normalizePathPattern(bRaw);
  if (a === b) return true;

  const aIsGlob = a.endsWith('/**');
  const bIsGlob = b.endsWith('/**');
  const aPrefix = aIsGlob ? a.slice(0, -3) : a;
  const bPrefix = bIsGlob ? b.slice(0, -3) : b;

  if (aIsGlob && (b === aPrefix || b.startsWith(`${aPrefix}/`))) return true;
  if (bIsGlob && (a === bPrefix || a.startsWith(`${bPrefix}/`))) return true;
  if (aIsGlob && bIsGlob && (aPrefix.startsWith(`${bPrefix}/`) || bPrefix.startsWith(`${aPrefix}/`))) {
    return true;
  }
  return false;
}

export function pathMatchesAnyPattern(filePath: string, patterns: string[]): boolean {
  const normalized = normalizePathPattern(filePath);
  return patterns.some((raw) => {
    const pattern = normalizePathPattern(raw);
    if (pattern.endsWith('/**')) {
      const prefix = pattern.slice(0, -3);
      return normalized === prefix || normalized.startsWith(`${prefix}/`);
    }
    return normalized === pattern;
  });
}

export interface PlanValidationResult {
  ok: boolean;
  errors: string[];
}

export function validatePlan(promptsDir: string): PlanValidationResult {
  const errors: string[] = [];

  const seenIds = new Set<string>();
  for (const worker of WORKERS) {
    if (seenIds.has(worker.id)) {
      errors.push(`Duplicate worker ID: ${worker.id}`);
    }
    seenIds.add(worker.id);
  }

  const sharedPath = path.join(promptsDir, '_shared-rules.md');
  if (!fs.existsSync(sharedPath)) {
    errors.push(`Missing shared rules prompt: ${sharedPath}`);
  }
  for (const worker of WORKERS) {
    const promptPath = path.join(promptsDir, worker.promptFile);
    if (!fs.existsSync(promptPath)) {
      errors.push(`Missing prompt file for ${worker.id}: ${promptPath}`);
    }
  }

  for (const phase of ALL_PHASES) {
    const phaseWorkers = getWorkersForPhase(phase);
    for (let i = 0; i < phaseWorkers.length; i += 1) {
      for (let j = i + 1; j < phaseWorkers.length; j += 1) {
        const w1 = phaseWorkers[i];
        const w2 = phaseWorkers[j];
        for (const p1 of w1.ownedPaths) {
          for (const p2 of w2.ownedPaths) {
            if (patternsMayOverlap(p1, p2)) {
              errors.push(
                `Phase ${phase} overlap between ${w1.id} (${p1}) and ${w2.id} (${p2})`
              );
            }
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}
