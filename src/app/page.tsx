import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Boxes,
  Briefcase,
  Building2,
  CircleDollarSign,
  Cpu,
  FileSignature,
  Laptop,
  Link2,
  Map,
  Network,
  Server,
  ShieldAlert,
  Ticket,
  WandSparkles,
} from "lucide-react";
import Link from "next/link";

import { AppShell } from "@/components/app-shell";
import { Card, CardContent } from "@/components/ui/card";
import { getPrismaClient } from "@/server/db/client";
import { PrismaScenarioRepository } from "@/server/repositories/scenarioRepository";

export const dynamic = "force-dynamic";

const quickLaunchGroups = [
  {
    eyebrow: "SOC Monitor",
    items: [
      { href: "/soc", title: "Vigil Alert Flow", text: "Command center & AI triage flow", icon: Activity },
      { href: "/soc/agents", title: "Wazuh Agents", text: "Triển khai & cấu hình nhóm agent", icon: Cpu },
      { href: "/soc/cases", title: "Cases & Approvals", text: "Xử lý vụ việc & phê duyệt", icon: Briefcase },
      { href: "/soc/devices", title: "Device Links", text: "Đối chiếu 1-1 thiết bị & agent", icon: Link2 },
    ],
  },
  {
    eyebrow: "IT Assets & Digital Twin",
    items: [
      { href: "/assets", title: "IT Assets", text: "Danh mục tài sản & import/export CSV", icon: Laptop },
      { href: "/organization", title: "Organization", text: "Cơ cấu phòng ban & nhân sự", icon: Building2 },
      { href: "/topology", title: "Network Topology", text: "Sơ đồ vật lý & reconciliation", icon: Network },
      { href: "/racks", title: "B2 Rack Designer", text: "Bố trí tủ rack theo U", icon: Server },
      { href: "/drawings", title: "Spatial & 3D GLB", text: "Bản vẽ & mô hình tòa nhà 3D", icon: Map },
      { href: "/inventory", title: "Inventory", text: "Thiết bị theo scenario & tầng", icon: Boxes },
      { href: "/costs", title: "Investment Costs", text: "Ngân sách & VAT thiết bị", icon: CircleDollarSign },
      { href: "/design-wizard", title: "Design Wizard", text: "Thiết kế mạng 5 bước", icon: WandSparkles },
    ],
  },
] as const;

