# HANDOFF & Claude Agent SDK Instructions — PACE IT Central Management

> **For the next agent / window opened at `C:\Users\nt.nhan\Documents\GitHub\pace-it-central`:**
> Read this file (`HANDOFF.md`) and `tools/claude-orchestrator/README.md` first before running commands or modifying code.

---

## 1. Current Repository & Pipeline State
- **Repo path**: `C:\Users\nt.nhan\Documents\GitHub\pace-it-central` (standalone clone from `pace-digitaltwin`, `origin` set to `https://github.com/kensuben/pace-it-central.git`).
- **Read-only legacy references (DO NOT modify)**:
  - `C:\Users\nt.nhan\Documents\GitHub\pace-digitaltwin`
  - `C:\Users\nt.nhan\Documents\GitHub\pace-soc`
- **Active branch**: `main` (all 5 orchestration phases merged via `36e468f`, live at `https://itcentral.pace.edu.vn`).
- **Completed Orchestration Phases (10/10 workers merged)**:
  - **Phase 0 (`0-platform-foundation`)** — **MERGED** at `9b7b3f4` (`24 turns`, `$1.0447`).
  - **Phase 1 (Parallel ×3)** — **MERGED**: `1a-soc-wazuh-core` (`117ba73`, `$0.9292`), `1b-vigil-ai-engine` (`c82a68b`, `$0.8606`), `1c-native-itam-backend` (`074d95d`, `$0.6371`).
  - **Phase 2 (Parallel ×3)** — **MERGED**: `2a-vigil-soc-ui` (`8b9b8a4`, `$1.3598`), `2b-device-soc-bridge` (`f1707b4`, `$0.6206`), `2c-native-itam-ui` (`9a319c9`, `$0.8376`).
  - **Phase 3 (Parallel ×2)** — **MERGED**: `3a-glpi-jira-connectors` (`d4fcec6`, `$0.8080`), `3b-admin-deploy-wazuh-infra` (`92609a1`, `$1.0062`).
  - **Phase 4 (Sequential ×1)** — **MERGED**: `4-e2e-security-release` (`aec6bb4`, `$0.7798`).
  - **Orchestrator total**: `240 turns`, `$8.8836` (`phaseVerified[0..4] = true`).
