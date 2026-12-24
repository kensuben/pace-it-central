# Worker 0: Platform Foundation (Schema, Migration, Auth/RBAC, Crypto, Security/Env, 4-Pillar AppShell)

## Objective
Extend the `pace-digitaltwin` base into the unified **PACE IT Central Management** foundation:
1. Extend `prisma/schema.prisma` with Auth/RBAC, Vigil AI SOC, Native ITAM/ITSM, Device-SOC Link, and Encrypted Integration Config models + offline SQL migration.
2. Add required packages (`nodemailer`, `@google/generative-ai`, `recharts`, `d3-geo`, `topojson-client`, `cheerio` + `@types/*`) and worker npm scripts.
3. Implement `src/lib/security.ts`, `src/lib/env.ts`, `src/server/crypto.ts`, `src/server/auth/*`, `src/proxy.ts`, `/login`, `/api/auth/{login,logout,me}`.
4. Upgrade `src/components/app-shell.tsx` to the 4-pillar navigation (**SOC Monitor · Digital Twin · IT Assets · Admin**) with live user profile + Sign Out.
5. Keep all existing Digital Twin pages, APIs, and tests working.

## Tasks

### 1. Dependencies & Worker Scripts (`package.json`)
- Install runtime deps: `nodemailer`, `@google/generative-ai`, `recharts`, `d3-geo`, `topojson-client`, `cheerio`.
- Install devDeps: `@types/nodemailer`, `@types/d3-geo`, `@types/topojson-client`.
- Run `npm install` so `package-lock.json` is updated cleanly.
- Add scripts:
  - `"worker:soc-triage": "tsx src/workers/socTriageWorker.ts"`
  - `"worker:soc-triage:once": "tsx src/workers/socTriageWorker.ts --once"`
  - `"worker:itam-sync": "tsx src/workers/itamSyncWorker.ts"`
  - `"worker:itam-sync:once": "tsx src/workers/itamSyncWorker.ts --once"`
- Do NOT upgrade existing Next/React/Prisma/Zod versions.

### 2. Extend `prisma/schema.prisma` & Create Offline Migration
Append the following enums and models (preserving ALL existing Digital Twin models intact):

- **Auth & RBAC**:
  - `enum UserRole { ADMIN SOC_ANALYST IT_ENGINEER VIEWER }`
  - `model User`: `id`, `username @unique`, `email @unique`, `name`, `passwordHash`, `role UserRole @default(VIEWER)`, `isActive Boolean @default(true)`, `lastLoginAt DateTime?`, `createdAt`, `updatedAt`, relations to `UserSession[]`, `SocCase[]` (assigned), `SocApprovalAction[]` (decided), `ItTicket[]` (assigned/created), `AuditLog[]`.
  - `model UserSession`: `id`, `userId`, `tokenHash @unique`, `ipAddress?`, `userAgent?`, `expiresAt`, `revokedAt?`, `createdAt` (cascade delete on `User`).
- **AuditLog**:
  - Keep all existing fields on `AuditLog`; add optional `actorUserId String?` with optional relation to `User` (`onDelete: SetNull`).
- **Encrypted Integration Config**:
  - `model IntegrationConfig`: `id`, `key String @unique` (e.g. `'wazuh'`, `'llm'`, `'smtp'`, `'notifications'`, `'glpi'`, `'jira'`, `'thresholds'`), `configJson Json`, `secretsEnc String?` (AES-256-GCM JSON string encrypted with `encryptSecret`), `isEnabled Boolean @default(false)`, `updatedById String?`, `updatedAt DateTime @updatedAt`.
