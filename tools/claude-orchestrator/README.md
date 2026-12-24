# PACE IT Central Management — Claude Agent SDK Orchestrator

Bộ điều phối tự động **5 Phase (10 workers trên Git worktrees độc lập)** dùng **`@anthropic-ai/claude-agent-sdk`** để xây dựng trọn bộ nền tảng **PACE IT Central Management** tại repo này (`pace-it-central`, tách độc lập từ `pace-digitaltwin`):
- **Digital Twin** (giữ nguyên toàn bộ 40+ Prisma models & UI hiện có)
- **Vigil-style Agentic AI SOC Monitor** (Sankey Alert Flow 9 outcomes + Multi-LLM Claude/Gemini/Ollama + Human-in-the-loop Approvals + Wazuh 4.8+/4.14)
- **Liên kết 1-1 `DeviceInstance` ↔ `Wazuh Agent`** (Shadow IT detection + panel Security live ngay trong Digital Twin)
- **Native ITAM/ITSM** (Organization / People / Assets / Contracts / Software Licenses / Tickets) + **GLPI & Jira Service Management/Assets Connectors**
- **Local Auth & RBAC trong PostgreSQL** (`ADMIN`, `SOC_ANALYST`, `IT_ENGINEER`, `VIEWER`) + **Admin Control Plane** + **Docker/Caddy/Wazuh Infra**

## Kiến trúc thực thi

```text
Phase 0 (Sequential ×1) : 0-platform-foundation
        │  [Gate: npm ci -> db:generate -> typecheck -> lint -> test -> build]
Phase 1 (Parallel ×3)   : 1a-soc-wazuh-core | 1b-vigil-ai-engine | 1c-native-itam-backend
        │  [Merge + conflict resolver + Gate]
Phase 2 (Parallel ×3)   : 2a-vigil-soc-ui   | 2b-device-soc-bridge | 2c-native-itam-ui
        │  [Merge + conflict resolver + Gate]
Phase 3 (Parallel ×2)   : 3a-glpi-jira-connectors | 3b-admin-deploy-wazuh-infra
        │  [Merge + conflict resolver + Gate]
Phase 4 (Sequential ×1) : 4-e2e-security-release
           [Final Gate -> Summary -> Sẵn sàng migrate DB & chạy thực tế]
```

## Cài đặt & Xác thực

```powershell
cd C:\Users\nt.nhan\Documents\GitHub\pace-it-central\tools\claude-orchestrator
cmd /c "npm install"   # (đã cài sẵn nếu repo được bootstrap bởi Antigravity)
```

Xác thực Claude: đăng nhập sẵn bằng `claude` CLI **hoặc** đặt `$env:ANTHROPIC_API_KEY`.

## Sử dụng

> Trên Windows PowerShell nếu ExecutionPolicy chặn `npm.ps1`, chạy qua `cmd /c "npm ..."`.

### 1. Dry-run (kiểm tra DAG, prompts, git — không tốn token)
```powershell
cmd /c "npm run dry-run"
```

### 2. Chạy toàn bộ 5 Phase (0 → 4)
```powershell
cmd /c "npm run orchestrate"
```

Hoặc tùy chọn model / trần chi phí / quyền:
```powershell
cmd /c "npm run orchestrate -- --model sonnet --max-budget 8.0 --permission-mode acceptEdits"
```
*(Có thể truyền alias `'sonnet'`, `'opus'`, hoặc `'default'` để dùng model mặc định của Claude Code.)*

### 3. Chạy từng Phase để review dần
```powershell
cmd /c "npm run orchestrate -- --phase 0"
cmd /c "npm run orchestrate -- --phase 1 --resume"
cmd /c "npm run orchestrate -- --phase 2 --resume"
cmd /c "npm run orchestrate -- --phase 3 --resume"
cmd /c "npm run orchestrate -- --phase 4 --resume"
```

### 4. Resume hoặc chạy lại riêng 1 worker
```powershell
cmd /c "npm run orchestrate -- --resume"
cmd /c "npm run orchestrate -- --worker 2a-vigil-soc-ui --resume"
```

### Sau khi hoàn tất Phase 4
1. Khởi động PostgreSQL (`docker compose up -d postgres`).
2. Cấu hình `.env` từ `.env.example` (đặt `JWT_SECRET`, `ENCRYPTION_KEY`, `INITIAL_ADMIN_PASSWORD`, `WAZUH_*`).
3. Chạy migration & seed: `npm run db:deploy && npm run db:seed`.
4. Chạy app & background workers: `npm run dev`, `npm run worker:soc-triage`, `npm run worker:itam-sync`.
5. Mở `http://127.0.0.1:3000/soc` để xem **Vigil Alert Flow**, `/assets` cho ITAM, `/inventory` cho Digital Twin, `/admin/integrations` để kết nối GLPI/Jira.