- **Completed Post-Release Milestones**:
  - `7267d1a` — GHCR CI/CD hardening (`.gitattributes` LF rules, `deploy.sh` Postgres health wait, `:main` tag + `workflow_dispatch`, unit tests pushing coverage > 87%).
  - `29116f6` — IT Assets CSV Import (`src/server/itam/assetImportService.ts`, `/api/assets/import`, dry-run preview modal, Vietnamese/export header aliases, unit tests).
  - `4470ab6` — PACE 2025 Brand UI/UX Redesign (self-hosted Barlow / Noto Sans / JetBrains Mono, official PACE color system & geometric SVG logo, `AppShell` contextual sub-nav, split-screen `/login`, live executive KPI `/` overview, unified `/costs` and shared UI primitives).
  - **Production Deploy Hardening (P0 Complete)** — `OBJECT_STORAGE_ALLOW_FILESYSTEM` opt-in for single-host Docker volumes, configurable `APP_BIND_ADDRESS`, automated `deploy/scripts/backup.sh` (`--install-cron` daily 02:30, 14d retention, `SHA256SUMS`) & `deploy/scripts/restore.sh`, `deploy-wazuh.sh` low-heap guard, and `/admin/settings` **Production Readiness** bar + 1-click **Send test email**.
  - **Wazuh 5.0.0 Stack & Direct Metrics Ingest (P0/P1 Complete)** — bundled `wazuh/wazuh-indexer:5.0.0` (OpenSearch 3, `-Xms3g -Xmx3g` default) + `wazuh/wazuh-manager:5.0.0` (TCP `1517` HTTPS, Enrollment Tokens API/UI with auto-prune after 3 business days + `agentName` + newest first, `userns-remap` UID/GID mapping, Sigma YAML rules), Wazuh 5.0 `/soc/devices` compatibility (`/manager/info` + Indexer MACs), `POST /api/soc/metrics/ingest` → PostgreSQL `SocAgentMetric` (inline hardened Linux `User=wazuh` systemd timer, Windows `icacls` Scheduled Task, macOS `launchd`, interactive token prompt by default, `--proto '=https'`), `hostHealthAlertService` wired to `/admin/settings` Thresholds, `/soc/tools` split-pane **Agent Groups & Agents** UI, and polished `/assets/contracts` + `/tickets` executive UX with safe CSV export.
  - **P2 Complete (Executive Reports & 2FA TOTP, `6388490`)** — Unified SOC + ITAM Executive Report (`src/server/reports/executiveReportService.ts`, `/api/reports/executive?period=7d|30d|90d&format=json|csv`, `/soc/reports` tabs with Print/PDF `@media print` styling & `/assets` shortcut) and optional RFC 6238 2FA TOTP (`20261229000000_user_totp_2fa` migration, `src/server/auth/totp.ts`, `/api/auth/totp` with offline `qrcode` SVG, 2-step `/login`, `TotpSecurityModal` in `AppShell`, and Admin `Reset 2FA` in `/admin/users`).
  - **Duplicate SOC Case Fix + P3 Complete (`0d70317`)** — Eliminated concurrent duplicate SOC case creation (`withCorrelationLock` + `pg_advisory_xact_lock` inside `$transaction` + open-case title matching for Wazuh 5.0 CVEs in `src/server/soc/vigilEngine.ts`); completed **ND-2→ND-5** (`DiscoveryMode.LIVE` migration, `reconciliation.ts`, `/api/scenarios/[scenarioId]/discovery`, standalone `infra/discovery/pace-lan-collector.mjs`, `DiscoveryReconciliationPanel` on `/topology`) and **SP-4/SP-5** (`scene3d.ts`, `/api/buildings/[buildingId]/spatial-3d`, `Building3DViewer`, bidirectional 2D↔3D selection sync in `floor-map-editor.tsx`).
  - **P4 Complete (Pragmatic SOC Investigation & Context-Aware Triage V2, `4c7e1d6`)** — Fixed `severityFromLevel(12)` (`HIGH`, not `CRITICAL`); added additive V2 migration (`20261229020000_soc_investigation_v2`); native Wazuh 5.0 normalization; `src/server/soc/riskPolicyEngine.ts` (S/X/E/B intervals, Debian version comparator, SLA due dates); `src/server/soc/ctiEnrichmentService.ts` (CISA KEV + FIRST EPSS + Wazuh 5.0 state, 24h cache); `AssetProfile` candidate/ambiguous lookup; `validateAiDecisionAgainstEvidence`; `investigationV2Mode` (`off|shadow|enforce`) on `/admin/settings`; upgraded `/soc/cases` & `/soc/cases/[caseId]` UI; and `tests/unit/soc/vigil/riskPolicyV2.test.ts` (13 golden tests).
  - **`cloud175` Security Patch (`8631f8f`)** — `AF_UNIX` + `systemctl start pace-metrics.service` test in `[4/4]`, multi-disk `max(%)` over `/` + `/var/lib/docker`, Docker FIM `<ignore>` templates on `/soc/agents`.
  - **P5 Complete (Enterprise OIDC SSO & 3D `.glb` Model Pipeline, `ed89808`)** — Zero-dep PKCE `S256` OIDC SSO (`src/server/auth/oidc.ts`, `/api/auth/oidc/{status,start,callback}`, encrypted `sso.clientSecret` in `/admin/settings` SSO tab, `/login` button & Vietnamese errors) and 3D `.glb` building model pipeline (`src/server/services/buildingModel3dService.ts`, `/api/buildings/[buildingId]/models-3d` + mappings + asset stream, `GlbModelManager` on `/drawings`, GLB Node Isolation Inspector in `Building3DViewer`). Roadmap **P0 → P5 = 100% DONE**.
  - **4-Layer Vulnerability Deduplication & Remediation-Unit Coalescing (`08d99ce`)** — `SocAlertEvent.dedupKey` & `SocCase.remediationKey` migration (`20261229030000_soc_vuln_dedup_coalescing`), `src/server/soc/vulnDedup.ts` (kernel family collapse, inactive kernel detection), `vigilEngine.ts` exact ingest dedup + windowless remediation coalescing + delta-only LLM skip, `notifierService.ts` 24h cooldown + KEV escalation, and `/soc/vulnerabilities` default **Grouped by Package** OpenSearch composite view + real `by_agent` Top Agents chart. `CI` `52493336552` & `Publish container image` `52493336540` = `success`.
  - **U1–U4 Complete (SOC Operations & System-Wide UI/UX Upgrade)** — Collapsible Left Sidebar (`240px↔68px`, `[`), Compact Topbar (`52px`), Breadcrumbs, `Ctrl+K` Command Palette (`/api/search`), Notification Bell & Live Badges (`/api/navigation/badges`), `ToastProvider`, `ThemeToggle` (SOC Dark / Executive Light), Skeleton/SlideOverDrawer/density `DataTable`, Bulk Case Triage & Floating Bar, Approval Quick-Queue, 1-click Promote/Suppress + IOC Quick-Pivot, SLA Countdown & MTTA/MTTR/Pipeline Health Bar, Wazuh Active Response executor (`dry_run`/`live` + safety allowlist), Hunting Presets & Saved Queries, Digital Twin Blast Radius, Shift Handover Brief (`/api/soc/handover`), and Executive Mission Control Home `/`.
  - **Wazuh 5.0 Manager Health Probe Fix + Architecture Spec (`9b32103`) & Attack Origins GeoIP Fix (`f00bb9b`)** — `checkManagerHealth()` probes `GET /` → `/manager/info` → `/agents?limit=1`; exported `documents/SOC-ARCH-001_PACE_SOC_System_Logic_and_Operations.md`; Attack Origins merges `source.ip` + `data.srcip` + `data.src_ip` + PostgreSQL fallback.
  - **Detection Rules v2 Lifecycle, Controlled Exclusions & MITRE ATT&CK v20.2 (`55d7011`)** — Additive migration `20261230000000_soc_rules_mitre_v2` on `SocRule`; pure policy module `src/server/soc/rulePolicy.ts` (`EX-01..EX-04`, P1 bypass `ruleLevel >= 15`, overly-broad exclusion guard, Wazuh 5.0 UUID + numeric ID matching, Release A catalog); 14-day exclusion simulation (`/api/soc/rules/simulate`) & idempotent catalog sync (`/api/soc/rules/seed-catalog`); `mitreService.ts` dynamic STIX loading with **15 tactics** (v20.2 `Stealth TA0005` & `Defense Impairment TA0112`), auditable `Validated / Approved In-Scope` coverage matrix (`/api/soc/mitre/coverage`), sanitized Navigator v4.5 JSON export; upgraded `/soc/rules` (5 tabs, drawer simulator, archive/restore) and `/soc/mitre` (4 views, sticky headers/column, cell inspector). `CI` `52664891484` & `Publish container image` `52664891465` = `success`.
  - **SOC Security Hardening Merge (A2–A15, A18–A21 — `2d42765`)** — Additive migration `20261230090000_soc_hardening_asset_context` (`AssetExposure`, `AssetBusinessTier`, `UserSession.authMethod`); KEV + P1 bypass guardrails & AI evidence-backed claim verification; `ctiRescanService.ts` (6h KEV/EPSS rescan); `thresholdMonitorService.ts` (`PACE-BF-001A/B` 8-failure brute-force/spraying monitors in isolated worker `try/catch`); `redact.ts` PII/secret redactor & `LLM_LOCAL_TIMEOUT_MS`/`SOC_AUTO_TRIAGE_LLM`; PostgreSQL `groupBy` silent-host detection; `BlockList` CIDR/IPv6 protection & Wazuh 5.0 `BLOCK_IP` manual lock; 3-step `decideApproval` outside `$transaction` + human `Set P1..P4`; mandatory privileged 2FA (`REQUIRE_PRIVILEGED_2FA=true`, un-dismissible `TotpSecurityModal` with Logout + reload); `deploy-wazuh.sh` restored to built-in 90-day `stream-findings-policy` (LF-only); `wazuh.rule.mitre.*` & UUID rule IDs + Wazuh 5.0 `pace-sigma-rules.yml`; `compose.prod.yaml` & `env.example` runtime env parity. `CI` `52670139882` & `Publish container image` `52670139908` = `success`.
  - **AI LLM Pipeline Hardening & Connection Test (`6f7c913`)** — Changed `OPENAI_COMPAT` default to `qwen2.5:14b`; added `normalizeOpenAiBaseUrl` (strips `/chat/completions`, preserves `/api/v1/openai`), `isAutoTriageLlmEnabled()`, `<think>` reasoning-block stripping (closed + unclosed) in `extractJson`, distinct timeout vs unreachable errors, `testLlmConnection()` + `POST /api/soc/ai/test` (`ADMIN`, rate-limited, audited), **Test LLM connection** button + AnythingLLM v1.21+ guidance in `/admin/settings`, `autoTriage` flag in `/api/soc/health` & Command Center pill, and moved `SOC_AUTO_TRIAGE_LLM` to `x-runtime-env` in `compose.prod.yaml`. `CI` `52705976890` & `Publish container image` `52705976679` = `success`.
  - **30-Rule PACE Catalog, Release A Correlations & AnythingLLM Knowledge Advisor (`27f7c14`)** — Applied `pace-soc-knowledge.patch` (`POST /api/soc/ai/remediation`, `remediationAdvisor.ts` with dangerous-command filter + KEV check, `RemediationPanel` on Vulnerabilities/Alerts/Logs, `knowledgeModel` setting) and fixed `rbac.ts` middleware allowlist (`soc/ai/analyze` for `SOC_ANALYST`, `soc/ai/remediation` for `SOC_ANALYST` + `IT_ENGINEER`); expanded `rulePolicy.ts` to full 30 official CSV rules (+ `OBS-03` = 31) with v20.2 IDs (`LIN-01`=`T1098.004`, `LIN-02`=`T1136.001`, `WIN-01`=`T1685.005`, `DEF-01`=`T1685`, `IAM-02`, `OBS-02`, `COR-01`, archives `LOG-01`, Release B/C honest `GAP` defaults); upgraded `thresholdMonitorService.ts` (`PACE-BF-001A` host-scoped, `PACE-BF-001B` `IAM-03` >=10 users <=3/user, `runIam02Correlation`, `runCor01Correlation`, `checkConnectedSilentSources` `OBS-02`); expanded `pace-sigma-rules.yml` to 9 Release A Wazuh 5.0 rules. `CI` `52711135847` & `Publish container image` `52711135945` = `success`.
  - **P0 Hotfix: Production `TooManyConnections`, LLM Test While Disabled & Indexer Error Guard (Pending Push)** — Always cache `PrismaClient` singleton in production (`src/server/db/client.ts`) with bounded `PrismaPg` pool (`max: DB_POOL_MAX ?? 10`, `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 10_000`); allowed `testLlmConnection()` (`POST /api/soc/ai/test`) to test saved disabled LLM configs (`getLlmConfig({ allowDisabled: true })`) while reporting `enabled: false`; wrapped `response.text()`/`response.json()` in `indexerClient.ts` + allowed agg fallback on HTTP 400; hardened `normalizeAlert()` `asArray()` against malformed Wazuh 5.0 fields. `78/78` files, `635/635` tests (`88.72% / 80.65% / 90.64% / 90.8%`).

