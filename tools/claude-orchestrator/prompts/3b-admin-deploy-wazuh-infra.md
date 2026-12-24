# Worker 3B: Admin UI (Users/Settings/Audit), Docker Workers, Caddy & Hardened Wazuh Infra

## Objective
Implement the **Admin Control Plane** (`/admin/users`, `/admin/settings`, `/admin/audit`), update production Docker/Compose/Caddy deployment configs to run the unified platform + background workers (`pdf-worker`, `soc-triage-worker`, `itam-sync-worker`), and add the fixed, hardened Wazuh rules & collector scripts under `infra/wazuh/`.

Use `getPrismaClient()`, `@/server/crypto`, `@/server/auth`, `@/lib/security`, and `@/lib/env`.

## Tasks

### 1. Admin Services & APIs (`src/server/admin/`, `src/app/api/admin/`)
All routes require **`ADMIN`** role via `requireRole(['ADMIN'])` and write `AuditLog` entries on every mutation.

- `usersService.ts` + `src/app/api/admin/users/route.ts` (`GET`, `POST`) & `[userId]/route.ts` (`PATCH`, `DELETE`):
  - List users (NEVER select/return `passwordHash`!).
  - Create user with `zod` validation (password min 10 chars, hashed with `hashPassword()`).
  - Update user (`name`, `role`, `isActive`, optional `newPassword`).
  - Prevent an admin from deleting or deactivating **their own** active account or removing the **last active ADMIN**!
  - Revoke active `UserSession` rows when a user is deactivated or password is reset.
- `settingsService.ts` + `src/app/api/admin/settings/route.ts` (`GET`, `PUT`):
  - Manages `IntegrationConfig` keys:
    - `'wazuh'`: `managerUrl`, `apiUser`, `indexerUrl`, `indexerUser`, secret fields `apiPassword`, `indexerPassword`.
    - `'llm'`: `enabled`, `provider` (`'ANTHROPIC' | 'GEMINI' | 'OPENAI_COMPAT'`), `model`, `baseUrl` (for Ollama/OpenAI-compat), secret `apiKey`.
    - `'smtp'`: `host`, `port`, `secure`, `user`, `from`, `to`, `allowSelfSigned` (default `false`), secret `password`.
    - `'notifications'`: `emailEnabled`, `slackEnabled`, `webhookUrl` (validated `isSafePublicUrl` when set!), `ipWhitelist`.
    - `'thresholds'`: `cpuWarning`, `memoryWarning`, `diskCritical`, `autoTicketSeverity` (`'CRITICAL' | 'HIGH' | 'NONE'`).
  - Encrypts all secrets via `encryptSecret()` before storing in `secretsEnc`.
  - On `PUT`, leaving a secret blank preserves the existing encrypted value (support explicit `clear<Field>` booleans).
  - On `GET`, NEVER returns plaintext secrets — only `*Configured: boolean` flags!
  - Also validates admin URLs with `isSafeAdminServiceUrl()`.
- `auditService.ts` + `src/app/api/admin/audit/route.ts` (`GET`):
  - Filterable, paginated query over `AuditLog` (`action`, `entityType`, `actorUserId`, `search`, `page`, `limit`).

### 2. Admin UI Pages (`src/app/admin/` & `src/components/admin/`)
Wrap every page in `<AppShell>`.
- `/admin/users` + `users-manager.tsx`: User list, role badges, active toggle, Create/Edit/Reset Password modal, self-lockout guard message.
- `/admin/settings` + `settings-manager.tsx`: Tabbed configuration UI (**Wazuh SIEM · Multi-LLM AI · Email & Alerts · Thresholds**), showing `"Configured — leave blank to keep"` badges for every secret, `allowSelfSigned` checkbox (off by default), Ollama local URL guidance, and zero hardcoded `192.168.1.206` defaults.
- `/admin/audit` + `audit-viewer.tsx`: Searchable Audit Log table with expandable JSON diff/payload viewer.

