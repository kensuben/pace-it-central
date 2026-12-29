"use client";

import {
  Activity,
  Bell,
  Boxes,
  Briefcase,
  Bug,
  Building2,
  ChevronDown,
  CircleDollarSign,
  Cpu,
  Crosshair,
  FileSignature,
  FileText,
  FlaskConical,
  Laptop,
  LayoutDashboard,
  Link2,
  ListChecks,
  LogOut,
  type LucideIcon,
  Map,
  Menu,
  Network,
  Plug,
  ScrollText,
  Search,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Ticket,
  Users,
  WandSparkles,
  Wrench,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";

import { TotpSecurityModal } from "@/components/auth/totp-security-modal";
import { PaceLogo } from "@/components/brand/pace-logo";

interface NavItem {
  href: string;
  label: string;
  shortLabel?: string;
  description: string;
  icon: LucideIcon;
  section?: string;
  exact?: boolean;
}
interface NavGroup {
  label: string;
  adminOnly?: boolean;
  items: readonly NavItem[];
}
interface CurrentUser {
  name: string;
  role: string;
  totpEnabled?: boolean;
}

const navigation: readonly NavGroup[] = [
  {
    label: "SOC Monitor",
    items: [
      { href: "/soc", label: "Vigil Alert Flow", shortLabel: "Alert Flow", description: "Luồng cảnh báo và triage bằng AI", icon: Activity, exact: true },
      { href: "/soc/agents", label: "Wazuh Agents", shortLabel: "Agents", description: "Quản lý, cấu hình nhóm và triển khai Wazuh agent", icon: Cpu },
      { href: "/soc/cases", label: "AI Cases & Approvals", shortLabel: "Cases", description: "Vụ việc và phê duyệt hành động", icon: Briefcase },
      { href: "/soc/alerts", label: "Alert Queue", shortLabel: "Alerts", description: "Hàng đợi cảnh báo", icon: Bell },
      { href: "/soc/logs", label: "Event Explorer", shortLabel: "Logs", description: "Tra cứu sự kiện", icon: Search },
      { href: "/soc/vulnerabilities", label: "Vulnerabilities", shortLabel: "Vulns", description: "Lỗ hổng trên thiết bị", icon: Bug },
      { href: "/soc/mitre", label: "MITRE ATT&CK", shortLabel: "MITRE", description: "Phân bố tactic và technique", icon: Crosshair },
      { href: "/soc/devices", label: "Device Links", shortLabel: "Devices", description: "Liên kết thiết bị với Wazuh agent", icon: Link2 },
      { href: "/soc/rules", label: "Rules", shortLabel: "Rules", description: "Quy tắc phát hiện và loại trừ", icon: ListChecks },
      { href: "/soc/reports", label: "Reports", shortLabel: "Reports", description: "Báo cáo SOC", icon: FileText },
      { href: "/soc/tools", label: "Tools", shortLabel: "Tools", description: "Công cụ điều tra", icon: Wrench },
    ],
  },
  {
    label: "Digital Twin",
    items: [
      { href: "/topology", label: "Floor Topology", shortLabel: "Topology", description: "Thiết kế vật lý theo từng tầng", icon: Network, section: "Thiết kế" },
      { href: "/design-wizard", label: "Design Wizard", shortLabel: "Wizard", description: "Quy trình thiết kế từng bước", icon: WandSparkles, section: "Thiết kế" },
      { href: "/network-config", label: "LAG / VLAN / IP", shortLabel: "Network", description: "Cấu hình mạng logical", icon: SlidersHorizontal, section: "Thiết kế" },
      { href: "/validation", label: "Validation", shortLabel: "Validation", description: "Kiểm tra lỗi và tính sẵn sàng", icon: ShieldCheck, section: "Thiết kế" },
      { href: "/inventory", label: "Inventory", shortLabel: "Inventory", description: "Thiết bị theo scenario và vị trí", icon: Boxes, section: "Tài sản" },
      { href: "/catalog", label: "Device Catalog", shortLabel: "Catalog", description: "Model, thông số và port profile", icon: Server, section: "Tài sản" },
      { href: "/costs", label: "Project Costs", shortLabel: "Costs", description: "Chi phí thiết bị và tổng đầu tư", icon: CircleDollarSign, section: "Tài sản" },
      { href: "/drawings", label: "Drawings", shortLabel: "Drawings", description: "Bản vẽ, floor map và spatial editor", icon: Map, section: "Không gian" },
      { href: "/racks", label: "B2 Rack Designer", shortLabel: "Racks", description: "Bố trí thiết bị trực quan theo rack unit", icon: Server, section: "Không gian" },
      { href: "/scenarios", label: "Scenario Lab", shortLabel: "Scenarios", description: "Clone và mô phỏng sự cố", icon: FlaskConical, section: "Kịch bản" },
      { href: "/scenarios/compare", label: "Scenario Compare", shortLabel: "Compare", description: "So sánh thiết bị, rủi ro và chi phí", icon: LayoutDashboard, section: "Kịch bản" },
    ],
  },
  {
    label: "IT Assets",
    items: [
      { href: "/assets", label: "Assets", shortLabel: "Assets", description: "Tài sản CNTT", icon: Laptop, exact: true },
      { href: "/organization", label: "Organization", shortLabel: "Organization", description: "Đơn vị, địa điểm và nhân sự", icon: Building2 },
      { href: "/assets/contracts", label: "Contracts", shortLabel: "Contracts", description: "Hợp đồng và bảo hành", icon: FileSignature },
      { href: "/tickets", label: "Tickets", shortLabel: "Tickets", description: "Yêu cầu và sự cố", icon: Ticket },
    ],
  },
  {
    label: "Admin",
    adminOnly: true,
    items: [
      { href: "/admin/users", label: "Users", shortLabel: "Users", description: "Tài khoản và phân quyền", icon: Users },
      { href: "/admin/settings", label: "Settings", shortLabel: "Settings", description: "Cấu hình hệ thống", icon: Settings },
      { href: "/admin/integrations", label: "Integrations", shortLabel: "Integrations", description: "Wazuh, LLM, GLPI, Jira", icon: Plug },
      { href: "/admin/audit", label: "Audit Log", shortLabel: "Audit Log", description: "Nhật ký thay đổi", icon: ScrollText },
    ],
  },
];

function matches(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}
function itemMatches(pathname: string, item: NavItem) {
  return item.exact || item.href === "/scenarios"
    ? pathname === item.href
    : matches(pathname, item.href);
}
function groupMatches(pathname: string, group: NavGroup) {
  return group.items.some((item) => matches(pathname, item.href));
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function useCurrentUser() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) =>
        response.ok ? ((await response.json()) as { user: CurrentUser }).user : null,
      )
      .then(setUser)
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return user;
}