---

## 2. Approved Architecture Decisions (Do Not Re-ask)
1. **Unified Platform**: Single Next.js `16.3.0` + React `19.2.8` + PostgreSQL 17 + Prisma `7.9.1` app built on `pace-digitaltwin`, organized into 4 navigation pillars in `AppShell`: **SOC Monitor · Digital Twin · IT Assets · Admin**.
2. **Database & Secrets**:
   - Shared **PostgreSQL 17 + Prisma 7** (`@prisma/adapter-pg`, `getPrismaClient()`) for Digital Twin, Auth/RBAC, Vigil AI Cases/Rules/Approvals, Native ITAM/ITSM, Device↔SOC Links, and `IntegrationConfig`.
   - All secrets (`apiKey`, SMTP password, Wazuh credentials, GLPI/Jira tokens) stored in `IntegrationConfig.secretsEnc` using **AES-256-GCM** (`src/server/crypto.ts`).
   - **Wazuh Indexer (OpenSearch)** only stores raw logs, alerts, and CVEs.
3. **Authentication & RBAC**: Local Auth in PostgreSQL (`User`, `UserSession`, `scrypt` + `timingSafeEqual`, signed cookie + `src/proxy.ts`). 4 roles: `ADMIN`, `SOC_ANALYST`, `IT_ENGINEER`, `VIEWER`. Includes `/admin/users` CRUD. No SSO OIDC required yet.
4. **Vigil-style Agentic AI SOC**:
   - Interactive **Sankey Alert Flow** at `/soc` (left: Alert Sources starting with Wazuh via extensible `AlertSourceAdapter`; center: Vigil AI Engine; right: **9 outcomes** — `RESOLVED_AUTO`, `CLOSED_HUMAN`, `STILL_WORKING`, `ON_CASE`, `NEEDS_YOU`, `DISMISSED_NOISE`, `EXCLUDED`, `WAITING_TRIAGE`, `NOT_PICKED_UP`; footer: Ticket created / Paused / Stuck / Incidents).
   - **Human-in-the-loop approvals** (`SocApprovalAction`) for impactful actions.
   - **Multi-LLM Adapter** configurable in Admin Settings: **Anthropic Claude** + **Google Gemini** + **OpenAI-compatible / Ollama (on-prem)**.
