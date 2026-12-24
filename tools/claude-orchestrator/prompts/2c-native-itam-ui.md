# Worker 2C: Native ITAM / Organization / Contracts / Tickets UI

## Objective
Build the polished, real-data **IT Assets & ITSM** UI matching `pace-digitaltwin`'s visual style (`AppShell`, `shadcn/ui` Card/Button/Table/Input/Select/Dialog patterns, dark slate theme with emerald/primary accents) on top of Worker 1C's PostgreSQL APIs.

## Tasks

### 1. Reusable ITAM UI Components (`src/components/itam/`)
- `status-badges.tsx`: clean badges for `AssetStatus`, `ExternalItamSource` (`NATIVE`, `GLPI`, `JIRA`), `TicketStatus`, `TicketPriority`, `TicketSource`, warranty expiry indicator (`Expiring soon` / `Expired` / `Active`).
- `asset-form-modal.tsx`: create/edit `AssetProfile` modal (asset tag, name, category, serial, manufacturer, model, status, optional Digital Twin `deviceInstanceId` selector, owner `Person`, department/location `OrganizationUnit`, purchase/warranty dates, cost VND, notes).
- `entity-form-modal.tsx`: create/edit `OrganizationUnit` (`ORGANIZATION`, `LOCATION`, `DEPARTMENT`, parent selector, support team, description) and `Person` modal (full name, email, employee code, title, department, location).
- `ticket-form-modal.tsx`: create/edit `ItTicket` modal (title, description, priority, status, optional linked `AssetProfile`, `DeviceInstance`, `SocCase`, assignee).

### 2. Asset Inventory Pages (`src/app/assets/`)
Wrap every page in `<AppShell>`.
- `src/app/assets/page.tsx`:
  - Real KPI cards (`Total assets`, `In use`, `Warranty expiring (60d)`, `Linked to Digital Twin / Wazuh`, `Unassigned`).
  - Search + filters (`status`, `category`, `orgUnitId`, `externalSource`, `unassignedOnly`).
  - Action bar: **`+ Add Asset`**, **`Export CSV`** (downloads from `/api/assets?format=csv` — formula-safe!), quick links to **`Contracts & Licenses`** and **`Sync GLPI / Jira`**.
  - Table showing Asset Tag, Name, Category, Owner, Org/Location, Source badge (`NATIVE`/`GLPI`/`JIRA`), Twin/Wazuh link status, Warranty status, Status badge.
- `src/app/assets/[assetId]/page.tsx`:
  - Full asset detail: ownership, lifecycle dates, warranty countdown, linked Digital Twin device button (`/inventory/[deviceId]?scenarioId=...`), linked Wazuh agent/security badge, linked tickets list, Edit & Delete actions (role-aware).
- `src/app/assets/contracts/page.tsx`:
  - Two clean tabs: **`Contracts`** (maintenance/warranty/lease, expiring-soon highlighting, CRUD) and **`Software Licenses`** (seats used/total progress bar, expiry date, masked `licenseKeyConfigured` indicator, CRUD).

### 3. Organization & People Page (`src/app/organization/page.tsx`)
- Real KPI cards (`Organizations`, `Locations`, `Departments`, `People`).
- Tabs: **`Structure`** (hierarchical cards/table showing real `assetCount`, `personCount`, `activeDeviceCount`, `offlineDeviceCount`, parent, support team + Add/Edit/Delete) and **`People`** (directory with search, department/location filter + Add/Edit/Delete).

### 4. IT & SOC Tickets Pages (`src/app/tickets/`)
- `src/app/tickets/page.tsx`:
  - KPI strip (`Open`, `In progress`, `Waiting`, `SOC AI tickets`, `Critical/High`).
  - Filters (`status`, `priority`, `source`: `MANUAL|SOC_AI|GLPI|JIRA`, search).
  - Create Ticket button, clean rows linking to detail, external GLPI/Jira badge & URL link when synced.
- `src/app/tickets/[ticketId]/page.tsx`:
  - Full ticket view: description, status/priority/assignee editor, resolution note, cross-links to **`SOC Case`** (`/soc/cases/[socCaseId]`), **`Device`** (`/inventory/[deviceId]`), **`Asset`** (`/assets/[assetId]`), and external GLPI/Jira link if synced.

### 5. UX & Empty States
- Every page handles loading skeletons, API errors, `403` read-only permissions for `VIEWER`, and honest empty states with clear CTAs (e.g., `"Create your first organization"` or `"Configure GLPI / Jira connector"`).

## Verification Before Finishing
- `npm run typecheck`
- `npm run lint` (zero warnings!)
- `npm test`
Commit cleanly on your worker branch.
