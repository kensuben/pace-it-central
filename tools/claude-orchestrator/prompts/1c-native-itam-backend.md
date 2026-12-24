# Worker 1C: Native ITAM / CMDB / Ticketing Backend Services & APIs

## Objective
Implement the complete **Native ITAM & ITSM** backend layer stored in PostgreSQL via Prisma (`OrganizationUnit`, `Person`, `AssetProfile`, `Contract`, `SoftwareLicense`, `ItTicket`), with strict RBAC, `AuditLog` tracking, `zod` v4 validation, and safe CSV export.

Use `getPrismaClient()`, `@/lib/security`, `@/server/crypto`, `@/server/auth`, and `@/server/errors` from Phase 0.

## Tasks

### 1. Services (`src/server/itam/`)
Keep clean separation matching `pace-digitaltwin`'s service conventions (`AppError` for 400/404/409):
- `organizationService.ts`:
  - CRUD for `OrganizationUnit` (`ORGANIZATION`, `LOCATION`, `DEPARTMENT`).
  - Validates parent hierarchy (prevents self-parenting / cycles).
  - Returns enriched tree/list with real computed counts (`assetCount`, `personCount`, `activeDeviceCount`, `offlineDeviceCount` via linked `AssetProfile.deviceInstanceId` + `DeviceSocLink`).
  - Prevents accidental orphan issues on delete (clears child `parentId` & asset/person references or requires explicit detach).
- `personService.ts`:
  - CRUD for `Person` (unique `email`, optional `employeeCode`, `departmentId`, `locationId`, `isActive`).
- `assetService.ts`:
  - CRUD for `AssetProfile` (unique `assetTag`, optional 1-1 link to Digital Twin `deviceInstanceId`, `ownerId`, `orgUnitId`, `locationId`, `purchaseDate`, `warrantyExpiry`, `purchaseCostVnd`, `status`).
  - `listAssets(filters)` supporting `search`, `status`, `category`, `orgUnitId`, `locationId`, `externalSource`, `unassignedOnly`, pagination.
  - `exportAssetsCsv(filters)` using `sanitizeCsvCell()` from `@/lib/security`.
  - Summary KPIs (`total`, `inUse`, `inStock`, `maintenance`, `retired`, `unassigned`, `warrantyExpiringSoon` within 60 days, `linkedToDigitalTwin`, `linkedToWazuh`).
- `contractService.ts`:
  - CRUD for `Contract` (with `expiringSoon` helper within 60 days) and `SoftwareLicense` (encrypting `licenseKey` with `encryptSecret()` before saving, NEVER returning plaintext license key on list endpoints — return `licenseKeyConfigured: boolean`!).
- `ticketService.ts`:
  - CRUD for `ItTicket` (`OPEN`, `IN_PROGRESS`, `WAITING`, `RESOLVED`, `CLOSED`, priority `LOW|MEDIUM|HIGH|CRITICAL`, source `MANUAL|SOC_AI|GLPI|JIRA`).
  - Supports linking `socCaseId`, `deviceInstanceId`, `assetProfileId`, `assigneeId`.
  - Tracks `resolvedAt` / `closedAt` timestamps automatically on status transitions.
- `index.ts`: clean barrel export.

### 2. REST API Route Handlers
Apply `requireAuth()` / `requireRole(...)` (`ADMIN` or `IT_ENGINEER` for asset/org/people/contract mutations; `ADMIN`, `IT_ENGINEER`, or `SOC_ANALYST` for ticket create/update; `VIEWER` read-only) and record every mutation in `AuditLog`:
- `src/app/api/organization/route.ts` (`GET`, `POST`) & `src/app/api/organization/[id]/route.ts` (`GET`, `PATCH`, `DELETE`)
- `src/app/api/people/route.ts` (`GET`, `POST`) & `src/app/api/people/[id]/route.ts` (`GET`, `PATCH`, `DELETE`)
- `src/app/api/assets/route.ts` (`GET` list + `?format=csv`, `POST`) & `src/app/api/assets/[id]/route.ts` (`GET`, `PATCH`, `DELETE`)
- `src/app/api/contracts/route.ts` (`GET` contracts + licenses, `POST`) & `src/app/api/contracts/[id]/route.ts` (`PATCH`, `DELETE`)
- `src/app/api/tickets/route.ts` (`GET`, `POST`) & `src/app/api/tickets/[id]/route.ts` (`GET`, `PATCH`, `DELETE`)

### 3. Unit Tests (`tests/unit/itam/core/`)
- `itamServices.test.ts`: test organization cycle prevention, asset CSV formula-injection neutralization (`sanitizeCsvCell`), license key encryption/redaction, and ticket status timestamp transitions (mocking Prisma client cleanly).

## Verification Before Finishing
- `npm run typecheck`
- `npm run lint`
- `npm test`
Commit cleanly on your worker branch.