5. **1-1 Device ↔ SOC Bridge**: `DeviceSocLink` auto-matching `DeviceInstance` ↔ `Wazuh Agent` by MAC → IP → Hostname + manual link/unlink + Shadow IT detection + live `<DeviceSecurityPanel />` inside Digital Twin `/inventory/[deviceId]`.
6. **Native ITAM/ITSM + External Connectors**: Native PostgreSQL models (`OrganizationUnit`, `Person`, `AssetProfile`, `Contract`, `SoftwareLicense`, `ItTicket`) plus pluggable **GLPI REST API** and **Jira Service Management / Assets** connectors (`ItamConnector` + `itamSyncWorker`).
7. **Background Workers**: `pdfWorker` (existing), `socTriageWorker` (Phase 1B), `itamSyncWorker` (Phase 3A).

---

## 3. Claude Agent SDK Orchestrator Instructions

### Environment Rules (Windows)
- PowerShell ExecutionPolicy blocks `npm.ps1` / `npx.ps1` / `claude.ps1`. **Always run via `cmd /c "npm ..."`**.
- `claude` CLI is installed at `C:\Users\nt.nhan\AppData\Roaming\npm\claude` (uses existing Claude CLI login; optionally set `$env:ANTHROPIC_API_KEY`).
- Default model alias is **`sonnet`** (changed from `claude-sonnet-4-5` in `26ebaf2` because the older explicit ID returned a model access error). Use `--model default` if `sonnet` alias ever fails, or `--model opus` for harder tasks.
- The orchestrator requires a **clean git working tree** before starting each run.

