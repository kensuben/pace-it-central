# Worker 4: Final Security Audit, Dead Code Cleanup, E2E Smoke Suite & Release Verification

## Objective
Perform the final end-to-end quality, security, and documentation pass across the entire unified **PACE IT Central Management** repository before releasing/merging.

## Tasks

### 1. Repo-Wide Security & Hardcoded-Value Audit
Search `src/`, `prisma/`, `infra/`, and `deploy/` (excluding `node_modules`, `.next`, `src/generated`, tests):
- Confirm **ZERO** hardcoded `192.168.1.206` or legacy default passwords (`'wazuh-wui'`, `'admin'` password fallbacks).
- Confirm **ZERO** unconditional `rejectUnauthorized: false` (must only exist behind explicit opt-in `allowSelfSigned`).
- Confirm **ZERO** `dangerouslySetInnerHTML`, `eval(`, `new Function`, or unvalidated `agentId` interpolation into Wazuh API paths.
- Confirm every `/api/**` route (except `/api/auth/login`, `/api/auth/logout`, `/api/health/**`) enforces `requireAuth()` / `requireRole(...)`.
- Confirm zero unused/dead legacy components or broken imports.
- Fix any findings cleanly without disabling lint/typecheck rules.

### 2. Playwright E2E Smoke Tests (`tests/e2e/it-central-smoke.spec.ts`)
Write clean Playwright smoke tests verifying core navigation & auth protection (without crashing when Wazuh/GLPI/Jira are offline in CI):
- Unauthenticated access to `/`, `/soc`, `/assets`, `/inventory`, `/admin/settings` redirects to `/login`.
- Unauthenticated access to `/api/soc/flow`, `/api/assets`, `/api/admin/users` returns `401`.
- `/api/health/live` (or existing health endpoint) responds cleanly.
- Login page renders with username/password fields and rejects invalid `redirect=//evil.com`.
- (If a live seeded test DB is available in env, include an authenticated smoke path through `/soc` Sankey Flow, `/assets`, `/organization`, `/tickets`, `/inventory`, `/admin/settings`.)

### 3. Documentation & Env Examples
- Update root `README.md`: clear overview of **PACE IT Central Management** (Digital Twin + Vigil AI SOC + Native ITAM/ITSM + GLPI/Jira Connectors), local dev setup, worker commands (`worker:pdf`, `worker:soc-triage`, `worker:itam-sync`), and auth/RBAC role table.
- Update `.env.example`: complete, accurate list of all env vars with safe placeholder values and comments.
- Update `deploy/README.md` (create cleanly if only `documents/operations/deploy-runbook.md` existed): step-by-step production deployment, TLS CA bundle mounting, `prisma migrate deploy` + seed, worker containers, backup of PostgreSQL + encrypted secrets note (`ENCRYPTION_KEY`/`JWT_SECRET` rotation), and deploying `infra/wazuh/*` rules/collector.

### 4. Final Full Verification Gate
Run cleanly at repository root:
- `npm run db:generate`
- `npm run typecheck`
- `npm run lint` (must exit 0 with `--max-warnings=0`)
- `npm test`
- `npm run build`
If Docker is available, note whether `docker build` succeeds or explain cleanly if skipped.

### 5. Commit & Release Readiness Summary
Commit all changes cleanly and output a concise release checklist for the operator.