- **Vigil AI SOC**:
  - `enum AlertSourceType { WAZUH FIREWALL ENTRA_ID EDR NETWORK MANUAL }`
  - `enum SocAlertOutcome { RESOLVED_AUTO CLOSED_HUMAN STILL_WORKING ON_CASE NEEDS_YOU DISMISSED_NOISE EXCLUDED WAITING_TRIAGE NOT_PICKED_UP }`
  - `enum SocCaseStatus { OPEN INVESTIGATING NEEDS_APPROVAL CONTAINED RESOLVED CLOSED }`
  - `enum SocApprovalStatus { PENDING APPROVED REJECTED EXPIRED }`
  - `model AlertSource`: `id`, `key @unique`, `name`, `type AlertSourceType`, `isEnabled Boolean @default(true)`, `configJson Json?`, `lastPolledAt DateTime?`, `createdAt`, `updatedAt`.
  - `model SocAlertEvent`: `id`, `externalId String`, `sourceId`, `ruleId String?`, `ruleLevel Int @default(0)`, `ruleDescription String`, `ruleGroups String[]`, `mitreIds String[]`, `agentId String?`, `agentName String?`, `agentIp String?`, `srcIp String?`, `dstIp String?`, `filePath String?`, `severity String`, `rawJson Json`, `outcome SocAlertOutcome @default(WAITING_TRIAGE)`, `confidence Int?`, `aiSummary String?`, `caseId String?`, `ticketId String?`, `occurredAt DateTime`, `triagedAt DateTime?`, `createdAt DateTime @default(now())`, `updatedAt DateTime @updatedAt`, `@@unique([sourceId, externalId])`, indexes on `[outcome, occurredAt]`, `[caseId]`, `[agentId]`.
  - `model SocCase`: `id`, `caseNumber Int @unique @default(autoincrement())`, `title`, `summary?`, `status SocCaseStatus @default(OPEN)`, `severity String`, `confidence Int?`, `riskScore Int?`, `mitreIds String[]`, `deviceInstanceId String?`, `assetProfileId String?`, `assignedToId String?`, `ticketId String?`, `aiVerdict String?`, `falseCloseMeasured Boolean @default(false)`, `resolvedAt DateTime?`, `closedAt DateTime?`, `createdAt`, `updatedAt`.
  - `model SocCaseRun`: `id`, `caseId`, `provider String`, `model String`, `status String`, `stepsJson Json`, `outputJson Json?`, `error String?`, `durationMs Int?`, `startedAt DateTime @default(now())`, `finishedAt DateTime?`.
  - `model SocApprovalAction`: `id`, `caseId`, `actionType String`, `targetLabel String`, `payloadJson Json`, `reason String`, `riskLevel String`, `status SocApprovalStatus @default(PENDING)`, `decidedById String?`, `decisionNote String?`, `decidedAt DateTime?`, `executedAt DateTime?`, `executionResult Json?`, `createdAt`.
  - `model SocRule`: `id`, `code String @unique`, `name`, `category String`, `severity String`, `description`, `mitreTactic String?`, `mitreTechnique String?`, `mitreTechniqueId String?`, `wazuhRuleIds String[]`, `conditions String`, `action String`, `isExclusion Boolean @default(false)`, `enabled Boolean @default(true)`, `createdAt`, `updatedAt`.
  - `model DeviceSocLink`: `id`, `deviceInstanceId String @unique` (relation to `DeviceInstance` `onDelete: Cascade`), `wazuhAgentId String @unique`, `wazuhAgentName String?`, `wazuhAgentIp String?`, `wazuhAgentMac String?`, `matchMethod String` (`'IP' | 'MAC' | 'HOSTNAME' | 'MANUAL'`), `agentStatus String?`, `lastMetricsJson Json?`, `vulnSummaryJson Json?`, `lastSyncedAt DateTime?`, `createdAt`, `updatedAt`.
