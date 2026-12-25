import {
  Activity,
  ArrowRight,
  Boxes,
  Briefcase,
  Building2,
  CircleDollarSign,
  FlaskConical,
  Laptop,
  Link2,
  Map,
  Network,
  Server,
  Ticket,
  WandSparkles,
} from "lucide-react";
import Link from "next/link";

import { AppShell } from "@/components/app-shell";
import { Card, CardContent } from "@/components/ui/card";
import { getPrismaClient } from "@/server/db/client";
import { PrismaScenarioRepository } from "@/server/repositories/scenarioRepository";

export const dynamic = "force-dynamic";

const workspaceGroups = [
  {
    eyebrow: "SOC Monitor",
    title: "Giám sát An ninh & Phản ứng AI",
    items: [
      {
        href: "/soc",
        title: "Vigil Alert Flow",
        text: "Quan sát luồng cảnh báo và kết quả triage AI theo thời gian thực.",
        icon: Activity,
      },
      {
        href: "/soc/cases",
        title: "AI Cases & Approvals",
        text: "Xử lý vụ việc và phê duyệt hành động khắc phục có kiểm soát.",
        icon: Briefcase,
      },
      {
        href: "/soc/devices",
        title: "Device Links",
        text: "Đối chiếu 1-1 thiết bị Digital Twin với Wazuh agent.",
        icon: Link2,
      },
    ],
  },
  {
    eyebrow: "IT Assets & ITSM",
    title: "Quản lý Tài sản & Yêu cầu Nội bộ",
    items: [
      {
        href: "/assets",
        title: "IT Assets",
        text: "Danh mục thiết bị, bảo hành, sở hữu và import/export CSV.",
        icon: Laptop,
      },
      {
        href: "/organization",
        title: "Organization",
        text: "Cơ cấu đơn vị, địa điểm, phòng ban và nhân sự.",
        icon: Building2,
      },
      {
        href: "/tickets",
        title: "Tickets",
        text: "Theo dõi yêu cầu hỗ trợ, sự cố và liên kết vụ việc SOC.",
        icon: Ticket,
      },
    ],
  },
  {
    eyebrow: "Digital Twin",
    title: "Thiết kế Hạ tầng & Đầu tư Mạng",
    items: [
      {
        href: "/design-wizard",
        title: "Guided System Design",
        text: "Thiết kế phương án và chạy mô phỏng theo 5 bước.",
        icon: WandSparkles,
      },
      {
        href: "/topology",
        title: "Network Topology",
        text: "Nối port, kiểm tra capacity và quan sát kiến trúc mạng.",
        icon: Network,
      },
      {
        href: "/inventory",
        title: "Managed Inventory",
        text: "Quản lý thiết bị và trạng thái triển khai theo tầng.",
        icon: Boxes,
      },
      {
        href: "/costs",
        title: "Investment Dashboard",
        text: "Theo dõi ngân sách, VAT và tác động khi thay model.",
        icon: CircleDollarSign,
      },
      {
        href: "/racks",
        title: "B2 Rack Designer",
        text: "Bố trí thiết bị trực quan lên tủ rack theo từng đơn vị U.",
        icon: Server,
      },
      {
        href: "/drawings",
        title: "Spatial Planning",
        text: "Bản vẽ, vị trí thiết bị và tuyến cáp đa tầng.",
        icon: Map,
      },
      {
        href: "/scenarios",
        title: "Scenario Lab",
        text: "Clone, so sánh và thử nghiệm kịch bản sự cố.",
        icon: FlaskConical,
      },
    ],
  },
] as const;

