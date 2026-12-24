# Worker 1B: Multi-LLM Adapter, Vigil AI Triage Engine, Background Worker & Flow/Cases/Approvals APIs

## Objective
Build the **Vigil-style Agentic AI SOC Engine** inspired by the approved Vigil Alert Flow design:
`Alert Sources → Vigil AI Engine (Multi-LLM + Digital Twin/ITAM Context) → 9 Outcomes + Cases + Human-in-the-Loop Approvals + Auto-Ticket`.

Use `getPrismaClient()`, `@/lib/env`, `@/lib/security`, `@/server/crypto`, and `@/server/auth` from Phase 0.
Note: Do NOT edit files owned by Worker 1A (`src/server/soc/indexerClient.ts`, `wazuhClient.ts`, etc.). Instead, define clean small interfaces / minimal direct calls or dependency-injected callbacks in `vigilEngine.ts` (and wire live Indexer/Wazuh fetching via HTTP/helper inside `socTriageWorker.ts` using env config or clean imports that compile cleanly with Phase 0 — remember Worker 1A runs **in parallel**, so do NOT import files Worker 1A hasn't merged yet! Use small self-contained fetch helpers or adapter interfaces inside `src/server/soc/alertSources/`!).

## Tasks

### 1. Multi-LLM Provider Adapter (`src/server/ai/`)
- `types.ts`: `LlmProviderType = 'ANTHROPIC' | 'GEMINI' | 'OPENAI_COMPAT'`, `LlmConfig`, `TriageInput`, `TriageDecision` (validated with `zod`).
- `llmProvider.ts`:
  - Reads active config from PostgreSQL `IntegrationConfig(key: 'llm')` (decrypts `apiKey` via `decryptSecret`), with fallback to env (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OLLAMA_BASE_URL`).
  - Implements 3 providers behind a single `generateJsonWithLlm<T>(prompt, schema, opts)`:
    1. **`ANTHROPIC`**: native `fetch('https://api.anthropic.com/v1/messages')` with `x-api-key`, `anthropic-version: '2023-06-01'`, default model `claude-sonnet-4-5`, `AbortSignal.timeout(30000)`.
    2. **`GEMINI`**: `@google/generative-ai`, default model `gemini-2.5-flash` (maps deprecated `gemini-1.5-*` aliases cleanly).
    3. **`OPENAI_COMPAT`** (covers Ollama, vLLM, LM Studio, OpenAI): `POST ${baseUrl}/chat/completions` with optional Bearer key, validated via `isSafeAdminServiceUrl`, `AbortSignal.timeout(45000)`.
  - Graceful error handling & JSON extraction (strips accidental ```json fences before `zod` parsing).

### 2. Alert Source Adapter Pattern (`src/server/soc/alertSources/`)
- `types.ts`: `NormalizedAlert`, `AlertSourceAdapter` interface (`sourceKey`, `sourceType`, `fetchRecentAlerts(since: Date)`).
- `wazuhAdapter.ts`: self-contained adapter that queries Wazuh Indexer (`wazuh-alerts-*`) using `IntegrationConfig('wazuh')` / `getWazuhIndexerConfig()`, normalizing alerts (ID, timestamp, rule, mitre, agent, srcIp, dstIp, filePath, severity, rawJson). Includes `AbortSignal.timeout(10000)` and clean empty/error return when unconfigured.
- Extensible registry (`index.ts`) ready for future Firewall / Entra ID / EDR adapters.

### 3. Vigil AI Engine (`src/server/soc/vigilEngine.ts`)
Implements the 9-outcome state machine matching the Vigil screenshot:
1. **`EXCLUDED`**: matches an enabled `SocRule` with `isExclusion: true` (e.g. allowlisted IP/rule).
2. **`DISMISSED_NOISE`**: low-level or AI judges benign/noise with high confidence (default `ruleLevel < 5` heuristic when LLM unconfigured, or LLM verdict `noise`).
3. **`RESOLVED_AUTO`**: known self-healed / auto-mitigated low-impact pattern or auto-resolved case.
4. **`CLOSED_HUMAN`**: closed by an analyst/admin via UI.
5. **`STILL_WORKING`**: currently claimed by `socTriageWorker` (active AI investigation run).
6. **`ON_CASE`**: grouped into an open `SocCase` with no active run executing right now.
7. **`NEEDS_YOU`**: High/Critical alert or AI proposes an impactful action requiring **Human-in-the-loop approval** (`SocApprovalAction` with `status: PENDING`).
8. **`WAITING_TRIAGE`**: freshly ingested, queued for AI scoring.
9. **`NOT_PICKED_UP`**: scored above noise threshold but no case opened (e.g. medium/informational awaiting threshold or LLM disabled).

Key functions:
- `ingestAlerts(alerts: NormalizedAlert[], sourceId: string)`: idempotent upsert into `SocAlertEvent` (deduped by `(sourceId, externalId)`).
- `enrichAlertContext(alert)`: queries PostgreSQL directly for linked `DeviceSocLink` → `DeviceInstance` (Building/Floor/Zone/Rack/Category/Status) + `AssetProfile` (Owner/OrgUnit/Warranty) so the AI sees **exact physical + ownership context**!
- `triageAlert(alertId: string)`:
  - Wraps untrusted alert fields inside `<untrusted_security_data>...</untrusted_security_data>` tags (prompt injection defense).
  - Uses Multi-LLM if enabled; otherwise uses deterministic **rule-based fallback triage** (never crashes without an API key!).
  - Opens/attaches `SocCase` (correlating by `agentId` + primary `mitreId`/`ruleId` within 1h window), writes `SocCaseRun`, creates `SocApprovalAction` (`PENDING`) when action requires human approval (`NEEDS_YOU`), and optionally auto-creates an `ItTicket` (`source: 'SOC_AI'`) in PostgreSQL for `CRITICAL`/`HIGH` cases.
- `getVigilFlowStats(range: 'today' | '7d' | '30d' | 'all')`:
  - Returns exact Sankey counts for the UI: `{ totalAlertsIn, sources: [...], outcomes: { RESOLVED_AUTO, CLOSED_HUMAN, STILL_WORKING, ON_CASE, NEEDS_YOU, DISMISSED_NOISE, EXCLUDED, WAITING_TRIAGE, NOT_PICKED_UP }, outcomeCaseCounts: {...}, openDecisionsCount, falseCloseRateMeasured: false, footer: { ticketsCreated, paused, stuck, incidents } }`.

### 4. Case & Approval Service (`src/server/soc/caseService.ts`)
- List/filter/get `SocCase` with linked `SocAlertEvent[]`, `SocCaseRun[]`, `SocApprovalAction[]`, `DeviceInstance`, `AssetProfile`, `ItTicket`.
- Update case status (`OPEN` -> `INVESTIGATING` -> `CONTAINED` -> `RESOLVED` -> `CLOSED`), assign analyst, add notes, update linked alerts to `CLOSED_HUMAN` when closed by person.
- Approve / Reject `SocApprovalAction` (`ADMIN` or `SOC_ANALYST` only; logs `AuditLog`; if approved and `actionType` is `'RESTART_AGENT'` / `'CLOSE_CASE'` / `'CREATE_TICKET'`, records decision & executes safe internal actions like `CLOSE_CASE` / `CREATE_TICKET`, or marks external Wazuh action queued with clear result).

### 5. Background Worker (`src/workers/socTriageWorker.ts`)
Follows the exact pattern of `src/workers/pdfWorker.ts`:
- Supports `--once` flag for single run & continuous loop (default `15000ms` interval).
- Tick: (1) poll enabled `AlertSource` adapters (`Wazuh`), (2) ingest new alerts, (3) process up to 10 `WAITING_TRIAGE` alerts through `triageAlert()`, (4) log concise stats.

### 6. REST APIs (`src/app/api/soc/`)
- `flow/route.ts`: `GET ?range=today|7d|30d|all` (returns Vigil Sankey graph data).
- `cases/route.ts`: `GET` (filter status/severity/search, paginated) + `POST` (manual case creation).
- `cases/[caseId]/route.ts`: `GET`, `PATCH` (status/assignment/note, `ADMIN`/`SOC_ANALYST`).
- `approvals/[approvalId]/route.ts`: `POST` (`{ decision: 'APPROVE' | 'REJECT', note? }`, `ADMIN`/`SOC_ANALYST`, writes `AuditLog`).
- `ai/analyze/route.ts`: `POST` supporting both `{ type: 'logs', logs }` (max 50, truncated) and `{ type: 'alert', data }` using `llmProvider.ts`.

### 7. Unit Tests (`tests/unit/soc/vigil/`)
- `llmProvider.test.ts`: test fence stripping, zod validation, provider switching (mock `fetch` for Anthropic & OpenAI-compat).
- `vigilEngine.test.ts`: test all 9 outcome classifications, exclusion rules, fallback deterministic triage when LLM disabled, prompt-injection framing, and Sankey aggregation counts.

## Verification Before Finishing
- `npm run typecheck`
- `npm run lint`
- `npm test`
Commit cleanly on your worker branch.