### Step-by-Step Commands (Run from `tools/claude-orchestrator`)
```powershell
cd C:\Users\nt.nhan\Documents\GitHub\pace-it-central\tools\claude-orchestrator

# 1. Optional sanity check (no token cost)
cmd /c "npm run dry-run"

# 2. Run Phase 1 (3 parallel workers: 1a, 1b, 1c)
cmd /c "npm run orchestrate -- --phase 1 --resume"

# 3. After inspecting Phase 1 result, run Phase 2 (3 parallel workers: 2a, 2b, 2c)
cmd /c "npm run orchestrate -- --phase 2 --resume"

# 4. Run Phase 3 (2 parallel workers: 3a, 3b)
cmd /c "npm run orchestrate -- --phase 3 --resume"

# 5. Run Phase 4 (final security audit, E2E smoke, docs & release gate)
cmd /c "npm run orchestrate -- --phase 4 --resume"
```

### Useful Recovery & Tuning Flags
```powershell
# Retry a single failed worker and keep previous merged workers intact
cmd /c "npm run orchestrate -- --worker 1b-vigil-ai-engine --resume"

# Override model or per-worker budget
cmd /c "npm run orchestrate -- --phase 2 --resume --model opus --max-budget 10.0"

# Run with full tool bypass ONLY in a trusted environment
cmd /c "npm run orchestrate -- --phase 1 --resume --permission-mode bypassPermissions"

# Run with fallback account default model
cmd /c "npm run orchestrate -- --phase 1 --resume --model default"
```