export default async function HomePage() {
  const prisma = getPrismaClient();
  const [scenarios, assetCount, openTicketCount, openCaseCount] =
    await Promise.all([
      new PrismaScenarioRepository().list(),
      prisma.assetProfile.count(),
      prisma.itTicket.count({
        where: { status: { in: ["OPEN", "IN_PROGRESS", "WAITING"] } },
      }),
      prisma.socCase.count({
        where: { status: { in: ["OPEN", "INVESTIGATING", "NEEDS_APPROVAL"] } },
      }),
    ]);
  const deviceCount = scenarios.reduce((sum, item) => sum + item._count.devices, 0);

  return (
    <AppShell>
      <div className="space-y-8">
        {/* Executive PACE Hero */}
        <section className="relative overflow-hidden rounded-2xl border border-[#2885f1]/25 bg-gradient-to-br from-[#0047af]/85 via-[#0c2340] to-[#111c2b] px-6 py-9 shadow-[0_18px_50px_rgba(0,0,0,0.35)] sm:px-9 sm:py-11">
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 h-full w-1/2 opacity-50"
            fill="none"
            preserveAspectRatio="xMaxYMid slice"
            viewBox="0 0 480 260"
          >
            <polygon fill="rgba(89, 203, 232, 0.08)" points="240,0 480,0 480,260 120,260" />
            <line stroke="rgba(89, 203, 232, 0.28)" strokeWidth="1" x1="240" x2="120" y1="0" y2="260" />
            <line stroke="rgba(171, 227, 254, 0.16)" strokeWidth="1" x1="360" x2="260" y1="0" y2="260" />
          </svg>
          <div className="relative z-10 max-w-3xl">
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-[#6ce0ff]">
              <span aria-hidden="true" className="h-px w-5 bg-[#59cbe8]" />
              PACE IT Central · Smart Campus 181
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold leading-[1.12] tracking-tight text-white sm:text-4xl lg:text-5xl">
              Từ bản vẽ đến quyết định đầu tư mạng.
            </h1>
            <p className="mt-3.5 max-w-2xl text-sm leading-relaxed text-[#caf1ff]/80 sm:text-base">
              Không gian điều hành hợp nhất cho SOC Monitor, Digital Twin hạ tầng và quản lý tài sản CNTT nội bộ của PACE.
            </p>
            <div className="mt-6 flex flex-wrap gap-2.5">
              <Link
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#2885f1] px-4 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-colors hover:bg-[#3a93f5]"
                href="/soc"
              >
                Vigil SOC Monitor
                <ArrowRight size={15} />
              </Link>
              <Link
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/20 bg-white/[0.06] px-4 text-sm font-medium text-white backdrop-blur-xs transition-colors hover:bg-white/[0.12]"
                href="/assets"
              >
                IT Assets
              </Link>
              <Link
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/20 bg-white/[0.06] px-4 text-sm font-medium text-white backdrop-blur-xs transition-colors hover:bg-white/[0.12]"
                href="/design-wizard"
              >
                Thiết kế mạng
              </Link>
            </div>
          </div>
        </section>

        {/* Live KPI Strip */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric
            hint="Chờ xử lý / phê duyệt"
            href="/soc/cases"
            label="SOC Cases đang mở"
            value={openCaseCount}
          />
          <Metric
            hint="Hồ sơ trong CMDB nội bộ"
            href="/assets"
            label="Tài sản CNTT"
            value={assetCount}
          />
          <Metric
            hint="Open · In Progress · Waiting"
            href="/tickets"
            label="Tickets đang mở"
            value={openTicketCount}
          />
          <Metric
            hint={`${scenarios.length} scenario đang quản lý`}
            href="/inventory"
            label="Thiết bị Digital Twin"
            value={deviceCount}
          />
        </section>

        {/* Grouped Workspace Bento */}
        <div className="space-y-8">
          {workspaceGroups.map((group) => (
            <section key={group.eyebrow}>
              <div className="mb-3.5 flex items-baseline justify-between gap-4 border-b border-border pb-2.5">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#59cbe8]">
                    {group.eyebrow}
                  </p>
                  <h2 className="mt-0.5 font-display text-xl font-semibold tracking-tight text-foreground">
                    {group.title}
                  </h2>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {group.items.map((module) => {
                  const Icon = module.icon;
                  return (
                    <Link className="group" href={module.href} key={module.href}>
                      <Card className="h-full transition-colors duration-150 group-hover:border-[#2885f1]/50 group-hover:bg-[#142336]">
                        <CardContent className="flex h-full flex-col">
                          <div className="flex items-start justify-between gap-3">
                            <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-[#2885f1]/25 bg-[#0047af]/25 text-[#6ce0ff] transition-colors group-hover:bg-[#2885f1] group-hover:text-white">
                              <Icon size={17} />
                            </span>
                            <ArrowRight
                              className="mt-1 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:text-[#59cbe8] group-hover:opacity-100"
                              size={15}
                            />
                          </div>
                          <h3 className="mt-3.5 font-display text-base font-semibold tracking-tight text-foreground">
                            {module.title}
                          </h3>
                          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                            {module.text}
                          </p>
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
}: {
  label: string;
  value: number;
  hint: string;
  href: string;
}) {
  return (
    <Link className="group" href={href}>
      <Card className="relative h-full overflow-hidden py-4 transition-colors duration-150 group-hover:border-[#2885f1]/50 group-hover:bg-[#142336] sm:py-4">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-[#2885f1]/75 via-[#59cbe8]/45 to-transparent"
        />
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
