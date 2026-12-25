# PACE IT Central Management

One web application for PACE IT operations:

| Area | What it does |
|---|---|
| **Digital Twin** | Campus, floor, zone and rack model; device catalog and inventory; VMs; topology, LAG/VLAN/IP, drawings, costs, scenarios and LAN discovery |
| **Vigil AI SOC** | Wazuh alerts, Sankey alert flow, multi-LLM triage, cases with human approval of actions, vulnerabilities, MITRE ATT&CK, rules, reports |
| **ITAM / ITSM** | Organization, people, assets, contracts and tickets stored in PostgreSQL |
| **Connectors** | Sync with GLPI and Jira Service Management / Assets |

Every external integration is optional. When one is not configured or unreachable the UI shows an empty or setup state; no data is invented.

Stack: Next.js 16 (App Router, standalone output), React 19, PostgreSQL 17 with Prisma 7, Tailwind CSS 4, Vitest and Playwright.

## Local development

Requires Node.js 22 and PostgreSQL 17 (or Docker for the bundled one).

```bash
cp .env.example .env                 # then set JWT_SECRET (32+ characters)
npm ci
npm run db:generate
docker compose up -d --wait postgres
npm run db:deploy
INITIAL_ADMIN_PASSWORD='choose-12-or-more-characters' npm run db:seed
npm run dev                          # http://127.0.0.1:3000, sign in as "admin"
```

The seed loads catalog and demo inventory data, and creates the `admin` account only if it does not exist yet.

`npm run dev` reads `.env`. The Prisma CLI, the seed and the workers do not: without `DATABASE_URL` in the shell, Prisma falls back to the compose database above.

## Workers

| Command | Purpose | One tick |
|---|---|---|
| `npm run worker:pdf` | Renders uploaded PDF drawings | `npm run worker:pdf:once` |
| `npm run worker:soc-triage` | Ingests Wazuh alerts and runs AI triage | `npm run worker:soc-triage:once` |
| `npm run worker:itam-sync` | Runs GLPI / Jira synchronisation | `npm run worker:itam-sync:once` |

To run one with your `.env` file: `npx tsx --env-file=.env src/workers/socTriageWorker.ts`.

## Authentication and roles

Local accounts with scrypt password hashes and a signed, revocable session cookie (12 hours). Administrators manage users under **Admin > Users**. `src/proxy.ts` enforces the policy and route handlers check the session again. LAN discovery collectors use their own bearer tokens.

| Role | Read | Write |
|---|---|---|
| `ADMIN` | Everything | Everything, including users, settings, integrations, audit log, Wazuh rules and agent restart |
| `SOC_ANALYST` | Everything except Admin | SOC cases, approvals, AI analysis, investigation tools, tickets |
| `IT_ENGINEER` | Everything except Admin | Digital Twin, assets, organization, people, contracts, tickets, device-to-agent links |
| `VIEWER` | Everything except Admin | Nothing |

Integration secrets are encrypted with AES-256-GCM and are never returned by the API.

## Checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

`test:e2e` needs Playwright Chromium (`npx playwright install chromium`). Without `E2E_ADMIN_PASSWORD` only the signed-out smoke tests run; the rest are skipped. To run everything, seed a disposable database (the tests create and delete records), then export `DATABASE_URL`, `JWT_SECRET` and `E2E_ADMIN_PASSWORD`.

## Documentation

- [Production deployment](./deploy/README.md)
- [Wazuh rules and metrics collector](./infra/wazuh/README.md)
- [Developer guide](./README_DEV.md) (Digital Twin milestones)
- Specifications and roadmap in [`documents/`](./documents)
