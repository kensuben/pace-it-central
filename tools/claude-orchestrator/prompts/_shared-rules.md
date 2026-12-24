# Shared Rules for All `pace-it-central` Orchestrator Workers

You are an autonomous coding worker operating inside an isolated Git worktree of **PACE IT Central Management** (`pace-it-central`), a unified platform combining:
1. **Digital Twin** (existing `pace-digitaltwin` base: Campus/Floor/Zone/Rack/DeviceInstance/VM/Topology/LAN Discovery)
2. **Vigil-style Agentic AI SOC Monitor** (ported & hardened from `pace-soc` + Sankey Alert Flow + Multi-LLM triage + Human-in-the-loop approvals)
3. **Native ITAM/ITSM** (Organization/People/Assets/Contracts/Tickets in PostgreSQL) + **GLPI & Jira Service Management/Assets Connectors**

## Repository Conventions & Stack
- **Next.js `16.3.0`** (App Router, `src/proxy.ts`, standalone output) + **React `19.2.8`** + **Tailwind CSS v4** + **shadcn/ui** (`src/components/ui/*`).
- **Database**: **PostgreSQL 17 + Prisma `7.9.1`** using `@prisma/adapter-pg`. Always access Prisma through `getPrismaClient()` from `@/server/db/client` and import types/enums from `@/generated/prisma/client`.
- **Validation**: **`zod` v4** (already installed — validate all request bodies, query params, and AI outputs).
- **Testing & Linting**: **Vitest** (`npm test`), **Playwright** (`npm run test:e2e`), **TypeScript strict** (`npm run typecheck`), **ESLint zero-warnings** (`npm run lint` runs `eslint . --max-warnings=0`).
- **Workers**: Standalone Node/tsx scripts under `src/workers/` following `src/workers/pdfWorker.ts` (`--once` flag for single-tick execution, polling loop otherwise).
- **Legacy Reference (READ-ONLY)**: `C:\Users\nt.nhan\Documents\GitHub\pace-soc` may be consulted read-only if you want to verify legacy Wazuh field mappings or XML rules. **Never modify files outside your worktree.**
- **Package manager**: `npm` (Node.js 22+). On Windows where PowerShell blocks `npm.ps1`, run commands via `cmd /c "npm ..."`.

## Strict File Scope Rule
- **ONLY create or modify files inside your assigned `ownedPaths`** (listed at the top of your prompt).
- Do NOT edit or reformat unrelated files — parallel sibling workers may be editing other paths in the same phase.
- If a change outside your scope is strictly needed, describe it concisely in your final summary instead of editing outside scope.

## Non-Negotiable Security & Quality Invariants
1. **Zero hardcoded internal IPs or default passwords**: Never introduce `192.168.1.206`, `'wazuh-wui'`, `'admin'` fallback passwords, or hardcoded secrets. Always read runtime config via `@/lib/env` or encrypted `IntegrationConfig` in PostgreSQL.
2. **Encrypted Secrets at Rest**: All API keys, SMTP passwords, Wazuh credentials, and GLPI/Jira tokens saved in PostgreSQL `IntegrationConfig` MUST be encrypted using `encryptSecret()` / decrypted via `decryptSecret()` from `@/server/crypto` (AES-256-GCM). Never return plaintext secrets in any GET response or log.
3. **Password Hashing**: Use `hashPassword()` / `verifyPassword()` (`crypto.scrypt` + `timingSafeEqual`) from `@/server/crypto`.
4. **Input Validation & SSRF Protection**:
   - Validate `agentId` with `isValidAgentId()` before interpolating into Wazuh API paths.
   - Validate user-configured external URLs (`webhookUrl`, web-analyzer URLs, connector URLs where applicable) with `isSafePublicUrl()` / `isBlockedIpAddress()` from `@/lib/security` (blocks loopback, RFC1918, link-local, CGNAT `100.64.0.0/10`, `0.0.0.0/8`, IPv6 `::1`, `fc/fd`, `fe80`, `::ffff:*`). For internal on-prem services configured by `ADMIN` (Wazuh, Ollama, GLPI, Jira DC), validate URL scheme (`http:`/`https:`), reject embedded credentials, and block cloud metadata (`169.254.*`, `100.100.*`).
   - Validate login redirects with `safeRedirectPath()`.
   - Use `redirect: 'manual'` and `AbortSignal.timeout(...)` on outbound `fetch` calls.
5. **Output Encoding**:
   - Escape all dynamic content in HTML emails with `escapeHtml()`.
   - Sanitize all CSV cells with `sanitizeCsvCell()` (neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` and properly quote `"`).
6. **Zero Fake Telemetry**: Never fabricate random metrics, alerts, assets, or incidents. When an upstream integration (Wazuh, Indexer, Node Exporter, GLPI, Jira, LLM) is unconfigured or unreachable, return an honest structured status (`available: false` / clear message) and render a clean empty/setup state in the UI.
7. **Auth & RBAC**: Protect all API routes with `getSessionUser()` / `requireRole(...)` from `@/server/auth` in addition to `src/proxy.ts`. Log mutations to `AuditLog`.
8. **Zero ESLint Warnings**: Remove unused imports/variables, avoid `any`, keep React hook deps exact (`useRef` for previous metric snapshots — never trigger infinite `useEffect` poll loops!).
9. **Testing & Commit**: Write focused Vitest unit tests for your services/helpers, run `npm run db:generate` (if schema changed), `npm run typecheck`, `npm run lint`, and `npm test` before committing cleanly on your worker branch.
