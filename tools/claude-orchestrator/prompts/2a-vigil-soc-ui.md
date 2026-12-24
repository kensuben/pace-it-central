# Worker 2A: Vigil Command Center (`/soc`) & Full SOC Operations UI

## Objective
Build the **Vigil-style Agentic AI SOC Command Center** at `/soc` (featuring the interactive Sankey Alert Flow inspired directly by the approved Vigil reference design) plus all SOC operational pages (`/soc/cases`, `/soc/alerts`, `/soc/logs`, `/soc/vulnerabilities`, `/soc/mitre`, `/soc/rules`, `/soc/reports`, `/soc/tools`), with zero legacy runtime bugs and zero fake data.

Use `AppShell`, existing `shadcn/ui` components (`src/components/ui/*`), `lucide-react`, `recharts`, `d3-geo`, `topojson-client`, and APIs built in Phase 1A & 1B.

## Tasks

### 1. Bundle Offline World Atlas (`public/data/countries-110m.json`)
- Save valid `countries-110m.json` TopoJSON (with `objects.countries`) locally so `GeoMap` works inside isolated/on-prem networks without CDN dependency. (If outbound network is blocked, verify gracefully and document clearly; never commit empty/invalid JSON.)

### 2. Shared SOC Components (`src/components/soc/`)
- `vigil-flow-sankey.tsx`:
  - **Signature Hero Visualization** inspired by Vigil's "How alerts flow through Vigil":
    - Header: title `"How alerts flow through Vigil AI"`, subtitle with time window description, timeframe toggle buttons **`Today` | `7d` | `30d` | `All`**.
    - **Left column**: Alert source nodes (icon, source name, alert count — e.g. Wazuh, plus extensible rows for any configured `AlertSource`).
    - **Center node**: Pulsing concentric radar/ring badge showing **`totalAlertsIn`** (`alerts in`) and `"Vigil AI Engine"` shield icon.
    - **Right column**: All **9 outcome nodes** with vertical colored bar, bold count, label, case count subtitle, and special `"Needs you"` highlight showing pending `openDecisionsCount`:
      1. `Resolved automatically` (emerald)
      2. `Closed by a person` (indigo/violet)
      3. `Still working` (cyan)
      4. `On a case, no run going` (amber)
      5. `Needs you` (rose/red, links to `/soc/cases?status=NEEDS_APPROVAL`)
      6. `Dismissed as noise` (slate)
      7. `Excluded` (slate-500)
      8. `Waiting for triage` (amber-400)
      9. `Not picked up` (zinc)
    - **SVG Cubic Bezier flow lines** connecting sources → center → outcomes with stroke width scaled proportionally to alert volume.
    - **Hover interactivity**: hovering any source or outcome highlights its connected flow lines and dims others; clicking an outcome navigates to `/soc/cases` or `/soc/alerts` pre-filtered.
    - **Bottom summary bar**: `Ticket created N · Paused N · Stuck N · Incidents N` (all real values from `/api/soc/flow`).
    - Clean empty state when `totalAlertsIn === 0` (shows honest "No alerts ingested yet — configure Wazuh & start socTriageWorker" banner).
- `live-attack-feed.tsx`:
  - Connects to `/api/soc/alerts/stream` via `EventSource`.
  - Closes previous `EventSource` BEFORE reconnecting, uses exponential backoff (`2s -> 30s`), clears timer on unmount (NO connection storm!), no missing icon files.
- `alert-trend-chart.tsx`:
  - Fetches `/api/soc/alerts/trends?days=7`, renders Recharts stacked bar chart (Critical / Warning / Info).
- `geo-map.tsx`:
  - Loads `/data/countries-110m.json` and `/api/soc/geoip`. Clean empty state when only private/LAN traffic exists. No dead `DotGrid` code.
- `realtime-charts.tsx`:
  - **CRITICAL FIX**: keep `prevCpu`, `prevNetwork`, `useWazuh` fallback in **`useRef`**, NOT React state inside `useEffect` deps (prevents legacy infinite polling loop!).
  - Uses `AbortController` per poll cycle, safe cleanup on unmount.
- `alert-detail-modal.tsx`:
  - Tabs: Overview, Full Log, AI Analysis.
  - Calls `POST /api/soc/ai/analyze` with `{ type: 'alert', data: ... }` and renders **structured JSON** (`summary`, `riskLevel`, `riskScore`, `threats` + MITRE links, `insights`, `recommendations`) — never `<pre>{object}</pre>`.
  - Escape key closes modal.
- `mitre-heatmap.tsx` & `web-analysis-tool.tsx` & `system-diagnostics.tsx` (uses real `POST /api/soc/system/diagnostics`, handles `403` gracefully for non-admins).

### 3. SOC Pages (`src/app/soc/`)
Wrap every page in `<AppShell>`.
- `src/app/soc/page.tsx`: **Vigil Command Center** (KPI strip + `<VigilFlowSankey />` + `<AlertTrendChart />` + `<LiveAttackFeed />` + `<GeoMap />`).
- `src/app/soc/cases/page.tsx`: Case list with tabs (`All`, `Needs you`, `Investigating`, `Open`, `Resolved`, `Closed`), severity & search filters, pending approval count badge.
- `src/app/soc/cases/[caseId]/page.tsx`: Case detail page with:
  - AI investigation run timeline (`SocCaseRun.stepsJson`, provider/model, duration).
  - Correlated alerts list + MITRE badges.
  - **Human-in-the-loop Approval Panel**: Approve / Reject buttons with optional decision note (`POST /api/soc/approvals/[approvalId]`).
  - Context cards linking to linked **Digital Twin device** (`/inventory/[deviceId]`) and **ITAM Ticket** (`/tickets/[ticketId]`) when present!
  - Status & assignment controls for `ADMIN` / `SOC_ANALYST`.
- `src/app/soc/alerts/page.tsx`: Unified alert queue reading `/api/soc/alerts` (server-side filters: severity, timeRange, agent, ruleGroup, search, pagination) + modal detail + safe CSV export (`sanitizeCsvCell`).
- `src/app/soc/logs/page.tsx`: Event explorer pushing `level`, `source`, `timeRange`, debounced `search`, and `agent` to `/api/soc/logs`, OpenSearch aggregation sources dropdown, "Analyze with AI" modal (`POST /api/soc/ai/analyze` `{ type: 'logs', logs }`), safe CSV export.
- `src/app/soc/vulnerabilities/page.tsx`: Wazuh 4.8+ CVE dashboard (`source` badge, severity pie & top agents bar chart, search/filters, pagination, safe CSV export).
- `src/app/soc/mitre/page.tsx`: MITRE ATT&CK matrix (Active Only / Full Matrix toggle, real `MITRE_TACTIC_IDS` links, correct `coveredTactics` excluding `''`, technique detail modal).
- `src/app/soc/rules/page.tsx`: Detection & Exclusion rules CRUD UI backed by `/api/soc/rules` (supports `isExclusion` toggle for Vigil `EXCLUDED` outcome; gracefully read-only for non-admins).
- `src/app/soc/reports/page.tsx`: Export Summary / Alerts / Agents / Rules / Cases with real `dateRange` passed to APIs (NO stale closure in Quick Reports!) and `sanitizeCsvCell`.
- `src/app/soc/tools/page.tsx`: Real-time metrics (`RealtimeCharts`), System Diagnostics, Agent Inspector (search/alerts + admin restart/scan), Port Scanner (private IPv4 only), Web Surface Analyzer.

## Verification Before Finishing
- `npm run typecheck`
- `npm run lint` (must pass with `--max-warnings=0`!)
- `npm test`
Commit cleanly on your worker branch.
