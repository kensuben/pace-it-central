# PACE IT Central — Đặc tả Kiến trúc, Logic Nghiệp vụ & Vận hành Hệ thống SOC

> **Mã tài liệu:** `SOC-ARCH-001`  
> **Cập nhật:** `2026-12-30`  
> **Nền tảng:** Next.js `16.3.0` · React `19.2.8` · PostgreSQL 17 · Prisma `7.9.1` · Wazuh `5.0.0` (OpenSearch 3)  
> **URL Production:** `https://itcentral.pace.edu.vn/soc`  
> **Phạm vi:** Mô tả đầy đủ kiến trúc, thuật toán, máy trạng thái, API, cơ sở dữ liệu, bảo mật và quy trình vận hành của toàn bộ phân hệ **SOC Monitor** trong PACE IT Central.

---

## Mục lục

1. [Tổng quan Kiến trúc & 4 Tầng Dữ liệu](#1-tổng-quan-kiến-trúc--4-tầng-dữ-liệu)
2. [Luồng Thu thập & Chuẩn hóa Cảnh báo](#2-luồng-thu-thập--chuẩn-hóa-cảnh-báo)
3. [Thuật toán 4 Lớp Chống Trùng Lặp & Gom Bão Lỗ hổng](#3-thuật-toán-4-lớp-chống-trùng-lặp--gom-bão-lỗ-hổng)
4. [Vigil AI Triage Engine & Máy Trạng Thái Tương Quan](#4-vigil-ai-triage-engine--máy-trạng-thái-tương-quan)
5. [Risk Policy Engine V2.0 & CTI Enrichment](#5-risk-policy-engine-v20--cti-enrichment)
6. [Quản trị Vụ việc, Phê duyệt Human-in-the-Loop & Active Response](#6-quản-trị-vụ-việc-phê-duyệt-human-in-the-loop--active-response)
7. [Giám sát Hiệu năng Host & Cảnh báo Sức khỏe Hạ tầng](#7-giám-sát-hiệu-năng-host--cảnh-báo-sức-khỏe-hạ-tầng)
8. [Quản lý Wazuh 5.0 Agents, Groups & Enrollment Tokens](#8-quản-lý-wazuh-50-agents-groups--enrollment-tokens)
9. [Liên kết Chéo SOC ↔ Digital Twin ↔ ITAM](#9-liên-kết-chéo-soc--digital-twin--itam)
10. [Hệ thống Thông báo & Chống Bão Cảnh báo](#10-hệ-thống-thông-báo--chống-bão-cảnh-báo)
11. [Threat Hunting, MITRE ATT&CK, GeoIP, Báo cáo & KPI Vận hành](#11-threat-hunting-mitre-attck-geoip-báo-cáo--kpi-vận-hành)
12. [Mô hình Dữ liệu PostgreSQL & Chỉ mục OpenSearch](#12-mô-hình-dữ-liệu-postgresql--chỉ-mục-opensearch)
13. [Phân quyền RBAC & Kiến trúc Bảo mật](#13-phân-quyền-rbac--kiến-trúc-bảo-mật)
14. [Bảng Tổng hợp API, Biến Môi trường & Runbook Xử lý Sự cố](#14-bảng-tổng-hợp-api-biến-môi-trường--runbook-xử-lý-sự-cố)

---

## 1. Tổng quan Kiến trúc & 4 Tầng Dữ liệu

Hệ thống **PACE SOC Monitor** kết hợp **Wazuh 5.0.0** (thu thập log, phát hiện xâm nhập, kiểm kê gói, dò CVE) với **Vigil AI Triage Engine** (xử lý tự động trên PostgreSQL), tích hợp trực tiếp với **Digital Twin** (sơ đồ mạng, tủ Rack B2, 2D/3D) và **Native ITAM/ITSM** (tài sản, hợp đồng, ticket nội bộ).

```mermaid
flowchart LR
    subgraph Hosts["Tầng 1: Endpoints / Servers"]
        A1["Wazuh Agent 5.x<br/>(TCP 1517 HTTPS)"]
        A2["PACE Metrics Collector<br/>(User=wazuh, systemd 60s)"]
    end

    subgraph Wazuh["Tầng 2: Wazuh 5.0.0 Stack"]
        WM["wazuh.manager:5.0.0<br/>API 127.0.0.1:55000"]
        WI["wazuh.indexer:5.0.0<br/>OpenSearch 3 · 127.0.0.1:9200<br/>Heap -Xms3g -Xmx3g"]
        A1 -->|"Events / Syscollector / FIM / SCA"| WM
        WM -->|"Normalized WCS docs"| WI
    end

    subgraph App["Tầng 3: PACE IT Central (Next.js 16 + Worker)"]
        TW["socTriageWorker<br/>(mỗi 15s)"]
        VE["Vigil Engine +<br/>4-Layer Vuln Dedup"]
        RP["Risk Policy V2.0 +<br/>KEV / EPSS CTI"]
        AR["Active Response Executor<br/>(dry_run / live)"]
        API["REST API (/api/soc/*)<br/>+ RBAC + Proxy"]
        PG[("PostgreSQL 17<br/>(Cases, Alerts, Metrics,<br/>Links, Tickets, Config)")]

        A2 -->|"POST /api/soc/metrics/ingest<br/>Bearer token"| API
        API --> PG
        WI -->|"search_after poll"| TW
        TW --> VE --> RP --> PG
        VE -->|"Escalation-only"| NOTIF["Email SMTP / Slack Webhook"]
        API -->|"PUT /agents/:id/restart<br/>PUT /active-response"| AR --> WM
    end

    subgraph UI["Tầng 4: Giao diện Điều hành"]
        DASH["Vigil Command Center (/soc)<br/>Sankey · Health Bar · MTTA/MTTR"]
        CASES["Cases & Approvals (/soc/cases)<br/>Bulk Triage · SLA · Handover"]
        VULNS["Vulnerabilities (/soc/vulnerabilities)<br/>Grouped by Package · Kernel Status"]
        LOGS["Event Explorer (/soc/logs)<br/>Hunting Presets · IOC Pivot"]
        AGENTS["Wazuh Agents (/soc/agents)<br/>Groups · Deploy · Tokens"]
    end

    PG --> UI
    WI --> UI
    WM --> UI
```

**Nguyên tắc tách biệt dữ liệu (Separation of Concerns):**
- **Wazuh Indexer (OpenSearch 3):** Chỉ lưu dữ liệu log thô, sự kiện bảo mật (`wazuh-events-v5-*`), phát hiện (`wazuh-findings-v5-*`), trạng thái lỗ hổng (`wazuh-states-vulnerabilities*`) và kiểm kê hệ thống (`wazuh-states-inventory-*`).
- **PostgreSQL 17 (Prisma 7):** Lưu trạng thái nghiệp vụ có cấu trúc — `SocAlertEvent`, `SocCase`, `SocCaseRun`, `SocApprovalAction`, `SocRule`, `SocAgentMetric`, `DeviceSocLink`, `ItTicket`, `IntegrationConfig` (secret mã hóa AES-256-GCM).
- **Wazuh Manager API:** Dùng để quản lý vòng đời Agent, Group `agent.conf`, Enrollment Token và điều phối Active Response đã phê duyệt.

---

## 2. Luồng Thu thập & Chuẩn hóa Cảnh báo

Nguồn mã chính:
- [src/workers/socTriageWorker.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/workers/socTriageWorker.ts)
- [src/server/soc/alertSources/wazuhAdapter.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/alertSources/wazuhAdapter.ts)
- [src/server/soc/alertSources/types.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/alertSources/types.ts)
- [src/server/soc/alertStreamService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/alertStreamService.ts)

### 2.1 Chu kỳ Polling (`socTriageWorker.ts`)
- **Tần suất:** `SOC_TRIAGE_INTERVAL_MS` (mặc định `15_000 ms` = 15 giây).
- **Lookback ban đầu:** 60 phút nếu `AlertSource.lastPolledAt` là `null`.
- **Chống mất dữ liệu do trễ index (`INDEX_LAG_MS`):** Luôn lùi con trỏ thời gian **2 phút** (`Math.max(since, startedAt - 2m)`). Dữ liệu đọc lặp sẽ được chống trùng hoàn toàn ở bước ingest.
- **Phân trang OpenSearch:** Dùng `search_after` theo `[@timestamp asc, id asc]`, mỗi trang `500` bản ghi, tối đa `10` trang/tick (`5,000` alerts).
- **Lọc nhiễu ngay tại truy vấn OpenSearch:**
  - `SOC_INGEST_MIN_LEVEL` (mặc định `5`): chỉ nạp từ mức `low` / level `5` trở lên.
  - `SOC_INGEST_EXCLUDE_RULE_IDS` (mặc định `["100010"]`): loại trừ các rule nhiễu đã biết.
- **Tác vụ nền định kỳ khác trong cùng worker:**
  - `releaseStaleClaims()`: mỗi tick trả lại hàng đợi các alert bị kẹt `STILL_WORKING` quá `10 phút`.
  - `pruneOldNoiseAlerts()`: mỗi **6 giờ** xóa các alert `DISMISSED_NOISE` / `EXCLUDED` không gắn case cũ hơn `SOC_ALERT_RETENTION_DAYS` (mặc định `30 ngày`).
  - `checkStaleHostMetrics()`: mỗi **60 giây** kiểm tra host ngừng gửi metrics.

### 2.2 Chuẩn hóa song song Wazuh 5.0 WCS & Wazuh 4.x (`normalizeWazuhHit`)

| Trường chuẩn hóa | Ưu tiên Wazuh 5.0 (WCS) | Fallback Wazuh 4.x |
|---|---|---|
| `externalId` | `_id` | `source.id` |
| `occurredAt` | `@timestamp` | `source.timestamp` |
| `ruleId` | `wazuh.rule.id` | `rule.id` |
| `sourceRuleLevel` | `wazuh.rule.level` (`informational/low/medium/high/critical`) | `null` |
| `ruleLevel` | `wcsLevelToNumeric(wazuh.rule.level)` | `Number(rule.level)` |
| `agentId` / `agentName` | `wazuh.agent.id` / `name` | `agent.id` / `name` / `host.name` |
| `srcIp` / `dstIp` | `source.ip` / `destination.ip` | `data.srcip` / `data.dstip` / `win.eventdata.ipAddress` |
| `mitreIds` | `threat.technique.id` | `rule.mitre.id` |
| `cveId` | `vulnerability.id` / `data.vulnerability.cve` | Regex `/\b(CVE-\d{4}-\d{4,})\b/i` trên mô tả |
| `packageName` / `packageVersion` | `package.name` / `package.version` | `data.vulnerability.package.*` |
| `sourceKind` | `WCS_FINDING` / `VULNERABILITY_STATE` | `LEGACY_ALERT` / `UNKNOWN` |

**Bảng ánh xạ mức độ thống nhất (`wcsLevelToNumeric` & `severityFromLevel`):**
- `informational` → `3` → `LOW`
- `low` → `5` → `LOW`
- `medium` → `8` → `MEDIUM`
- `high` → `12` → `HIGH` *(đã sửa lỗi cũ từng ánh xạ level 12 thành `CRITICAL`)*
- `critical` → `15` → `CRITICAL`

**Phân loại `eventClass`:**
1. `VULNERABILITY`: có `cveId`, `sourceKind === "VULNERABILITY_STATE"`, hoặc text chứa `vulnerability`/`cve-`.
2. `CONFIGURATION`: chứa `syscheck`, `sca`, `cis`, `policy`.
3. `HEALTH`: chứa `health`, `disk space`, `high cpu`, `high memory`.
4. `SECURITY_EVENT`: có `ruleGroups` hoặc chứa `auth`, `ssh`, `malware`.
5. `UNKNOWN`: trường hợp còn lại.

---

## 3. Thuật toán 4 Lớp Chống Trùng Lặp & Gom Bão Lỗ hổng

Nguồn mã chính:
- [src/server/soc/vulnDedup.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/vulnDedup.ts)
- [src/server/soc/vigilEngine.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/vigilEngine.ts)
- [src/server/soc/vulnerabilityService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/vulnerabilityService.ts)
- Migration: [20261229030000_soc_vuln_dedup_coalescing/migration.sql](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/prisma/migrations/20261229030000_soc_vuln_dedup_coalescing/migration.sql)

Mục tiêu: Ngăn chặn hiện tượng "bão CVE" (ví dụ hàng chục nghìn dòng CVE cho cùng gói `linux-image-6.8.0-163-generic` trên `ubllmsrv-01`) làm ngập bảng Case, đốt token LLM và spam email.

### Lớp 1 — Exact Deduplication ngay lúc Ingest
- Sinh fingerprint xác định:
  ```text
  dedupKey = "cve:" + sha256(host | stripArch(packageName) | packageVersion | CVE_ID).slice(0, 32)
  ```
- **Chống trùng trong batch (`dedupeNormalizedAlertsInBatch`):** Gộp các alert cùng `dedupKey` trong 1 lần poll, giữ lại bản có `ruleLevel` cao nhất / `occurredAt` mới nhất.
- **Chống trùng với DB:** Truy vấn `SocAlertEvent` cùng `(sourceId, dedupKey)` đang gắn Case mở (`status NOT IN (RESOLVED, CLOSED)`) hoặc chưa gắn Case trong 24h gần nhất → **loại bỏ trước khi `createMany`**.

### Lớp 2 — Remediation-Unit Coalescing & Delta-Only LLM Skip
- **Chuẩn hóa họ gói (`normalizePackageFamily`):**
  - Mọi gói con kernel Ubuntu/Debian (`linux-image-*`, `linux-modules-*`, `linux-modules-extra-*`, `linux-headers-*`, `linux-cloud-tools-*`, `linux-tools-*`, `linux-buildinfo-*`) và RHEL/RPM (`kernel`, `kernel-core`, `kernel-modules*`, `kernel-devel`, `kernel-headers`) đều gom về `family = "linux-kernel"` kèm `kernelRelease` (ví dụ `6.8.0-163-generic`).
  - Các gói thường (ví dụ `openssl:amd64`) bỏ hậu tố kiến trúc → `openssl`.
- **Khóa gom Case (`remediationKey`) không phụ thuộc cửa sổ 1 giờ:**
  - Nếu có tên gói & là kernel: `vuln:<host>:linux-kernel:<kernelRelease>`
  - Nếu có tên gói thường: `vuln:<host>:<family>`
  - Nếu không có tên gói: `vuln:<host>:cve:<CVE_ID>`
- **Delta-only LLM Skip:** Trước khi gọi AI, nếu đã có Case mở mang cùng `remediationKey` và mức độ alert mới `≤` mức độ Case hiện tại → **bỏ qua gọi LLM**, ghi `model: "vuln-rollup-skip"`.
- **Cập nhật Rollup (`mergeVulnCaseRollup`):** Cộng dồn `totalCveCount`, `bySeverity`, `maxCvss`, `kevCveIds` (giới hạn 200 CVE, 50 gói con, 20 version), tự cập nhật tiêu đề `Patch linux-kernel (6.8.0-163-generic) on ubllmsrv-01 (142 CVEs)` và lệnh vá gợi ý (`sudo apt purge 'linux-*-<release>*' && sudo apt autoremove --purge` nếu kernel không còn chạy, hoặc `sudo apt update && sudo apt upgrade ...`).

### Lớp 3 — Escalation-Only Notification (24h Cooldown)
- Trong `vigilEngine.ts`: Case lỗ hổng đã tồn tại **CHỈ gửi thông báo lại** khi `severityEscalated === true` hoặc `newKevDetected === true`.
- Trong `notifierService.ts`: Cooldown **24 giờ** theo khóa `${channel}:${kevListed ? "vuln-kev" : "vuln"}:${remediationKey}` (tách slot `vuln-kev` để CVE thuộc CISA KEV có thể leo thang đúng 1 lần vượt qua thông báo thường).

### Lớp 4 — Grouped Remediation View & Phát hiện Inactive Kernel (`/soc/vulnerabilities`)
- Mặc định query `view=grouped` chạy OpenSearch `composite` aggregation (`size=500`, tối đa 10 trang) theo `(wazuh.agent.id, agent.id, package.name, package.version)` kèm `max_score`, `by_severity`, `top_hits`.
- Truy vấn đồng thời `wazuh-states-inventory-system*` lấy `os.kernel.release` (tương đương `uname -r`). Nếu bản kernel của gói **khác** kernel đang chạy → gắn nhãn **`Inactive kernel`** và xếp xuống sau kernel đang chạy.
- Biểu đồ **Top agents** dùng OpenSearch `terms` aggregation trực tiếp trên toàn bộ index (không còn bị lệch do chỉ lấy 500 bản ghi đầu).
- Người dùng có thể bấm **Inspect CVEs** để chuyển sang chế độ **Raw CVE List** lọc đúng gói + máy đó.

---

## 4. Vigil AI Triage Engine & Máy Trạng Thái Tương Quan

Nguồn mã: [src/server/soc/vigilEngine.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/vigilEngine.ts)

### 4.1 9 Kết quả Phân loại (Sankey Flow Outcomes)

```mermaid
stateDiagram-v2
    [*] --> WAITING_TRIAGE : Ingest (idempotent + exact dedup)
    WAITING_TRIAGE --> STILL_WORKING : Atomic claim (updateMany)
    STILL_WORKING --> WAITING_TRIAGE : Lỗi / kẹt > 10 phút
    STILL_WORKING --> EXCLUDED : Khớp Exclusion Rule (fail-closed)
    STILL_WORKING --> NEEDS_YOU : ruleLevel >= 10 hoặc<br/>Action nhạy cảm
    STILL_WORKING --> RESOLVED_AUTO : active_response hoặc<br/>AI verdict=auto_resolved (conf>=70)
    STILL_WORKING --> DISMISSED_NOISE : ruleLevel < 5 (không LLM) hoặc<br/>AI noise/benign (conf>=70)
    STILL_WORKING --> ON_CASE : AI suspicious/malicious hoặc<br/>khớp Case đang mở
    STILL_WORKING --> NOT_PICKED_UP : Mức trung bình không đủ tự tin
    ON_CASE --> CLOSED_HUMAN : Analyst đóng / xử lý Case
    NEEDS_YOU --> ON_CASE : Analyst duyệt/từ chối hết Approvals
    NEEDS_YOU --> CLOSED_HUMAN : Analyst đóng Case
```

### 4.2 Các cơ chế bảo vệ trọng yếu
1. **Exclusion Rule Fail-Closed (`matchesExclusion`):** Toàn bộ tiêu chí (`wazuhRuleIds`, `srcIps`, `agentIds`, `ruleIds` trong JSON `conditions`) phải khớp theo phép **AND**. JSON lỗi cú pháp hoặc rule không có tiêu chí nào sẽ **không loại trừ gì**.
2. **Chống Prompt Injection (`wrapUntrusted`):** Mọi dữ liệu log/inventory đưa vào LLM được bọc trong thẻ `<untrusted_security_data>...</untrusted_security_data>` và prompt nghiêm cấm thực thi chỉ dẫn bên trong. **Alert có `ruleLevel >= 10` không bao giờ cho phép AI tự bỏ qua (luôn `NEEDS_YOU`).**
3. **Khóa kép chống tạo Case trùng:**
   - Tầng tiến trình: in-process mutex chain `withCorrelationLock(lockKey)` trong `Map`.
   - Tầng DB: `SELECT pg_advisory_xact_lock(hashtext(${lockKey}))` bên trong `prisma.$transaction`.
4. **Thứ tự tương quan Case (`findCorrelatedCase`):**
   - Ưu tiên 1: `remediationKey` (cho lỗ hổng, **không giới hạn 1 giờ**).
   - Ưu tiên 2: Trùng `title` chính xác (không phân biệt hoa thường) của Case đang mở.
   - Ưu tiên 3: Cùng `agentId` (hoặc `srcIp` nếu không có agent) + cùng `mitreIds[0]` hoặc `ruleId` trong cửa sổ **±1 giờ** (`CORRELATION_WINDOW_MS`).

---

## 5. Risk Policy Engine V2.0 & CTI Enrichment

Nguồn mã:
- [src/server/soc/riskPolicyEngine.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/riskPolicyEngine.ts)
- [src/server/soc/ctiEnrichmentService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/ctiEnrichmentService.ts)

### 5.1 Mô hình Điểm Rủi ro theo Khoảng `[riskLow, riskHigh]`
Hệ thống tách bạch rõ **Source Severity** (mức Wazuh gốc) khỏi **Contextual Priority (`P1–P4`)**. Các chiều thông tin chưa xác minh được giữ nguyên trạng thái `UNKNOWN` dưới dạng khoảng `[low, high]`:

| Chiều | Ý nghĩa |
|---|---|
| `S` | Mức độ nghiêm trọng kỹ thuật (CVSS / Vendor priority / Wazuh rule level) |
| `X` | Khả năng bị khai thác (CISA KEV, FIRST EPSS, exploit công khai) |
| `E` | Mức độ phơi nhiễm mạng (Internet / Internal / Local / Constrained) |
| `B` | Tầm quan trọng tài sản (Tier 0 / Production / Standard / Lab) |

### 5.2 CTI Enrichment (`ctiEnrichmentService.ts`)
- Tích hợp **CISA KEV** (danh sách lỗ hổng đang bị khai thác thực tế), **FIRST EPSS** (xác suất khai thác trong 30 ngày) và trạng thái vulnerability trên **Wazuh 5.0**.
- Cache **24 giờ**; khi nguồn CTI lỗi/timeout thì giữ nguyên `UNKNOWN` (tuyệt đối không suy diễn thành an toàn).

### 5.3 AI Evidence Validator (`validateAiDecisionAgainstEvidence`)
- Mọi khẳng định (`claims`) do AI trả về nếu gán trạng thái `VERIFIED` nhưng trỏ tới `evidenceIds` không tồn tại trong tập bằng chứng thực tế sẽ **bị loại bỏ tự động**. AI không bao giờ được ghi đè mức ưu tiên chính sách (`effectivePriority`).

### 5.4 Chế độ vận hành (`investigationV2Mode`)
Cấu hình tại **Admin → Settings → Thresholds**:
- `enforce` *(mặc định)*: Áp dụng đầy đủ điểm khoảng V2, bằng chứng, ưu tiên P1–P4 và hạn SLA `reviewDueAt`.
- `shadow`: Tính toán & ghi nhận V2 nhưng không ghi đè hiển thị chính.
- `off`: Chạy logic heuristic V1 cổ điển.

---

## 6. Quản trị Vụ việc, Phê duyệt Human-in-the-Loop & Active Response

Nguồn mã:
- [src/server/soc/caseService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/caseService.ts)
- [src/server/soc/activeResponseService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/activeResponseService.ts)
- [src/app/soc/cases/cases-view.tsx](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/app/soc/cases/cases-view.tsx)
- [src/app/soc/cases/[caseId]/case-detail.tsx](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/app/soc/cases/%5BcaseId%5D/case-detail.tsx)

### 6.1 Vòng đời Case & Chống Race Condition
- Trạng thái: `OPEN` (rank 0) → `INVESTIGATING` / `NEEDS_APPROVAL` (1) → `CONTAINED` (2) → `RESOLVED` (3) → `CLOSED` (4).
- Khi chuyển sang `RESOLVED`/`CLOSED`: mọi alert gắn với Case (trừ `EXCLUDED`, `DISMISSED_NOISE`, `RESOLVED_AUTO`) chuyển thành `CLOSED_HUMAN`; mọi approval `PENDING` chuyển thành `EXPIRED`.
- Khi mở lại (`reopening`): chỉ cho phép quay về `OPEN` hoặc `INVESTIGATING`.
- **Approval Conditional Claim:** `updateMany({ where: { id, status: "PENDING" } })` đảm bảo 2 analyst bấm đồng thời không bao giờ thực thi 2 lần.

### 6.2 Auto-Ticket, Bulk Triage & Approval Quick-Queue
- **Auto-Ticket:** Dựa trên `thresholds.autoTicketSeverity` (`CRITICAL`, `HIGH` mặc định, hoặc `NONE`), tự động tạo `ItTicket` với `source: "SOC_AI"` liên kết 1-1 với Case (idempotent).
- **Bulk Triage (`/api/soc/cases/bulk`):** Cho phép chọn tối đa 50 Case cùng lúc để gán người xử lý (`Assign to me`) hoặc đổi trạng thái (`INVESTIGATING`, `RESOLVED`, `CLOSED`), ghi audit `SOC_CASES_BULK_UPDATED`.
- **Approval Quick-Queue (`/api/soc/approvals`):** Ngăn kéo trượt xử lý toàn bộ lệnh `PENDING` tại một nơi.

### 6.3 Thực thi Wazuh Active Response (`activeResponseService.ts`)
Cấu hình tại **Admin → Settings → Thresholds**:
- **`activeResponseMode`**:
  - `dry_run` *(mặc định an toàn)*: Ghi nhận phê duyệt (`QUEUED_MANUAL`), không gửi lệnh sang Wazuh.
  - `live`: Gửi trực tiếp lệnh sang Wazuh Manager API sau khi có phê duyệt của con người:
    - `RESTART_AGENT` → `PUT /agents/{agentId}/restart`
    - `BLOCK_IP` → `PUT /active-response?agents_list={agentId}` với command `firewall-drop` và `[targetIp]`
- **Protected Allowlist (`isProtectedTarget`):** Chặn cứng mọi thao tác block đối với:
  - Loopback (`127.*`, `::1`, `localhost`)
  - Máy chủ quản trị SOC (`192.168.250.20`)
  - Gateway `.1` phổ biến (`192.168.1.1`, `192.168.250.1`, `10.*.*.1`, `172.16-31.*.*.1`)
  - Mọi IP cấu hình trong `activeResponseAllowlist`

---

## 7. Giám sát Hiệu năng Host & Cảnh báo Sức khỏe Hạ tầng

Nguồn mã:
- [src/server/soc/metricsIngestService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/metricsIngestService.ts)
- [src/server/soc/hostHealthAlertService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/hostHealthAlertService.ts)
- [src/server/soc/syscollectorService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/syscollectorService.ts)
- [infra/wazuh/metrics-collector.sh](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/infra/wazuh/metrics-collector.sh)

### 7.1 Kiến trúc Thu thập Trực tiếp (Bypasses Wazuh 5.0 Custom Decoders)
- Endpoint: `POST /api/soc/metrics/ingest` (xác thực Bearer: `SOC_METRICS_INGEST_TOKEN` riêng, hoặc HMAC dẫn xuất từ `JWT_SECRET`/`ENCRYPTION_KEY`, bị khóa chỉ cho phép gọi đúng route này trong `src/proxy.ts`).
- Lưu vào bảng PostgreSQL `SocAgentMetric` (tự động xóa dữ liệu cũ > 48h).
- **Bảo mật script Linux (`metrics-collector.sh`):**
  - Nhúng inline trong UI triển khai (không tải trực tiếp từ nhánh `main` GitHub).
  - Chạy định kỳ mỗi **60s** qua `pace-metrics.timer` dưới user ít quyền **`User=wazuh` / `Group=wazuh`** kèm systemd sandboxing (`NoNewPrivileges=yes`, `ProtectSystem=strict`, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`).
  - Bắt buộc xác minh TLS (`--proto '=https' --proto-redir '=https' --tlsv1.2`).
  - Đo `max(%)` dung lượng trên cả `/` và `/var/lib/docker` (hỗ trợ tùy biến qua `PACE_METRICS_DISK_PATHS`).
  - Token nhập ẩn qua `/dev/tty` hoặc đọc từ `PACE_METRICS_TOKEN_FILE` (`600 root:root`).
- **Hỗ trợ đa OS:** Linux (`systemd`), Windows (Scheduled Task khóa `icacls`), macOS (`launchd`).
- **Fallback:** Khi host chưa cài collector, `/soc/tools` fallback đọc RAM theo giờ từ Wazuh Syscollector.

### 7.2 Bảng Rule Cảnh báo Sức khỏe Host (`hostHealthAlertService.ts`)
Ngưỡng đọc động từ `/admin/settings` (`thresholds`, cache 60s) kèm fallback biến môi trường:

| Chỉ số | Rule ID (Warn, Level 10) | Rule ID (Crit, Level 14) | Mặc định |
|---|---|---|---|
| CPU | `100011` | `100012` | `85%` / `95%` |
| Memory | `100013` | `100014` | `85%` / `95%` |
| Disk (`max / & /var/lib/docker`) | `100015` | `100016` | `85%` / `95%` |
| Host Silent / Offline | `100017` (Level 10) | — | `SOC_HOST_OFFLINE_MIN` (mỗi 60s trong worker) |

---

## 8. Quản lý Wazuh 5.0 Agents, Groups & Enrollment Tokens

Nguồn mã:
- [src/app/api/soc/agents/route.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/app/api/soc/agents/route.ts)
- [src/app/api/soc/agents/groups/route.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/app/api/soc/agents/groups/route.ts)
- [src/app/api/soc/agents/tokens/route.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/app/api/soc/agents/tokens/route.ts)
- [src/server/soc/enrollmentTokenUtils.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/enrollmentTokenUtils.ts)
- [src/app/soc/devices/enrollCommands.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/app/soc/devices/enrollCommands.ts)

- **Wazuh 5.0 Enrollment (cổng TCP `1517` HTTPS):** Thay thế `authd.pass` 4.x. Chứng chỉ `wazuh.manager-remoted.pem` bắt buộc có SAN khớp địa chỉ `WAZUH_MANAGER_HOST` / `WAZUH_MANAGER_EXTRA_SANS`.
- **Vòng đời Enrollment Token (`enrollmentTokenUtils.ts`):**
  - Nhúng tên agent vào `description` theo định dạng `agent:<agentName> | <note>`.
  - Sắp xếp token **mới nhất lên đầu**.
  - Tự động ẩn & dọn token đã hết hạn quá **3 ngày làm việc** (Thứ 2 – Thứ 6, loại trừ Thứ 7 & Chủ nhật).
- **Script triển khai đa hệ điều hành:** Hardened scripts (`umask 077`, kiểm tra GPG fingerprint 40 ký tự hex, kiểm tra TCP `1517`, đợi `status='connected'`) cho Ubuntu/Debian, RHEL/Rocky/Alma, Windows PowerShell và macOS.
- **Tối ưu Docker FIM:** Các mẫu cấu hình Group (`agent.conf`) tích hợp sẵn thẻ `<ignore>` loại trừ `/var/lib/docker/**` để tránh tăng CPU/I/O.
- **Lưu ý Wazuh 5.0:** Không còn `agent 000` mặc định cho Manager → cần cài `wazuh-agent` riêng trên chính máy chủ SOC `192.168.250.20` nếu muốn giám sát host đó.

---

## 9. Liên kết Chéo SOC ↔ Digital Twin ↔ ITAM

Nguồn mã: [src/server/soc/deviceReconciliationService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/deviceReconciliationService.ts)

- **Thuật toán Tự động Ghép nối 1-1 (`computeSuggestedMatches`):**
  - Thứ tự ưu tiên: **`MAC` → `IP` → `HOSTNAME`**.
  - Chuẩn hóa loại bỏ IP vô nghĩa (`any`, `0.0.0.0`, `127.*`, `::1`) và MAC rỗng (`00:00:...`, `ff:ff:...`).
  - **Không đoán mò:** Nếu 1 giá trị khớp với nhiều thiết bị hoặc nhiều agent → bỏ qua (`AMBIGUOUS`) để con người tự chọn trên `/soc/devices`.
- **Phát hiện Shadow IT:** Wazuh agent đang hoạt động nhưng chưa có `DeviceSocLink` trong Digital Twin.
- **Phân tích Phạm vi Ảnh hưởng (Blast Radius) trên `CaseDetail`:**
  - Khi Case gắn `deviceInstanceId`, tự động truy vấn:
    - **Directly Linked Neighbors:** Mọi thiết bị kết nối vật lý qua bảng `PhysicalLink`.
    - **Same Rack Devices:** Mọi thiết bị cùng tủ Rack B2 (`rackId`).
- **Tích hợp Ngược vào Digital Twin:** Trang chi tiết thiết bị `/inventory/[deviceId]` hiển thị panel bảo mật trực tiếp.

---

## 10. Hệ thống Thông báo & Chống Bão Cảnh báo

Nguồn mã:
- [src/server/soc/notifierService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/notifierService.ts)
- [src/server/soc/emailService.ts](file:///c:/Users/nt.nhan/Documents/GitHub/pace-it-central/src/server/soc/emailService.ts)

- **Kênh hỗ trợ:** SMTP Email (HTML escaped đầy đủ chống XSS) và Slack/Generic Webhook (escape `<>&` chống chèn mention/link Slack).
- **IP Whitelist:** Bỏ qua thông báo nếu `srcIp` hoặc `agentIp` nằm trong `notifications.ipWhitelist`.
- **Cơ chế Cooldown 2 tầng:**
  - **Security Alert:** `5 phút` theo khóa `${channel}:${ruleId}:${target}`.
  - **Vulnerability Alert:** **`24 giờ`** theo khóa `${channel}:${kevListed ? "vuln-kev" : "vuln"}:${remediationKey ?? target}` (tách riêng slot `vuln-kev` để KEV leo thang đúng 1 lần).
  - Tự động giải phóng cooldown nếu gửi lỗi (`failed`) để lần sau có thể thử lại.
- **Chống SSRF:** Kiểm tra `isSafePublicUrl(url)` và `redirect: "manual"`, chặn tuyệt đối `127.0.0.1`, `169.254.169.254`, `10.*`, `192.168.*`, `::1`.

---

## 11. Threat Hunting, MITRE ATT&CK, GeoIP, Báo cáo & KPI Vận hành

- **Threat Hunting (`/soc/logs`, `logs-view.tsx`):**
  - 6 Preset dựng sẵn: `SSH Brute Force`, `Sudo / PrivEsc`, `Docker / Container`, `FIM Critical`, `Web Attacks`, `High / Error`.
  - Lưu truy vấn săn mối đe dọa tùy chỉnh trên `localStorage` (`pace-soc-hunting-queries`, tối đa 8 mục).
  - **IOC Quick-Pivot:** Click trực tiếp Agent / Source IP / Rule ID để lọc nhanh; trong `AlertDetailModal` (Slide-Over Drawer) có link pivot thẳng sang Logs, Vulns và nút copy IOC.
  - **AI Log Batch Analysis:** Gửi tối đa 50 dòng log đã lọc cho Multi-LLM phân tích nhanh.
- **MITRE ATT&CK (`/soc/mitre`):** Heatmap phân bố tactic/technique từ cả Wazuh 5.0 `threat.*` và 4.x `rule.mitre.*`.
- **GeoIP Attack Map (`/soc`):** Bản đồ nguồn tấn công thời gian thực trên Command Center.
- **Shift Handover Brief (`/api/soc/handover?hours=24`):** Sinh báo cáo Markdown sẵn sàng copy 1 click gồm số alert, case đã đóng, case P1/P2 đang mở, approval chờ duyệt và số case vi phạm SLA.
- **Executive Reports (`/soc/reports`):** Báo cáo hợp nhất SOC + ITAM (`7d`/`30d`/`90d`), xuất PDF (`@media print` chuẩn PACE) và CSV an toàn (chống formula injection `=+-@`).
- **KPI Vận hành 30 ngày (`/api/soc/health`):**
  - `MTTA` (phút): trung bình `triagedAt - createdAt` (200 mẫu gần nhất).
  - `MTTR` (phút): trung bình `resolvedAt - createdAt` (200 case gần nhất).
  - `SLA Breached` / `Due within 2h`: đối chiếu `reviewDueAt` của case mở.
  - `Auto-Triage Rate %` & `Noise Reduction %`: tỷ lệ alert xử lý tự động và lọc nhiễu/tự giải quyết.

---

## 12. Mô hình Dữ liệu PostgreSQL & Chỉ mục OpenSearch

### 12.1 Bảng PostgreSQL chính (SOC)
| Bảng | Vai trò | Khóa / Index quan trọng |
|---|---|---|
| `AlertSource` | Nguồn cảnh báo (`WAZUH`, `FIREWALL`, ...) & con trỏ `lastPolledAt` | `key` (unique) |
| `SocAlertEvent` | Sự kiện đã nạp & trạng thái triage | `@@unique([sourceId, externalId])`, `@@index([sourceId, dedupKey])`, `@@index([outcome, occurredAt])` |
| `SocCase` | Vụ việc điều tra, V2 risk/evidence & gói vá gom nhóm | `caseNumber` (auto), `@@index([remediationKey, status])`, `@@index([status, createdAt])` |
| `SocCaseRun` | Lịch sử từng bước chạy Rules / LLM cho mỗi Case | `@@index([caseId, startedAt])` |
| `SocApprovalAction` | Hàng đợi phê duyệt hành động nhạy cảm | `@@index([status, createdAt])` |
| `SocRule` | Quy tắc phát hiện & loại trừ (pre-triage) | `code` (unique) |
| `DeviceSocLink` | Liên kết 1-1 `DeviceInstance` ↔ `Wazuh Agent` | `deviceInstanceId`, `wazuhAgentId` (unique) |
| `SocAgentMetric` | Metrics CPU/RAM/Disk 1 phút (retention 48h) | `agentId`, `sampledAt` |
| `IntegrationConfig` | Cấu hình & secret mã hóa AES-256-GCM (`wazuh`, `llm`, `smtp`, `notifications`, `thresholds`, `sso`) | `key` (unique) |

### 12.2 Chỉ mục OpenSearch (Wazuh 5.0)
- `wazuh-findings-v5-*`, `wazuh-alerts-*`: Cảnh báo bảo mật (`FINDINGS_INDEX`).
- `wazuh-events-v5-*`: Toàn bộ log sự kiện (`EVENTS_INDEX`).
- `wazuh-states-vulnerabilities*`: Trạng thái CVE hiện hành trên các host.
- `wazuh-states-inventory-system*`: Phiên bản OS & **kernel đang chạy** (`os.kernel.release`).
- `wazuh-states-inventory-interfaces*`: Danh sách MAC address phục vụ ghép nối 1-1.
- `wazuh-states-inventory-{hardware,ports,packages}*`: Kiểm kê phần cứng, port mở, gói cài đặt.

---

## 13. Phân quyền RBAC & Kiến trúc Bảo mật

| Vai trò | Quyền hạn SOC chính |
|---|---|
| `ADMIN` | Toàn quyền: cấu hình `/admin/settings` (Wazuh, LLM, SMTP, Thresholds, Active Response, SSO), quản lý Rules/Exclusion, Agents/Groups/Tokens, Cases, Approvals, Tools. |
| `SOC_ANALYST` | Xem toàn bộ SOC; tạo/cập nhật/bulk Case, Promote Alert → Case, Approve/Reject hành động, liên kết thiết bị `/soc/devices`. |
| `IT_ENGINEER` | Xem SOC ở chế độ đọc, quản trị Digital Twin & IT Assets/Tickets. |
| `VIEWER` | Chỉ đọc dashboard, báo cáo và danh sách cảnh báo/vụ việc. |

**Các lớp phòng vệ bắt buộc:**
- **Mật khẩu & Phiên:** `scrypt` + `timingSafeEqual`, session token băm trong `UserSession`.
- **2FA & SSO:** Optional RFC 6238 TOTP (QR SVG offline) và Enterprise OIDC PKCE `S256` (Google Workspace / Microsoft Entra ID, kiểm tra JWT JWKS RS256/384/512, từ chối `alg: "none"`).
- **Mã hóa Bí mật:** Toàn bộ API password, SMTP password, webhook URL, LLM key, SSO secret và TOTP secret được mã hóa **AES-256-GCM** trong `IntegrationConfig.secretsEnc`.
- **Phòng vệ Web/API:** Chống SSRF (`isSafeAdminServiceUrl`, `isSafePublicUrl`), chống CSV formula injection, chống XSS HTML email, `wrapUntrusted` chống LLM prompt injection, xác thực Zod strict mọi đầu vào.

---

## 14. Bảng Tổng hợp API, Biến Môi trường & Runbook Xử lý Sự cố

### 14.1 Danh sách Endpoint `/api/soc/*` chính
| Endpoint | Method | Quyền | Chức năng |
|---|---|---|---|
| `/api/soc/health` | GET | Auth | Health bar (Manager, Indexer, Triage, Metrics, LLM) & KPI 30 ngày |
| `/api/soc/flow` | GET | Auth | Số liệu biểu đồ Sankey 9 outcomes |
| `/api/soc/system/diagnostics` | GET/POST | Auth / Admin | Chẩn đoán chi tiết Manager, Indexer, Node Exporter (POST reset cache) |
| `/api/soc/alerts` · `/stream` · `/trends` | GET | Auth | Hàng đợi cảnh báo, SSE live feed, biểu đồ xu hướng |
| `/api/soc/logs` | GET | Auth | Threat Hunting Event Explorer |
| `/api/soc/vulnerabilities` | GET | Auth | Hỗ trợ `view=grouped` (mặc định) & `view=raw`, kèm `topAgents` |
| `/api/soc/cases` · `/[caseId]` | GET/POST/PATCH | Auth / Analyst+ | Quản lý vụ việc, Blast Radius, ghi chú, đóng/mở lại |
| `/api/soc/cases/bulk` | POST | Analyst+ | Bulk Assign / đổi trạng thái tối đa 50 Case |
| `/api/soc/approvals` · `/[approvalId]` | GET/POST | Auth / Analyst+ | Danh sách hàng đợi & Phê duyệt / Từ chối (gọi Active Response) |
| `/api/soc/handover` | GET | Auth | Sinh báo cáo bàn giao ca trực dạng Markdown |
| `/api/soc/rules` | GET/POST/PUT/DELETE | Auth / Admin | Quản lý Detection & Exclusion Rules |
| `/api/soc/agents` · `/groups` · `/tokens` | GET/POST/DELETE | Auth / Admin | Quản lý Wazuh Agents, `agent.conf`, Enrollment Tokens |
| `/api/soc/devices` / `/api/soc/device-links` | GET/POST/DELETE | Auth / Analyst+ | Ghép nối 1-1 `DeviceInstance` ↔ Wazuh Agent |
| `/api/soc/metrics` · `/ingest` | GET / POST | Auth / Bearer | Biểu đồ metrics 1m & tiếp nhận mẫu từ Collector |
| `/api/soc/mitre/{data,stats}` | GET | Auth | Heatmap & thống kê MITRE ATT&CK |
| `/api/soc/tools/{inspector,portscan,web-analyze}` | POST | Admin/Analyst | Công cụ điều tra hạ tầng |

### 14.2 Biến Môi trường SOC Quan trọng
| Biến | Mặc định | Mô tả |
|---|---|---|
| `WAZUH_API_URL` / `WAZUH_API_USER` / `WAZUH_API_PASSWORD` | *(trống)* | Kết nối Wazuh Manager API (`55000`); Wazuh 5.0 dùng user `wazuh` |
| `WAZUH_INDEXER_URL` / `WAZUH_INDEXER_USER` / `WAZUH_INDEXER_PASSWORD` | *(trống)* | Kết nối Wazuh Indexer OpenSearch (`9200`) |
| `WAZUH_TLS_VERIFY` | `true` | Đặt `false` chỉ cho chứng chỉ tự ký nội bộ |
| `WAZUH_MANAGER_HOST` / `WAZUH_MANAGER_EXTRA_SANS` | *(trống)* | Hostname/SAN cho Enrollment Token cổng `1517` |
| `SOC_METRICS_INGEST_TOKEN` | *(HMAC fallback)* | Token riêng khuyến nghị rotate (`openssl rand -hex 32`) |
| `SOC_TRIAGE_INTERVAL_MS` | `15000` | Chu kỳ poll của `socTriageWorker` |
| `SOC_INGEST_MIN_LEVEL` | `5` | Mức cảnh báo tối thiểu nạp vào PostgreSQL |
| `SOC_INGEST_EXCLUDE_RULE_IDS` | `100010` | Rule ID bị loại ngay từ OpenSearch query |
| `SOC_ALERT_RETENTION_DAYS` | `30` | Số ngày lưu alert nhiễu không gắn Case |
| `SOC_CPU_WARN_PCT` / `CRIT_PCT` | `85` / `95` | Fallback ngưỡng cảnh báo CPU |
| `SOC_MEM_WARN_PCT` / `CRIT_PCT` | `85` / `95` | Fallback ngưỡng cảnh báo Memory |
| `SOC_DISK_WARN_PCT` / `CRIT_PCT` | `85` / `95` | Fallback ngưỡng cảnh báo Disk |
| `SOC_HOST_OFFLINE_MIN` | *(theo service)* | Số phút mất tín hiệu để bắn rule `100017` |

### 14.3 Runbook Xử lý Sự cố Thường gặp

#### A. Thanh Health Bar hiển thị `Manager Down` (trong khi `Indexer green`)
**Nguyên nhân phổ biến nhất trên Wazuh 5.0.0:**
1. **Endpoint kiểm tra cũ `/manager/info`:** Một số bản dựng Wazuh `5.0.0` đổi/gỡ endpoint `/manager/info` (trả HTTP `404`), khiến các API `/api/soc/health` và `/api/soc/system/diagnostics` cũ báo `Manager Down` giả dù Manager đang chạy bình thường.  
   → **Đã khắc phục triệt để** trong `checkManagerHealth()` (`wazuhClient.ts`): ưu tiên gọi `GET /` (tương thích cả 5.0 và 4.x), sau đó fallback `/manager/info`, cuối cùng fallback `/agents?limit=1`.
2. **Sai tài khoản / mật khẩu API Wazuh 5.0:** Trong Wazuh 5.0, superuser API là **`wazuh`** (không phải `wazuh-wui` như 4.x).
3. **Container `pace-wazuh-wazuh.manager-1` dừng hoặc chứng chỉ TLS lỗi:** Kiểm tra trực tiếp trên VPS `192.168.250.20`:
   ```bash
   # 1. Trạng thái container Wazuh Manager & Indexer
   docker ps --filter "name=pace-wazuh"

   # 2. Xem log lỗi gần nhất của Manager
   docker logs --tail 60 pace-wazuh-wazuh.manager-1

   # 3. Kiểm tra trực tiếp API 55000 từ mạng host (thay <USER>/<PASS> đúng theo .env)
   curl -sk -u "<USER>:<PASS>" -X POST "https://127.0.0.1:55000/security/user/authenticate"
   ```
4. **Hover chuột lên pill `Manager` trên `/soc` hoặc bấm `Run diagnostics` tại `/soc/tools`** để xem chính xác thông báo lỗi (`authentication failed`, `TLS certificate verification failed`, `unreachable`, hay `HTTP 404`).

#### B. OpenSearch báo `429 circuit_breaking_exception`
- Đảm bảo `WAZUH_INDEXER_JAVA_OPTS=-Xms3g -Xmx3g` trong `/opt/pace-it-central/deploy/.env` (mặc định mới của `compose.wazuh.yaml`) để đủ RAM đồng bộ 710K IOC/threat-intel.

#### C. Máy chủ Linux hiện `Inactive kernel` ở `/soc/vulnerabilities`
- Kiểm tra trên host đích: `uname -r && dpkg -l 'linux-image-*' | grep ^ii`.
- Dọn các bản kernel cũ không còn sử dụng: `sudo apt autoremove --purge`.