- **Native ITAM & ITSM**:
  - `enum OrgUnitKind { ORGANIZATION LOCATION DEPARTMENT }`
  - `enum AssetStatus { IN_USE IN_STOCK MAINTENANCE RETIRED DISPOSED LOST }`
  - `enum ExternalItamSource { NATIVE GLPI JIRA }`
  - `enum TicketStatus { OPEN IN_PROGRESS WAITING RESOLVED CLOSED }`
  - `enum TicketPriority { LOW MEDIUM HIGH CRITICAL }`
  - `enum TicketSource { MANUAL SOC_AI GLPI JIRA }`
  - `model OrganizationUnit`: `id`, `code String @unique`, `name`, `kind OrgUnitKind`, `parentId String?` (self-relation), `supportTeam String?`, `description String?`, `externalSource ExternalItamSource @default(NATIVE)`, `externalId String?`, `createdAt`, `updatedAt`.
  - `model Person`: `id`, `employeeCode String? @unique`, `fullName`, `email String @unique`, `phone String?`, `title String?`, `departmentId String?`, `locationId String?`, `externalSource ExternalItamSource @default(NATIVE)`, `externalId String?`, `isActive Boolean @default(true)`, `createdAt`, `updatedAt`.
  - `model AssetProfile`: `id`, `assetTag String @unique`, `name`, `category String`, `serialNumber String?`, `manufacturer String?`, `modelName String?`, `status AssetStatus @default(IN_USE)`, `deviceInstanceId String? @unique` (optional relation to `DeviceInstance` `onDelete: SetNull`), `ownerId String?` (relation to `Person`), `orgUnitId String?`, `locationId String?`, `purchaseDate DateTime?`, `warrantyExpiry DateTime?`, `purchaseCostVnd Float?`, `notes String?`, `externalSource ExternalItamSource @default(NATIVE)`, `externalId String?`, `lastSyncedAt DateTime?`, `createdAt`, `updatedAt`.
  - `model Contract`: `id`, `contractNumber String @unique`, `title`, `vendorName String`, `kind String` (`'WARRANTY' | 'SUPPORT' | 'MAINTENANCE' | 'LEASE' | 'OTHER'`), `startDate DateTime`, `endDate DateTime`, `costVnd Float?`, `orgUnitId String?`, `notes String?`, `createdAt`, `updatedAt`.
  - `model SoftwareLicense`: `id`, `name`, `vendor String`, `licenseKeyEnc String?`, `seatsTotal Int @default(1)`, `seatsUsed Int @default(0)`, `expiryDate DateTime?`, `costVnd Float?`, `contractId String?`, `createdAt`, `updatedAt`.
  - `model ItTicket`: `id`, `ticketNumber Int @unique @default(autoincrement())`, `title`, `description`, `status TicketStatus @default(OPEN)`, `priority TicketPriority @default(MEDIUM)`, `source TicketSource @default(MANUAL)`, `externalSource ExternalItamSource?`, `externalId String?`, `externalUrl String?`, `socCaseId String?`, `deviceInstanceId String?`, `assetProfileId String?`, `assigneeId String?`, `createdById String?`, `resolutionNote String?`, `resolvedAt DateTime?`, `closedAt DateTime?`, `createdAt`, `updatedAt`.
  - `model ItamSyncRun`: `id`, `connector String` (`'GLPI' | 'JIRA'`), `direction String`, `status String`, `pulledCount Int @default(0)`, `pushedCount Int @default(0)`, `errorCount Int @default(0)`, `summaryJson Json?`, `error String?`, `startedAt DateTime @default(now())`, `finishedAt DateTime?`.

- Ensure `npm run db:generate` runs cleanly!
- Generate a matching SQL migration under `prisma/migrations/<timestamp>_it_central_foundation/migration.sql` (use `prisma migrate diff --from-schema ... --to-schema ... --script` or write clean valid PostgreSQL DDL matching the new models/enums/indexes if no live DB is running in the worktree).

### 3. Security, Env & Crypto Modules
- `src/lib/security.ts`:
  - `isValidAgentId`, `isPrivateIpv4`, `isLoopbackIpv4`, `isBlockedIpAddress` (handles IPv4-mapped IPv6 `::ffff:a.b.c.d` AND hex form `::ffff:7f00:1`, CGNAT `100.64.0.0/10`, `0.0.0.0/8`, `169.254.0.0/16`, `100.100.0.0/16`, `::1`, `fc/fd`, `fe80`), `isAllowedAgentIp`, `isSafePublicUrl`, `isSafeAdminServiceUrl` (allows private/internal hosts for admin-configured Wazuh/GLPI/Jira/Ollama, still blocks embedded creds and cloud metadata), `safeRedirectPath`, `escapeHtml`, `sanitizeCsvCell`.
- `src/lib/env.ts`:
  - Dynamic getters (no stale module-level snapshots, ZERO hardcoded `192.168.1.206`!): `getJwtSecret()`, `getEncryptionSecret()`, `getAllowedOrigin()`, `getWazuhApiCredentials()`, `getWazuhIndexerConfig()`, `getWazuhManagerHost()`, `isTlsVerifyDisabled()`.
- `src/server/crypto.ts`:
  - `hashPassword(password: string): string` (`scrypt:<salt_b64>:<hash_b64>`).
  - `verifyPassword(password: string, storedHash: string): boolean` (`crypto.timingSafeEqual`).
  - `encryptSecret(plaintext: string): string` (AES-256-GCM `enc:v1:<iv>:<tag>:<ct>` using key derived from `ENCRYPTION_KEY || JWT_SECRET`; throws clearly if missing `< 32` chars).
  - `decryptSecret(stored: string): string`.
  - `hashSessionToken(token: string): string` (SHA-256 hex for storing `UserSession.tokenHash`).