export default async function HomePage() {
  const prisma = getPrismaClient();
  const now = new Date();
  const in60Days = new Date(now.getTime() + 60 * 86_400_000);

  const [
    scenarios,
    assetCount,
    openTicketCount,
    openCaseCount,
    pendingApprovalCount,
    urgentCases,
    urgentTickets,
    expiringContracts,
  ] = await Promise.all([
    new PrismaScenarioRepository().list(),
    prisma.assetProfile.count(),
    prisma.itTicket.count({
      where: { status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } },
    }),
    prisma.socCase.count({
      where: { status: { in: ["OPEN", "INVESTIGATING", "NEEDS_APPROVAL"] } },
    }),
    prisma.socApprovalAction.count({ where: { status: "PENDING" } }),
    prisma.socCase.findMany({
      where: {
        status: { in: ["OPEN", "INVESTIGATING", "NEEDS_APPROVAL"] },
      },
      orderBy: [{ createdAt: "desc" }],
      select: {
        id: true,
        caseNumber: true,
        title: true,
        severity: true,
        priority: true,
        status: true,
        reviewDueAt: true,
      },
      take: 5,
    }),
    prisma.itTicket.findMany({
      where: { status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } },
      orderBy: [{ createdAt: "desc" }],
      select: {
        id: true,
        ticketNumber: true,
        title: true,
        priority: true,
        status: true,
      },
      take: 5,
    }),
    prisma.contract.findMany({
      where: { endDate: { gte: now, lte: in60Days } },
      orderBy: { endDate: "asc" },
      select: { id: true, contractNumber: true, title: true, vendorName: true, endDate: true },
      take: 4,
    }),
  ]);

  const deviceCount = scenarios.reduce((sum, item) => sum + item._count.devices, 0);

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Compact Executive Mission Control Strip */}
        <section className="relative overflow-hidden rounded-2xl border border-[#2885f1]/25 bg-gradient-to-r from-[#0047af]/85 via-[#0c2340] to-[#111c2b] px-6 py-5 shadow-[0_14px_38px_rgba(0,0,0,0.3)]">
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#6ce0ff]">
                <span aria-hidden="true" className="h-px w-4 bg-[#59cbe8]" />
                PACE IT Central · Unified Mission Control
              </p>
              <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Điều hành SOC, Hạ tầng & Tài sản CNTT
              </h1>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2885f1] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#3a93f5]"
                href="/soc"
              >
                Vigil SOC <ArrowRight size={14} />
              </Link>
              <Link
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/20 bg-white/[0.08] px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/[0.14]"
                href="/soc/vulnerabilities"
              >
                Vulns (Grouped)
              </Link>
              <Link
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/20 bg-white/[0.08] px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/[0.14]"
                href="/assets"
              >
                IT Assets
              </Link>
            </div>
          </div>
        </section>

        {/* Live Executive KPI Strip */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric
            accent={pendingApprovalCount > 0 ? "rose" : "blue"}
            hint={pendingApprovalCount > 0 ? `${pendingApprovalCount} approval chờ duyệt` : "Đang xử lý"}
            href="/soc/cases"
            label="SOC Cases đang mở"
            value={openCaseCount}
          />
          <Metric
            accent="cyan"
            hint="Hồ sơ trong CMDB nội bộ"
            href="/assets"
            label="Tài sản CNTT"
            value={assetCount}
          />
          <Metric
            accent="amber"
            hint="Open · In Progress · Waiting"
            href="/tickets"
            label="Tickets đang mở"
            value={openTicketCount}
          />
          <Metric
            accent="emerald"
            hint={`${scenarios.length} scenario đang quản lý`}
            href="/inventory"
            label="Thiết bị Digital Twin"
            value={deviceCount}
          />
        </section>

        {/* Live Action Required Bento */}
        <section className="grid gap-4 lg:grid-cols-2">
          <Card className="border-border bg-card/95">
            <CardContent className="p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="text-rose-400" size={17} />
                  <h2 className="font-display text-base font-semibold">SOC Cases cần hành động</h2>
                </div>
                <Link className="text-xs font-medium text-[#59cbe8] hover:underline" href="/soc/cases">
                  Xem tất cả →
                </Link>
              </div>
              {urgentCases.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                  Không có vụ việc SOC nào đang mở.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {urgentCases.map((c) => {
                    const overdue = c.reviewDueAt && c.reviewDueAt.getTime() < now.getTime();
                    return (
                      <li className="flex items-center justify-between gap-3 py-2.5 text-xs" key={c.id}>
                        <div className="min-w-0">
                          <Link
                            className="block truncate font-semibold text-foreground hover:text-[#59cbe8]"
                            href={`/soc/cases/${c.id}`}
                          >
                            #{c.caseNumber} {c.title}
                          </Link>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {c.status.replaceAll("_", " ")}
                            {overdue && (
                              <span className="ml-2 inline-flex items-center gap-1 font-semibold text-rose-400">
                                <AlertTriangle size={11} /> SLA breached
                              </span>
                            )}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-bold ${
                            c.severity === "CRITICAL"
                              ? "border-rose-500/45 bg-rose-500/15 text-rose-300"
                              : c.severity === "HIGH"
                                ? "border-orange-500/45 bg-orange-500/15 text-orange-300"
                                : "border-amber-500/45 bg-amber-500/15 text-amber-300"
                          }`}
                        >
                          {c.priority ?? c.severity}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          <div className="space-y-4">
            <Card className="border-border bg-card/95">
              <CardContent className="p-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Ticket className="text-[#fecd42]" size={17} />
                    <h2 className="font-display text-base font-semibold">IT Tickets gần nhất</h2>
                  </div>
                  <Link className="text-xs font-medium text-[#59cbe8] hover:underline" href="/tickets">
                    Xem tất cả →
                  </Link>
                </div>
                {urgentTickets.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border py-5 text-center text-xs text-muted-foreground">
                    Không có ticket nào đang mở.
                  </p>
                ) : (
                  <ul className="divide-y divide-border/60">
                    {urgentTickets.map((t) => (
                      <li className="flex items-center justify-between gap-3 py-2 text-xs" key={t.id}>
                        <Link
                          className="min-w-0 truncate font-medium text-foreground hover:text-[#59cbe8]"
                          href={`/tickets/${t.id}`}
                        >
                          #{t.ticketNumber} {t.title}
                        </Link>
                        <span className="shrink-0 rounded border border-border px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                          {t.priority}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card className="border-border bg-card/95">
              <CardContent className="p-5">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileSignature className="text-[#59cbe8]" size={17} />
                    <h2 className="font-display text-base font-semibold">Hợp đồng sắp hết hạn (60 ngày)</h2>
                  </div>
                  <Link className="text-xs font-medium text-[#59cbe8] hover:underline" href="/assets/contracts">
                    Quản lý →
                  </Link>
                </div>
                {expiringContracts.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Không có hợp đồng sắp hết hạn trong 60 ngày tới.</p>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {expiringContracts.map((ct) => (
                      <li className="flex items-center justify-between gap-2" key={ct.id}>
                        <span className="truncate font-medium">
                          {ct.contractNumber} · {ct.title}
                        </span>
                        <span className="shrink-0 text-amber-400">
                          {ct.endDate.toISOString().slice(0, 10)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </section>

        {/* Compact Quick Launch Grid */}
        <div className="space-y-5">
          {quickLaunchGroups.map((group) => (
            <section key={group.eyebrow}>
              <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#59cbe8]">
                {group.eyebrow}
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {group.items.map((module) => {
                  const Icon = module.icon;
                  return (
                    <Link className="group" href={module.href} key={module.href}>
                      <Card className="h-full transition-colors duration-150 group-hover:border-[#2885f1]/50 group-hover:bg-accent/50">
                        <CardContent className="flex items-center gap-3 p-3.5">
                          <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-[#2885f1]/25 bg-[#0047af]/20 text-[#59cbe8] transition-colors group-hover:bg-[#2885f1] group-hover:text-white">
                            <Icon size={15} />
                          </span>
                          <div className="min-w-0">
                            <h3 className="truncate font-display text-sm font-semibold text-foreground">
                              {module.title}
                            </h3>
                            <p className="truncate text-[11px] text-muted-foreground">{module.text}</p>
                          </div>
                        </CardContent>
                      </Card>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </AppShell>
  );
}

function Metric({
  label,
  value,
  hint,
  href,
  accent,
}: {
  label: string;
  value: number;
  hint: string;
  href: string;
  accent: "blue" | "cyan" | "amber" | "emerald" | "rose";
}) {
  const bar =
    accent === "rose"
      ? "from-rose-400 via-rose-400/40 to-transparent"
      : accent === "amber"
        ? "from-[#fecd42] via-[#f99a18]/40 to-transparent"
        : accent === "emerald"
          ? "from-emerald-400 via-emerald-400/40 to-transparent"
          : accent === "cyan"
            ? "from-[#59cbe8] via-[#2885f1]/40 to-transparent"
            : "from-[#2885f1] via-[#59cbe8]/45 to-transparent";
  return (
    <Link className="group" href={href}>
      <Card className="relative h-full overflow-hidden py-4 transition-colors duration-150 group-hover:border-[#2885f1]/50">
        <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r ${bar}`} />
        <CardContent>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            {label}
          </p>
          <p className="mt-1.5 font-display text-3xl font-semibold tabular-nums text-foreground">
            {value.toLocaleString("vi-VN")}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
        </CardContent>
      </Card>
    </Link>
  );
}
