# Worker 2B: 1-1 DeviceInstance ↔ Wazuh Agent Bridge & Digital Twin Security Panel

## Objective
Connect the **Digital Twin** physical inventory (`DeviceInstance`) with **SOC Monitor** (`Wazuh Agent`) via a reliable 1-1 `DeviceSocLink` reconciliation engine, a dedicated `/soc/devices` management UI (including Shadow IT detection & Enroll Device modal), and a live `<DeviceSecurityPanel />` inside Digital Twin's `/inventory/[deviceId]` page.

Use `getPrismaClient()`, `@/lib/security`, `@/lib/env`, `@/server/auth`, and `@/server/soc/wazuhClient` (already merged from Phase 1A).

## Tasks

### 1. Device Reconciliation Service (`src/server/soc/deviceReconciliationService.ts`)
- Pure matching helper `computeSuggestedMatches(devices, agents, existingLinks)` (easily unit-testable):
  - Priority order:
    1. **Exact MAC address** match (case/separator normalized) -> `matchMethod: 'MAC'`
    2. **Exact Management IP** match -> `matchMethod: 'IP'`
    3. **Exact Hostname** match (case-insensitive, stripping domain suffix if needed) -> `matchMethod: 'HOSTNAME'`
  - Never double-link the same `deviceInstanceId` or `wazuhAgentId` (1-1 invariant).
- DB operations:
  - `listDeviceLinksSnapshot()`: returns `{ linked, unmatchedDevices, shadowItAgents, stats, wazuhAvailable, wazuhError }`:
    - `linked`: `DeviceSocLink` joined with `DeviceInstance` (hostname, category, managementIp, building/floor/zone/rack) + live Wazuh agent status/OS/metrics/vulns.
    - `unmatchedDevices`: active Digital Twin `DeviceInstance` records (especially `SERVER`, `FIREWALL`, `DESKTOP_LAPTOP`, switches) with no Wazuh link yet.
    - `shadowItAgents`: live Wazuh agents reporting to Manager that are NOT matched to any `DeviceInstance` in Digital Twin!
  - `autoReconcileDevices(actorUserId)`: runs suggested matches and upserts `DeviceSocLink` rows inside a transaction, writes `AuditLog`.
  - `linkDeviceManually(deviceInstanceId, wazuhAgentId, actorUserId)`: validates `isValidAgentId`, verifies `DeviceInstance` exists, replaces any stale link cleanly, writes `AuditLog`.
  - `unlinkDevice(linkId, actorUserId)`: deletes link, writes `AuditLog`.
  - `getSecuritySummaryForDevice(deviceInstanceId)`: returns linked Wazuh agent info, latest metrics (`cpu`, `memory`, `storage`), CVE summary counts, open `SocCase[]` count, and 5 most recent `SocAlertEvent[]` rows for that device/agent (plus `locationLabel` for quick cross-navigation).

### 2. API Routes (`src/app/api/soc/device-links/`)
- `route.ts`:
  - `GET`: returns `listDeviceLinksSnapshot()` (or if `?deviceInstanceId=...` is passed, returns `getSecuritySummaryForDevice(deviceInstanceId)`). Requires auth.
  - `POST`: `{ action: 'auto-reconcile' }` or `{ action: 'link', deviceInstanceId, wazuhAgentId }` validated with `zod`. Requires `ADMIN` or `IT_ENGINEER` or `SOC_ANALYST`? Require `ADMIN` or `IT_ENGINEER` (with clear `403` message otherwise).
- `[linkId]/route.ts`:
  - `DELETE`: unlinks a `DeviceSocLink` (`ADMIN` or `IT_ENGINEER`), writes `AuditLog`.

### 3. `/soc/devices` Management Page (`src/app/soc/devices/page.tsx`)
Wrap in `<AppShell>`:
- Real KPI cards: `Linked 1-1`, `Unmatched Twin devices`, `Shadow IT agents`, `Wazuh online`.
- Tabs: **`Linked (1-1)`** | **`Shadow IT (No Twin Asset)`** | **`Unmatched Twin Devices`**.
- Working **"Auto-match now"** button calling `POST /api/soc/device-links` (`auto-reconcile`).
- Manual **Link Device Modal** (pick a Twin `DeviceInstance` ↔ Wazuh Agent).
- Working **"Enroll device"** modal generating Ubuntu/Debian & Windows PowerShell install commands using the real configured Manager host (editable input if unset; zero hardcoded `192.168.1.206`!).
- Direct deep links to Digital Twin (`/inventory/[deviceId]?scenarioId=...`, `/floors/[floorId]/map?scenarioId=...`) and SOC (`/soc/logs?agent=...`, `/soc/cases`).
- Honest banner when Wazuh Manager is not reachable (still showing DB links cleanly!).

### 4. Integrate Live Security Panel into Digital Twin (`src/components/inventory/device-security-panel.tsx` & `src/app/inventory/[deviceId]/page.tsx`)
- Create `<DeviceSecurityPanel deviceInstanceId={device.id} hostname={device.hostname} />` (client component):
  - Fetches `GET /api/soc/device-links?deviceInstanceId=...`.
  - When linked: shows Wazuh Agent status badge (`active`/`disconnected`), Agent ID/IP, match method badge, CPU/RAM/Disk bars, CVE counts, open SOC Cases count, 5 recent alerts, and quick links (`View in SOC Alerts`, `Open Cases`, `Manage Device Links`).
  - When not linked: shows clean `"Not linked to Wazuh Agent"` card with link to `/soc/devices`.
- Embed `<DeviceSecurityPanel />` cleanly inside `src/app/inventory/[deviceId]/page.tsx` without disturbing existing Digital Twin panels (Model Swap, Location, Ports/Links).

### 5. Unit Tests (`tests/unit/soc/bridge/`)
- `deviceReconciliation.test.ts`: test MAC priority over IP over Hostname, case/separator normalization (`AA:BB:CC` vs `aa-bb-cc`), strict 1-1 collision prevention, Shadow IT detection, and skipping already-linked items.

## Verification Before Finishing
- `npm run typecheck`
- `npm run lint` (zero warnings!)
- `npm test`
Commit cleanly on your worker branch.