### 4. Local Auth, RBAC, `proxy.ts` & Login UI
- `src/server/auth/index.ts`:
  - Cookie name: `'pace_session'`.
  - `createSessionForUser(user, meta)` -> generates 32-byte random opaque token, stores SHA-256 hash in `UserSession`, returns token.
  - `getSessionUser(req?)` -> reads `pace_session` cookie (via `cookies()` or `NextRequest`), validates active session + `user.isActive` in PostgreSQL (also support lightweight HMAC check in `proxy.ts` OR session cookie check so `proxy.ts` stays fast/Edge-compatible!).
    - **Recommended Next.js 16 pattern**: Issue a **signed session cookie** (`<sessionId>.<hmacSha256>`) verified cleanly in `src/proxy.ts` via Web/Node crypto, while API routes call `getSessionUser()` to confirm the session isn't revoked in PostgreSQL and fetch live `role`!
  - `requireAuth()`, `requireRole(allowedRoles: UserRole[])` throwing typed `AppError` (`401`/`403`).
  - Role matrix helper:
    - `ADMIN`: full access everywhere.
    - `SOC_ANALYST`: full read + SOC alerts/cases/approvals/rules-read/tickets/device-links read & triage; NO `/admin/**`, NO user/settings/integration mutations.
    - `IT_ENGINEER`: full Digital Twin + ITAM assets/org/contracts/tickets + device-links write; NO SOC destructive actions, NO `/admin/**`.
    - `VIEWER`: read-only across dashboards (no mutations anywhere).
- `src/app/api/auth/login/route.ts`: `POST` with `zod`, bounded in-memory rate-limit map, `verifyPassword`, sets `HttpOnly`, `SameSite=Strict`, `Secure` (in prod) cookie.
- `src/app/api/auth/logout/route.ts`: `POST` only (no GET CSRF!), revokes DB session, clears cookie.
- `src/app/api/auth/me/route.ts`: `GET` returns `{ authenticated: true, user: { id, username, email, name, role } }` with `Cache-Control: no-store`.
- `src/proxy.ts`: protect all pages & `/api/**` EXCEPT `/login`, `/api/auth/login`, `/api/auth/logout`, `/api/health/**`, `/_next/**`, `/favicon.ico`. Return `401` JSON for unauthenticated `/api/*`, redirect to `/login?redirect=<safePath>` for pages. Never leak user/role headers back on HTTP responses!
- `src/app/login/page.tsx`: polished login UI consistent with `pace-digitaltwin`'s dark theme, uses `safeRedirectPath()` for redirect target.
- `next.config.ts`: add security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, practical CSP) and `serverExternalPackages: ["nodemailer"]`.

### 5. Upgrade `AppShell` (`src/components/app-shell.tsx`) & Seed (`prisma/seed.ts`)
- Upgrade `AppShell` keeping ALL existing Digital Twin links intact, organized into 4 clean groups:
  - **SOC Monitor**: `/soc` (Vigil Alert Flow), `/soc/cases` (AI Cases & Approvals), `/soc/alerts` (Alert Queue), `/soc/logs` (Event Explorer), `/soc/vulnerabilities`, `/soc/mitre`, `/soc/devices` (Device Links), `/soc/rules`, `/soc/reports`, `/soc/tools`.
  - **Digital Twin**: existing groups (`/topology`, `/design-wizard`, `/network-config`, `/validation`, `/inventory`, `/catalog`, `/costs`, `/drawings`, `/racks`, `/scenarios`, `/scenarios/compare`).
  - **IT Assets**: `/assets`, `/organization`, `/assets/contracts`, `/tickets`.
  - **Admin**: `/admin/users`, `/admin/settings`, `/admin/integrations`, `/admin/audit`.
- Fetch `/api/auth/me` inside `AppShell` to display current user name/role + working **Sign Out** button (`POST /api/auth/logout`).
- Update `prisma/seed.ts` to seed:
  - Default `ADMIN` user (password read from `process.env.INITIAL_ADMIN_PASSWORD`; skip or warn cleanly if unset rather than hardcoding a weak password!).
  - Default `AlertSource` row (`key: 'wazuh'`, `type: 'WAZUH'`).
  - Default `SocRule` rows (synced with `soc-custom-rules.xml` IDs `100300`, `100401`, `100500-100502`, zero overlapping Wazuh IDs).
- Update `src/app/layout.tsx` metadata title to `"PACE IT Central Management"`.

### 6. Unit Tests
- `tests/unit/security/security.test.ts`: test all helpers in `src/lib/security.ts` (IPv4/IPv6/mapped-IPv6 SSRF, `isValidAgentId`, `safeRedirectPath`, `escapeHtml`, `sanitizeCsvCell`).
- `tests/unit/auth/crypto-and-token.test.ts`: test `hashPassword`/`verifyPassword`, `encryptSecret`/`decryptSecret`, tampered ciphertext, signed cookie verify/tamper.

## Verification Before Finishing
- `npm run db:generate`
- `npm run typecheck`
- `npm run lint`
- `npm test`
Commit cleanly on your worker branch.
