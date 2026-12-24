# Worker 1A: SOC & Wazuh Core Backend Services + REST APIs

## Objective
Implement all core SOC backend services and hardened `/api/soc/*` route handlers in `pace-it-central`, fixing EVERY security and runtime bug identified in the legacy `pace-soc` audit.

Use `getPrismaClient()`, `@/lib/env`, `@/lib/security`, `@/server/crypto`, and `@/server/auth` from Phase 0.
You may consult `C:\Users\nt.nhan\Documents\GitHub\pace-soc\soc-agent\dashboard\` read-only for Wazuh field shapes.

## Tasks

### 1. Core Clients & Services (`src/server/soc/`)
- `wazuhClient.ts`:
  - Reads credentials from PostgreSQL `IntegrationConfig(key: 'wazuh')` (decrypted via `decryptSecret`) with fallback to `getWazuhApiCredentials()` from `@/lib/env`.
  - Deduplicates concurrent `getWazuhToken()` calls via `inFlightTokenPromise`.
  - Clears token & retries ONCE on HTTP `401`.
  - Retries HTTP `429` at most ONCE (clamped `Retry-After` `1..10s`).
  - Bounded `GET`-only response cache (`MAX = 200`, TTL `30s`).
  - Timeout via `AbortSignal.timeout(15000)`, clear descriptive TLS/network errors (no password leakage).
- `indexerClient.ts`:
  - Reads config from PostgreSQL `IntegrationConfig(key: 'wazuh')` (decrypted) with fallback to `getWazuhIndexerConfig()`.
  - `IndexerError` class (`status`, `code`, `details`).
  - `indexerRequest(path, opts)` & `indexerSearch(indexPattern, body, { fallbackBodyWithoutAggs })` (`ignore_unavailable=true&allow_no_indices=true`, 10s timeout, retries without aggs on 500).
  - `checkIndexerHealth()` and `getAlertIndicesStats()` (`_cat/indices/wazuh-alerts-*?format=json&bytes=b`).
- `rulesService.ts`:
  - CRUD over Prisma `SocRule` model (replacing legacy in-memory array!).
  - Exports `findEnabledSocRuleByWazuhId(ruleId)` and `MITRE_TACTIC_IDS` (exact ATT&CK IDs: `TA0043`, `TA0042`, `TA0001`..`TA0011`, `TA0040`).
- `syscollectorService.ts`:
  - Validates `agentId` via `isValidAgentId`.
  - Pulls latest `rule.id: 100010` metrics from Indexer; fallback to `/syscollector/${agentId}/{os,hardware}` with concurrency cap **5** (no wasted `/processes` call).
- `vulnerabilityService.ts`:
  - Primary (Wazuh 4.8+ / 4.14.x): queries `wazuh-states-vulnerabilities-*` via `indexerSearch` (severity, agentId, search filters + stats aggregation).
  - Fallback (Wazuh <= 4.7): `/vulnerability/${agentId}` Manager API (concurrency cap 5).
- `mitreService.ts`:
  - Cached STIX fetch with 15s timeout + concurrent dedupe + stale cache retention + offline fallback built from `SocRule` rows + exact `MITRE_TACTIC_IDS`.
  - Stats query via `indexerSearch` with defensive null guards on empty buckets.
- `geoipService.ts`:
  - `isBlockedIpAddress` private check, `encodeURIComponent(ip)`, 3s timeout, bounded TTL cache (24h hit / 5m error), max 30 uncached lookups per call, optional `GEOIP_DISABLED` / `GEOIP_API_URL`.
- `emailService.ts` & `notifierService.ts`:
  - Read SMTP/Slack/Webhook config from PostgreSQL `IntegrationConfig` (decrypted, zero HTTP self-fetch!).
  - `tls.rejectUnauthorized = !allowSelfSigned` (default verify TLS!).
  - SMTP timeouts (`10s` connect/greeting, `15s` socket).
  - Cooldown dedupe (`5m` per `${channel}:${ruleId}:${agentOrIp}`, bounded map).
  - `escapeHtml()` on every field in email HTML.
  - Validate Slack/Webhook URLs via `isSafePublicUrl()` (never accept `webhookUrl` from untrusted client body!).
- `alertStreamService.ts`:
  - Reusable alert normalization + dedupe helper for SSE stream.
- `webAnalyzerService.ts`:
  - Ported web analyzer with `safePublicFetch()` enforcing `isSafePublicUrl()`, DNS lookup + `isBlockedIpAddress()` on ALL resolved IPs, `redirect: 'manual'`, `8s` timeout, `2MB` body cap on EVERY fetch (main, SSL, robots, content). Replace `dns.google` with `node:dns/promises`.
- `metricsService.ts`:
  - Strict Prometheus parser extracting **last whitespace-delimited token** (ignores `NaN`, clamps `memUsed >= 0`).
  - Fetches Node Exporter with `isAllowedAgentIp()` check + `redirect: 'manual'` + `3s` timeout.

### 2. REST API Route Handlers (`src/app/api/soc/`)
Apply `requireAuth()` / `requireRole(...)` from `@/server/auth` on every route and validate inputs with `zod`:
- `agents/route.ts` (`GET` list or `?agentId=`, `POST` restart — `ADMIN` or `SOC_ANALYST`? Let's require `ADMIN` for restart, `isValidAgentId` check!).
- `alerts/route.ts` (`GET` unified Indexer alerts with `limit`, `page`, `severity`, `timeRange` allowlist, `agentId`, `ruleGroup`, `search` + fallback to Manager with `source: 'manager-fallback'`).
- `alerts/stream/route.ts` (`GET` SSE stream: `request.signal` abort listener, `cleanedUp` boolean guard for `activeStreams`, never overwrite cache on Indexer error, `X-Accel-Buffering: no`, bounded ID dedupe set).
- `alerts/trends/route.ts` (`GET ?days=7|14|30` using OpenSearch `date_histogram`).
- `logs/route.ts` (`GET` with `timeRange` allowlist, consistent `level` filter & mapper, `limit` `1..500`, `agentId`/`agent`, aggregation-500 fallback).
- `syscollector/route.ts` (`GET`).
- `vulnerabilities/route.ts` (`GET` Wazuh 4.8+ Indexer + fallback).
- `mitre/data/route.ts` & `mitre/stats/route.ts` (`GET`).
- `geoip/route.ts` (`GET` real top 30 public `data.srcip` aggregation from last 7d, 10m cache).
- `rules/route.ts` (`GET` all authenticated, `POST/PUT/DELETE` `ADMIN` only, persisted in PostgreSQL `SocRule`, logs `AuditLog`).
- `notifications/route.ts` & `notifications/test-email/route.ts` (`POST`, `ADMIN` for test-email, no client `webhookUrl` SSRF).
- `tools/inspector/route.ts` (`POST`: `search_agents`, `get_alerts` for all analysts; `restart_agent`, `trigger_scan` `ADMIN` only + `isValidAgentId`).
- `tools/portscan/route.ts` (`GET`: strict `isPrivateIpv4` + integer port `1..65535`).
- `tools/web-analyze/route.ts` (`POST`: `safePublicFetch`).
- `metrics/route.ts` (`GET`: `isAllowedAgentIp` + hardened Prometheus parser).
- `system/diagnostics/route.ts` (`GET`/`POST`: real Manager/Indexer/NodeExporter reachability, zero hardcoded IPs).

### 3. Unit Tests (`tests/unit/soc/core/`)
Add focused Vitest tests mocking `fetch` / Prisma for:
- `wazuhClient.test.ts` (token dedupe, 401 refresh once, 429 retry cap, GET-only cache).
- `indexerClient.test.ts` (timeout, auth header, agg-500 fallback, `NOT_CONFIGURED`).
- `notifierService.test.ts` (cooldown dedupe, HTML escaping, IP whitelist, SSRF webhook block).
- `vulnerabilityService.test.ts` (Wazuh 4.8+ mapping & fallback).
- `metricsAndGeoip.test.ts` (Prometheus last-token parsing, GeoIP TTL cache & private short-circuit).

## Verification Before Finishing
- `npm run typecheck`
- `npm run lint`
- `npm test`
Commit cleanly on your worker branch.
