import { Boxes, Laptop, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";

import { PaceLogo } from "@/components/brand/pace-logo";
import { safeRedirectPath } from "@/lib/security";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Đăng nhập · PACE IT Central Management" };

const PILLARS = [
  {
    icon: ShieldCheck,
    title: "Vigil AI SOC",
    text: "Giám sát cảnh báo Wazuh, triage AI đa mô hình và phê duyệt hành động tập trung.",
  },
  {
    icon: Boxes,
    title: "Network Digital Twin",
    text: "Mô hình hóa hạ tầng campus, rack, topology và kịch bản đầu tư theo thời gian thực.",
  },
  {
    icon: Laptop,
    title: "Native ITAM & ITSM",
    text: "Quản lý tài sản, hợp đồng, tổ chức và ticket nội bộ đồng bộ một nguồn dữ liệu.",
  },
] as const;

export default async function LoginPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ redirect?: string | string[]; ssoError?: string | string[] }> }>) {
  const { redirect, ssoError } = await searchParams;
  const ssoErrorCode = Array.isArray(ssoError) ? ssoError[0] : ssoError;

  return (
    <main className="grid min-h-screen lg:grid-cols-12">
      {/* Left PACE brand showcase panel */}
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-border bg-gradient-to-br from-[#0047af] via-[#0c2340] to-[#0b121c] p-10 lg:col-span-7 lg:flex xl:p-14">
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-60"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
          viewBox="0 0 800 900"
        >
          <polygon fill="rgba(89, 203, 232, 0.06)" points="480,0 800,0 800,540 260,900" />
          <polygon fill="rgba(0, 71, 175, 0.14)" points="600,180 800,0 800,720 420,900" />
          <line stroke="rgba(89, 203, 232, 0.22)" strokeWidth="1" x1="480" x2="260" y1="0" y2="900" />
          <line stroke="rgba(171, 227, 254, 0.14)" strokeWidth="1" x1="800" x2="420" y1="0" y2="900" />
        </svg>

        <div className="relative z-10">
          <PaceLogo variant="full" />
        </div>

        <div className="relative z-10 max-w-xl">
          <p className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.22em] text-[#6ce0ff]">
            <span aria-hidden="true" className="h-px w-6 bg-[#59cbe8]" />
            IT Operations Platform
          </p>
          <h1 className="mt-4 font-display text-4xl font-semibold leading-[1.12] tracking-tight text-white xl:text-5xl">
            Nền tảng Quản trị Hạ tầng &amp; An ninh Tập trung
          </h1>
          <p className="mt-4 text-base leading-relaxed text-[#caf1ff]/80">
            Hợp nhất vận hành an ninh mạng, bản sao số hạ tầng và quản lý tài sản CNTT trong một không gian điều hành chuẩn doanh nghiệp.
          </p>

          <div className="mt-10 grid gap-3">
            {PILLARS.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <div
                  className="flex items-start gap-3.5 rounded-xl border border-white/10 bg-[#0b121c]/35 px-4 py-3.5 backdrop-blur-xs"
                  key={pillar.title}
                >
                  <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border border-[#59cbe8]/25 bg-[#0047af]/40 text-[#6ce0ff]">
                    <Icon size={17} />
                  </span>
                  <div>
                    <p className="font-display text-sm font-semibold tracking-wide text-white">
                      {pillar.title}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#caf1ff]/75">
                      {pillar.text}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <footer className="relative z-10 flex items-center justify-between text-xs text-[#abe3fe]/60">
          <span>© PACE Institute of Management</span>
          <span>IT Central Management</span>
        </footer>
      </section>

      {/* Right minimal authentication panel */}
      <section className="flex flex-col items-center justify-center px-5 py-10 sm:px-8 lg:col-span-5">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex justify-center lg:hidden">
            <PaceLogo variant="lockup" />
          </div>

          <div className="rounded-xl border border-border bg-card p-7 shadow-[0_18px_50px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.03)] sm:p-8">
            <div className="mb-1 h-[2px] w-10 rounded-full bg-gradient-to-r from-[#2885f1] to-[#59cbe8]" />
            <h2 className="mt-4 font-display text-2xl font-semibold tracking-tight text-foreground">
              Đăng nhập
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              SOC Monitor · Digital Twin · IT Assets
            </p>
            <LoginForm redirectTo={safeRedirectPath(redirect)} ssoError={ssoErrorCode} />
          </div>

          <p className="mt-6 text-center text-xs text-muted-foreground lg:hidden">
            © PACE Institute of Management
          </p>
        </div>
      </section>
    </main>
  );
}