### Logs & Troubleshooting
- **Per-worker JSONL logs**: `tools/claude-orchestrator/logs/<runId>/<workerId>.log` (gitignored).
- **State file**: `tools/claude-orchestrator/state.json` (gitignored).
- **Failed worktrees**: kept for inspection under `C:\Users\nt.nhan\Documents\GitHub\.pace-it-central-worktrees\<workerId>`.
- **Node 26 `[DEP0190] DeprecationWarning`**: harmless warning from `spawnSync` calling `npm.cmd` on Windows during the verification gate.
- **Keep `tools/claude-orchestrator/**` ignored** in root `eslint.config.mjs` and `tsconfig.json` (already configured).

---

## 4. Key Files to Know
- `tools/claude-orchestrator/README.md` — CLI docs
- `tools/claude-orchestrator/src/plan.ts` — 10-worker DAG & strict non-overlapping `ownedPaths`
- `tools/claude-orchestrator/src/orchestrator.ts` — parallel worktree runner, merge/conflict handler, verification gate
- `tools/claude-orchestrator/src/runner.ts` — `@anthropic-ai/claude-agent-sdk` (`0.3.357`) `query()` wrapper
- `tools/claude-orchestrator/prompts/_shared-rules.md` — shared security, Prisma 7, and scope invariants
- `tools/claude-orchestrator/prompts/*.md` — full specification for each of the 10 workers

---

## 5. Post-Phase-4 Runtime Bring-up Checklist
1. Copy `.env.example` → `.env` and set `DATABASE_URL`, `JWT_SECRET` (32+ chars), `ENCRYPTION_KEY` (32+ chars), `INITIAL_ADMIN_PASSWORD`, `ALLOWED_ORIGIN`, and `WAZUH_*`.
2. Start PostgreSQL: `docker compose up -d postgres`.
3. Apply migrations & seed admin/rules: `cmd /c "npm run db:deploy"` then `cmd /c "npm run db:seed"`.
4. Start app & workers:
   - `cmd /c "npm run dev"` (or `docker compose up -d`)
   - `cmd /c "npm run worker:soc-triage"`
   - `cmd /c "npm run worker:itam-sync"`
5. Verify in browser:
   - `/login` → sign in as seeded `ADMIN`
   - `/soc` → Vigil Sankey Alert Flow
   - `/soc/devices` → 1-1 `DeviceInstance` ↔ Wazuh Agent reconciliation
   - `/assets`, `/organization`, `/tickets` → Native ITAM/ITSM
   - `/admin/settings` & `/admin/integrations` → configure Multi-LLM, Wazuh, GLPI/Jira
6. Deploy updated Wazuh rules/collector from `infra/wazuh/` onto Wazuh Manager/Agents.
