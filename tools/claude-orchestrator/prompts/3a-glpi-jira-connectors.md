# Worker 3A: GLPI & Jira Service Management/Assets Connectors + Sync Worker

## Objective
Add pluggable **GLPI** and **Jira Service Management / Assets (Insight)** connectors so **PACE IT Central** can pull/push IT assets and sync/create tickets using either GLPI or Jira as an external source while keeping its native PostgreSQL ITAM as the unified operational catalog.

Use `getPrismaClient()`, `@/lib/security`, `@/server/crypto`, `@/server/auth`, and `src/server/itam/*` from Phases 0–1.

## Tasks

### 1. Connector Contract & Shared Types (`src/server/itam/connectors/`)
- `types.ts`:
  - `ExternalAssetRecord`: `{ externalId, assetTag?, name, category, serialNumber?, manufacturer?, modelName?, status?, ownerEmail?, ownerName?, locationName?, departmentName?, purchaseDate?, warrantyExpiry?, raw? }`
  - `ExternalTicketInput` / `ExternalTicketRecord`: `{ externalId, url?, status?, title, description, priority }`
  - `ConnectionTestResult`: `{ ok: boolean; message: string; details?: Record<string, unknown> }`
  - `ItamConnector` interface:
    - `readonly source: 'GLPI' | 'JIRA'`
    - `testConnection(): Promise<ConnectionTestResult>`
    - `pullAssets(opts?: { limit?: number }): Promise<ExternalAssetRecord[]>`
    - `pushAsset(asset: ExternalAssetRecord): Promise<{ externalId: string; url?: string }>`
    - `createTicket(ticket: ExternalTicketInput): Promise<{ externalId: string; url?: string }>`
    - `getTicketStatus(externalId: string): Promise<{ status: string; url?: string } | null>`
- `config.ts`:
  - Loads & saves `IntegrationConfig(key: 'glpi')` and `IntegrationConfig(key: 'jira')` with AES-256-GCM encrypted `secretsEnc` (`encryptSecret` / `decryptSecret`).
  - Returns masked public view (`apiTokenConfigured: boolean`, `appTokenConfigured: boolean`, `userTokenConfigured: boolean`).
  - Validates base URLs using `isSafeAdminServiceUrl()` (blocks cloud metadata & embedded credentials while allowing internal on-prem GLPI/Jira DC!).

### 2. GLPI REST API Connector (`src/server/itam/connectors/glpiConnector.ts`)
Implements GLPI v9.5 / v10 REST API (`apirest.php`):
- Uses `App-Token` + `Authorization: user_token <token>` (from decrypted config) to call `GET /initSession`, always calls `GET /killSession` in `finally`!
- Uses `AbortSignal.timeout(12000)` and `redirect: 'manual'` on all calls.
- `testConnection()`: calls `initSession` + `getMyProfiles` + `killSession`.
- `pullAssets()`: fetches `Computer` and `NetworkEquipment` (with `expand_dropdowns=true&range=0-199`), normalizes serial, manufacturer, model, status, user/owner, location into `ExternalAssetRecord[]`.
- `pushAsset()`: creates/updates `Computer` or `NetworkEquipment` item in GLPI.
- `createTicket()`: `POST /Ticket` mapping priority (`LOW..CRITICAL` -> GLPI 2..5).
- `getTicketStatus()`: maps GLPI status codes (1..6) cleanly back to `TicketStatus`.

### 3. Jira Service Management / Assets Connector (`src/server/itam/connectors/jiraConnector.ts`)
Implements Jira Cloud & Data Center REST API v3/v2 + JSM Assets (Insight) REST API:
- Supports Basic Auth (`email + apiToken` for Cloud) or Bearer PAT (for Data Center).
- `testConnection()`: calls `/rest/api/3/myself` (or DC `/rest/api/2/myself`).
- `pullAssets()`: queries configured Assets workspace/objectSchema via AQL (`objectSchemaId`, `aqlQuery` configurable), normalizes attributes into `ExternalAssetRecord[]` (gracefully explains if JSM Assets is not licensed/configured).
- `pushAsset()`: creates/updates object in Assets schema (or clear unsupported error if write schema not configured).
- `createTicket()`: `POST /rest/api/3/issue` (or v2) using configured `projectKey` & `issueType` (mapping priority cleanly), returns `{ externalId: key, url }`.
- `getTicketStatus()`: fetches issue status category (`To Do` / `In Progress` / `Done`) and maps to `TicketStatus`.