### 3. Unified Docker, Compose & Caddy (`Dockerfile`, `compose.yaml`, `deploy/`)
- `Dockerfile`:
  - Keep existing `base`, `dependencies`, `migrator-dependencies`, `builder`, `migrator`, `pdf-worker`, and `runner` stages intact!
  - Add two clean worker targets reusing `migrator-dependencies`:
    - **`soc-triage-worker`**: `CMD ["npm", "run", "worker:soc-triage"]`
    - **`itam-sync-worker`**: `CMD ["npm", "run", "worker:itam-sync"]`
  - Ensure `ca-certificates` stays installed so `NODE_EXTRA_CA_CERTS` works cleanly.
- `compose.yaml` (local stack):
  - Keep `postgres`, `app`, `pdf-worker`, `migrate`.
  - Add optional env pass-through (`JWT_SECRET`, `ENCRYPTION_KEY`, `INITIAL_ADMIN_PASSWORD`, `WAZUH_*`, `NODE_EXTRA_CA_CERTS`) and services `soc-triage-worker` & `itam-sync-worker` (under profile `["workers"]` or default with clean idle behavior when unconfigured!). Putting them on default with clean graceful idle when unconfigured is super smooth for local testing.
- `deploy/compose.prod.yaml`:
  - Add `soc-triage-worker`, `itam-sync-worker`, `pdf-worker`, and optional `caddy` reverse proxy service with `NODE_EXTRA_CA_CERTS`, `no-new-privileges:true`, and healthchecks.
  - Add `extra_hosts: ["host.docker.internal:host-gateway"]` on `app` and `soc-triage-worker` so on-prem deployments can reach host-local Wazuh/Node Exporter/Ollama if needed.
- `deploy/Caddyfile`:
  - Automatic HTTPS, `encode zstd gzip`, security headers (`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `-Server`), AND dedicated unbuffered proxy block for `/api/soc/alerts/stream` (`flush_interval -1`) so SSE alerts flow in real time.
- `deploy/env.example`: update with all unified env vars (`DATABASE_URL`, `JWT_SECRET`, `ENCRYPTION_KEY`, `INITIAL_ADMIN_PASSWORD`, `ALLOWED_ORIGIN`, `WAZUH_*`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OLLAMA_BASE_URL`, `ACME_EMAIL`, `GEOIP_DISABLED`).

### 4. Hardened Wazuh Configs (`infra/wazuh/`)
Port and FIX the legacy Wazuh XML rules & collector from `pace-soc` (read-only ref: `C:\Users\nt.nhan\Documents\GitHub\pace-soc\soc-agent\`):
- `infra/wazuh/soc_metrics_rules.xml`:
  - **CRITICAL FIX**: Replace broken regex `^[89]` (which fired HIGH alerts on 8% & 9%!) with:
    - HIGH (`80–94.99%`): `^(8[0-9]|9[0-4])(\.[0-9]+)?$`
    - CRITICAL (`95–100%`): `^(9[5-9]|100)(\.[0-9]+)?$`
- `infra/wazuh/soc_metrics_decoder.xml`: JSON decoder for `soc-metrics-json`.
- `infra/wazuh/soc-custom-rules.xml`: rules `100300`, `100401`, `100500`, `100501`, `100502` with `<mitre><id>...</id></mitre>` tags (`T1110`, `T1078`, `T1136`/`T1098`, `T1548.003`).
- `infra/wazuh/metrics-collector.sh`: `LC_ALL=C`, CPU computed via two `/proc/stat` snapshots (`0.5s` apart — no fragile `top` locale parsing), numeric validation, safe JSON escaping for hostname.
- `infra/wazuh/README.md`: short install instructions for deploying rules to Wazuh Manager and collector to Ubuntu agents.

### 5. Unit Tests (`tests/unit/admin/`)
- `adminServices.test.ts`: test self-deactivation/last-admin guard in `usersService`, secret preservation & encryption in `settingsService`, and masked GET output (zero plaintext secrets returned).

## Verification Before Finishing
- `npm run typecheck`
- `npm run lint` (zero warnings!)
- `npm test`
Commit cleanly on your worker branch.