async function signOut() {
  const response = await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
  // A full reload is intentional: it discards all signed-in client state.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (response?.ok) window.location.assign("/login");
  else window.alert("Không thể đăng xuất. Vui lòng thử lại.");
}

function UserMenu({
  user,
  onOpenSecurity,
}: {
  user: CurrentUser;
  onOpenSecurity: () => void;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex items-center gap-2.5 rounded-lg border border-border bg-card/60 py-1 pl-1.5 pr-3">
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-md bg-gradient-to-br from-[#0047af] to-[#2885f1] font-display text-[11px] font-bold tracking-wide text-white"
        >
          {getInitials(user.name)}
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block max-w-36 truncate text-xs font-semibold text-foreground">
            {user.name}
          </span>
          <span className="block text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            {user.role.replace("_", " ")}
          </span>
        </span>
      </div>
      <button
        aria-label="Bảo mật 2FA"
        className="relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg border border-border bg-card/60 text-muted-foreground transition-colors hover:border-[#2885f1]/50 hover:bg-secondary hover:text-foreground"
        onClick={onOpenSecurity}
        title={user.totpEnabled ? "Bảo mật 2FA (đang bật)" : "Bảo mật 2FA (chưa bật)"}
        type="button"
      >
        <ShieldCheck size={16} />
        {user.totpEnabled && (
          <span
            aria-hidden="true"
            className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-emerald-400"
          />
        )}
      </button>
      <button
        aria-label="Đăng xuất"
        className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg border border-border bg-card/60 text-muted-foreground transition-colors hover:border-[#2885f1]/50 hover:bg-secondary hover:text-foreground"
        onClick={() => void signOut()}
        title="Đăng xuất"
        type="button"
      >
        <LogOut size={16} />
      </button>
    </div>
  );
}

function NavigationList({
  group,
  pathname,
  onNavigate,
}: {
  group: NavGroup;
  pathname: string;
  onNavigate: () => void;
}) {
  return (
    <div className="space-y-0.5">
      {group.items.map((item, index) => (
        <Fragment key={item.href}>
          {item.section && item.section !== group.items[index - 1]?.section && (
            <p className="px-2.5 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              {item.section}
            </p>
          )}
          <NavigationItem
            active={itemMatches(pathname, item)}
            item={item}
            onNavigate={onNavigate}
          />
        </Fragment>
      ))}
    </div>
  );
}

export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const user = useCurrentUser();
  const groups = navigation.filter((group) => !group.adminOnly || user?.role === "ADMIN");
  const activeGroup = groups.find((group) => groupMatches(pathname, group)) ?? null;
  const [openDesktopMenu, setOpenDesktopMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMobileGroup, setOpenMobileGroup] = useState<string | null>(null);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [totpOverride, setTotpOverride] = useState<boolean | null>(null);
  const desktopNavigationRef = useRef<HTMLElement>(null);
  const displayUser = user
    ? { ...user, totpEnabled: totpOverride ?? user.totpEnabled }
    : null;

  useEffect(() => {
    function closeDesktopMenu(event: PointerEvent) {
      if (!desktopNavigationRef.current?.contains(event.target as Node)) {
        setOpenDesktopMenu(null);
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenDesktopMenu(null);
        setMobileOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeDesktopMenu);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeDesktopMenu);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobileOpen]);

  return (
    <div className="min-h-screen">
      <div
        aria-hidden="true"
        className="h-[2px] w-full bg-gradient-to-r from-[#0047af] via-[#2885f1] to-[#59cbe8]"
      />
      <header className="sticky top-0 z-40 border-b border-border bg-[#0b121c]/88 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[92rem] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link className="shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md" href="/">
            <PaceLogo variant="lockup" />
          </Link>

          <nav
            aria-label="Điều hướng chính"
            className="hidden items-center gap-1 xl:flex"
            ref={desktopNavigationRef}
          >
            <DesktopHomeLink pathname={pathname} />
            {groups.map((group) => {
              const active = groupMatches(pathname, group);
              const open = openDesktopMenu === group.label;
              return (
                <div className="relative" key={group.label}>
                  <button
                    aria-expanded={open}
                    className={`flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium transition-colors ${
                      active
                        ? "bg-[#2885f1]/14 text-[#59cbe8]"
                        : "text-muted-foreground hover:bg-white/[0.04] hover:text-foreground"
                    }`}
                    onClick={() => setOpenDesktopMenu(open ? null : group.label)}
                    type="button"
                  >
                    {group.label}
                    <ChevronDown
                      className={`opacity-70 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
                      size={14}
                    />
                  </button>
                  {open && (
                    <div className="absolute right-0 top-[calc(100%+0.5rem)] z-50 max-h-[calc(100vh-6rem)] w-[21rem] overflow-y-auto rounded-xl border border-border bg-popover/98 p-2 shadow-[0_20px_60px_rgba(0,0,0,0.55)] backdrop-blur-xl">
                      <p className="px-2.5 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#59cbe8]">
                        {group.label}
                      </p>
                      <NavigationList
                        group={group}
                        onNavigate={() => setOpenDesktopMenu(null)}
                        pathname={pathname}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {displayUser && (
            <div className="hidden xl:block">
              <UserMenu
                onOpenSecurity={() => setSecurityOpen(true)}
                user={displayUser}
              />
            </div>
          )}

          <button
            aria-expanded={mobileOpen}
            aria-label="Mở menu điều hướng"
            className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border border-border bg-card/70 text-foreground transition-colors hover:border-[#2885f1]/50 hover:text-[#59cbe8] xl:hidden"
            onClick={() => setMobileOpen(true)}
            type="button"
          >
            <Menu size={20} />
          </button>
        </div>

        {activeGroup && (
          <div className="hidden border-t border-border bg-[#0e1726]/80 backdrop-blur-md xl:block">
            <nav
              aria-label={`Điều hướng ${activeGroup.label}`}
              className="mx-auto flex h-11 max-w-[92rem] items-center gap-1 overflow-x-auto px-4 sm:px-6 lg:px-8"
            >
              {activeGroup.items.map((item) => {
                const active = itemMatches(pathname, item);
                const Icon = item.icon;
                return (
                  <Link
                    className={`relative flex h-full shrink-0 items-center gap-1.5 px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                      active
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    href={item.href}
                    key={item.href}
                  >
                    <Icon className={active ? "text-[#59cbe8]" : "opacity-65"} size={14} />
                    <span>{item.shortLabel ?? item.label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-gradient-to-r from-[#2885f1] to-[#59cbe8]"
                      />
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>
        )}
      </header>

      {mobileOpen && (
        <div className="fixed inset-0 z-[60] xl:hidden">
          <button
            aria-label="Đóng menu"
            className="absolute inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
            type="button"
          />
          <aside
            aria-label="Điều hướng mobile"
            className="absolute inset-y-0 right-0 flex w-[min(90vw,23rem)] flex-col border-l border-border bg-[#0b121c] shadow-2xl"
          >
            <div className="flex h-16 items-center justify-between border-b border-border px-4">
              <PaceLogo variant="compact" />
              <button
                aria-label="Đóng menu điều hướng"
                className="grid size-9 cursor-pointer place-items-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:text-foreground"
                onClick={() => setMobileOpen(false)}
                type="button"
              >
                <X size={18} />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto overscroll-contain p-3">
              <Link
                className={`mb-2 flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors ${
                  pathname === "/"
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-secondary"
                }`}
                href="/"
                onClick={() => setMobileOpen(false)}
              >
                <LayoutDashboard size={17} />
                Tổng quan
              </Link>
              <div className="space-y-1.5">
                {groups.map((group) => {
                  const active = groupMatches(pathname, group);
                  const open =
                    openMobileGroup === group.label ||
                    (openMobileGroup === null && active);
                  return (
                    <section
                      className="rounded-xl border border-border bg-card/50 p-1"
                      key={group.label}
                    >
                      <button
                        aria-expanded={open}
                        className={`flex min-h-10 w-full cursor-pointer items-center justify-between rounded-lg px-3 text-sm font-semibold transition-colors ${
                          active ? "text-[#59cbe8]" : "text-foreground"
                        }`}
                        onClick={() => setOpenMobileGroup(open ? "" : group.label)}
                        type="button"
                      >
                        <span>{group.label}</span>
                        <ChevronDown
                          className={`opacity-70 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
                          size={15}
                        />
                      </button>
                      {open && (
                        <div className="pb-1">
                          <NavigationList
                            group={group}
                            onNavigate={() => setMobileOpen(false)}
                            pathname={pathname}
                          />
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            </nav>
            <div className="border-t border-border p-4 text-xs text-muted-foreground">
              {displayUser ? (
                <UserMenu
                  onOpenSecurity={() => {
                    setMobileOpen(false);
                    setSecurityOpen(true);
                  }}
                  user={displayUser}
                />
              ) : (
                <>
                  <strong className="block text-foreground">PACE IT Central</strong>
                  Institute of Management
                </>
              )}
            </div>
          </aside>
        </div>
      )}

      <main className="mx-auto w-full max-w-[92rem] px-4 py-6 sm:px-6 sm:py-7 lg:px-8">
        {children}
      </main>

      {securityOpen && (
        <TotpSecurityModal
          onClose={() => setSecurityOpen(false)}
          onStatusChange={(enabled) => setTotpOverride(enabled)}
        />
      )}
    </div>
  );
}

function DesktopHomeLink({ pathname }: { pathname: string }) {
  const active = pathname === "/";
  return (
    <Link
      className={`flex h-9 items-center rounded-lg px-3.5 text-sm font-medium transition-colors ${
        active
          ? "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]"
          : "text-muted-foreground hover:bg-white/[0.04] hover:text-foreground"
      }`}
      href="/"
    >
      Tổng quan
    </Link>
  );
}

function NavigationItem({
  item,
  active,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      className={`group flex min-h-12 items-center gap-3 rounded-lg px-2.5 py-2 transition-colors ${
        active ? "bg-[#2885f1]/14 text-foreground" : "hover:bg-white/[0.04]"
      }`}
      href={item.href}
      onClick={onNavigate}
    >
      <span
        className={`grid size-8 shrink-0 place-items-center rounded-md border transition-colors ${
          active
            ? "border-[#2885f1]/40 bg-[#2885f1] text-white"
            : "border-border bg-secondary/70 text-muted-foreground group-hover:border-[#2885f1]/30 group-hover:text-[#59cbe8]"
        }`}
      >
        <Icon size={15} />
      </span>
      <span className="min-w-0">
        <span className={`block text-sm font-medium leading-tight ${active ? "text-[#59cbe8]" : "text-foreground"}`}>
          {item.label}
        </span>
        <span className="mt-0.5 block truncate text-xs leading-tight text-muted-foreground">
          {item.description}
        </span>
      </span>
    </Link>
  );
}