### 4. Sync Engine & Worker (`src/server/itam/connectors/syncService.ts`, `src/workers/itamSyncWorker.ts`)
- `runItamSync({ connector: 'GLPI' | 'JIRA', direction: 'PULL' | 'PUSH' | 'BOTH', dryRun?: boolean })`:
  - Upserts `ItamSyncRun` record (`RUNNING` -> `SUCCEEDED` | `FAILED`).
  - On `PULL`: upserts `OrganizationUnit` (locations/departments), `Person` (when email present), and `AssetProfile` matched by `(externalSource, externalId)` or `assetTag` — preserving **IT Central as source-of-truth for `deviceInstanceId` (Digital Twin link)** while enriching Owner/Department/Warranty/Serial from GLPI/Jira!
  - On `PUSH`: pushes native `ItTicket` rows with `externalId == null` (when `autoPushTickets` enabled) and syncs statuses for linked external tickets.
  - On `dryRun: true`: computes preview diff counts without writing to PostgreSQL!
- `src/workers/itamSyncWorker.ts`:
  - Follows `pdfWorker.ts` pattern (`--once` flag + loop). Checks enabled `glpi` and `jira` configs and runs scheduled sync respecting configured `syncIntervalMinutes` (default `60`).

### 5. REST APIs (`src/app/api/integrations/itam/`)
Require **`ADMIN`** role (`requireRole(['ADMIN'])`) on all routes:
- `route.ts`: `GET` returns public masked config for both `glpi` and `jira` + last 15 `ItamSyncRun` logs; `PUT` updates config/secrets cleanly (leaving blank secret preserves existing encrypted value).
- `test/route.ts`: `POST { connector: 'GLPI' | 'JIRA', config? }` tests connection cleanly without leaking secrets.
- `sync/route.ts`: `POST { connector: 'GLPI' | 'JIRA', direction: 'PULL' | 'PUSH' | 'BOTH', dryRun?: boolean }` runs sync/dry-run and writes `AuditLog`.

### 6. Admin Integrations UI (`src/app/admin/integrations/page.tsx` & `src/components/admin/itam-integrations-panel.tsx`)
Wrap in `<AppShell>`:
- Side-by-side / tabbed configuration cards for **GLPI Connector** and **Jira Service Management / Assets Connector**:
  - Enable toggle, Base URL, tokens/credentials with `"Configured — leave blank to keep"` indicators, mapping options (`syncIntervalMinutes`, `autoPushTickets`, Jira `projectKey`/`issueType`/`workspaceId`/`objectSchemaId`, sync direction).
  - Working buttons: **`Save Config`**, **`Test Connection`**, **`Dry-Run Preview`**, **`Sync Now`**.
- **Sync History Table**: displays recent `ItamSyncRun` rows (connector, direction, status, pulled/pushed/errors, duration, error message).

### 7. Unit Tests (`tests/unit/itam/connectors/`)
- `glpiConnector.test.ts`: mock `fetch`; verify `initSession` + `killSession` always runs even on error, asset normalization, priority mapping.
- `jiraConnector.test.ts`: mock `fetch`; verify Cloud Basic vs DC Bearer auth, Assets AQL normalization, ticket create & status mapping.
- `syncService.test.ts`: verify `dryRun` makes zero writes and `PULL` preserves `deviceInstanceId` link.

## Verification Before Finishing
- `npm run typecheck`
- `npm run lint` (zero warnings!)
- `npm test`
Commit cleanly on your worker branch.
