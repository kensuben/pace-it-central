"use client";

import {
  Activity,
  Bell,
  Boxes,
  Briefcase,
  Bug,
  Building2,
  ChevronDown,
  ChevronRight,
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
  PanelLeftClose,
  PanelLeftOpen,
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
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { TotpSecurityModal } from "@/components/auth/totp-security-modal";
import { PaceLogo } from "@/components/brand/pace-logo";
import { CommandPalette, type PaletteNavItem } from "@/components/layout/command-palette";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { useToast } from "@/components/layout/toast-provider";

interface NavItem {
  href: string;
  label: string;
  shortLabel?: string;
  description: string;
  icon: LucideIcon;
  section?: string;
  exact?: boolean;
  badgeKey?: "openCases" | "openTickets";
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
  mustEnableTotp?: boolean;
}
interface NavBadges {
  pendingApprovals: number;
  openCases: number;
  openTickets: number;
}

const SIDEBAR_KEY = "pace-sidebar-collapsed";
const sidebarListeners = new Set<() => void>();
function subscribeSidebar(cb: () => void) {
  sidebarListeners.add(cb);
  return () => sidebarListeners.delete(cb);
}
function getSidebarSnapshot(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === "1";
  } catch {
    return false;
  }
}
function setSidebarCollapsed(next: boolean) {
  try {
    window.localStorage.setItem(SIDEBAR_KEY, next ? "1" : "0");
  } catch {
    // Ignore storage errors.
  }
  sidebarListeners.forEach((cb) => cb());
}

const navigation: readonly NavGroup[] = [
  {
    label: "SOC Monitor",
    items: [
      { href: "/soc", label: "Vigil Alert Flow", shortLabel: "Alert Flow", description: "Luồng cảnh báo và triage bằng AI", icon: Activity, exact: true },
      { href: "/soc/agents", label: "Wazuh Agents", shortLabel: "Agents", description: "Quản lý, cấu hình nhóm và triển khai Wazuh agent", icon: Cpu },
      { href: "/soc/cases", label: "AI Cases & Approvals", shortLabel: "Cases", description: "Vụ việc và phê duyệt hành động", icon: Briefcase, badgeKey: "openCases" },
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
      { href: "/tickets", label: "Tickets", shortLabel: "Tickets", description: "Yêu cầu và sự cố", icon: Ticket, badgeKey: "openTickets" },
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

function useNavBadges() {
  const [badges, setBadges] = useState<NavBadges>({
    pendingApprovals: 0,
    openCases: 0,
    openTickets: 0,
  });
  useEffect(() => {
    let active = true;
    const load = () => {
      fetch("/api/navigation/badges", { cache: "no-store" })
        .then(async (res) => {
          if (!res.ok) return;
          const json = (await res.json()) as { data?: NavBadges };
          if (active && json.data) setBadges(json.data);
        })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 45_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);
  return badges;
}

export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const toast = useToast();
  const user = useCurrentUser();
  const badges = useNavBadges();
  const collapsed = useSyncExternalStore(subscribeSidebar, getSidebarSnapshot, () => false);

  const groups = useMemo(
    () => navigation.filter((group) => !group.adminOnly || user?.role === "ADMIN"),
    [user?.role],
  );
  const paletteItems = useMemo<PaletteNavItem[]>(
    () => [
      {
        href: "/",
        label: "Tổng quan",
        description: "Executive Mission Control Dashboard",
        group: "Home",
        icon: LayoutDashboard,
      },
      ...groups.flatMap((group) =>
        group.items.map((item) => ({
          href: item.href,
          label: item.label,
          description: item.description,
          group: group.label,
          icon: item.icon,
        })),
      ),
    ],
    [groups],
  );

  const activeGroup = groups.find((group) => groupMatches(pathname, group)) ?? null;
  const activeItem = activeGroup?.items.find((item) => itemMatches(pathname, item)) ?? null;

  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMobileGroup, setOpenMobileGroup] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [totpOverride, setTotpOverride] = useState<boolean | null>(null);
  const bellRef = useRef<HTMLDivElement>(null);

  const displayUser = user
    ? { ...user, totpEnabled: totpOverride ?? user.totpEnabled }
    : null;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (event.key === "[" && !isTyping && !event.ctrlKey && !event.metaKey && !event.altKey) {
        setSidebarCollapsed(!getSidebarSnapshot());
      } else if (event.key === "Escape") {
        setMobileOpen(false);
        setBellOpen(false);
      }
    }
    function onPointerDown(event: PointerEvent) {
      if (!bellRef.current?.contains(event.target as Node)) {
        setBellOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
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

  const signOut = async () => {
    const response = await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (response?.ok) window.location.assign("/login");
    else toast.error("Không thể đăng xuất. Vui lòng thử lại.");
  };

  const bellTotal = badges.pendingApprovals + (badges.openCases > 0 ? 0 : 0);

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Collapsible Desktop Left Sidebar */}
      <aside
        className={`no-print sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar/95 backdrop-blur-xl transition-[width] duration-200 lg:flex ${
          collapsed ? "w-[68px]" : "w-60"
        }`}
      >
        <div className="flex h-[52px] items-center justify-between border-b border-sidebar-border px-3">
          <Link
            className="flex min-w-0 items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href="/"
          >
            <PaceLogo variant={collapsed ? "compact" : "lockup"} />
          </Link>
        </div>

        <nav
          aria-label="Điều hướng chính"
          className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-2.5 py-3"
        >
          <SidebarLink
            active={pathname === "/"}
            collapsed={collapsed}
            href="/"
            icon={LayoutDashboard}
            label="Tổng quan"
          />

          {groups.map((group) => (
            <div className="space-y-0.5" key={group.label}>
              {!collapsed ? (
                <p className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  {group.label}
                </p>
              ) : (
                <div className="mx-2 my-1.5 h-px bg-sidebar-border" />
              )}
              {group.items.map((item, idx) => {
                const count = item.badgeKey ? badges[item.badgeKey] : 0;
                const isUrgent =
                  item.badgeKey === "openCases" && badges.pendingApprovals > 0;
                const showSection =
                  !collapsed &&
                  item.section &&
                  item.section !== group.items[idx - 1]?.section;
                return (
                  <Fragment key={item.href}>
                    {showSection && (
                      <p className="px-2.5 pb-0.5 pt-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/75">
                        {item.section}
                      </p>
                    )}
                    <SidebarLink
                      active={itemMatches(pathname, item)}
                      badge={isUrgent ? badges.pendingApprovals : count}
                      badgeTone={isUrgent ? "rose" : "blue"}
                      collapsed={collapsed}
                      href={item.href}
                      icon={item.icon}
                      label={item.shortLabel ?? item.label}
                      title={item.label}
                    />
                  </Fragment>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-sidebar-border p-2">
          <button
            aria-label={collapsed ? "Mở rộng sidebar" : "Thu gọn sidebar"}
            className="flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-lg text-xs font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
            onClick={() => setSidebarCollapsed(!collapsed)}
            title="Thu gọn / Mở rộng (phím [)"
            type="button"
          >
            {collapsed ? (
              <PanelLeftOpen size={16} />
            ) : (
              <>
                <PanelLeftClose size={16} />
                <span>Thu gọn</span>
                <kbd className="ml-auto rounded border border-border px-1.5 py-0.5 text-[10px]">[</kbd>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-40 flex h-[52px] items-center justify-between gap-3 border-b border-border bg-background/90 px-4 backdrop-blur-xl sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              aria-expanded={mobileOpen}
              aria-label="Mở menu điều hướng"
              className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border bg-card/70 text-foreground lg:hidden"
              onClick={() => setMobileOpen(true)}
              type="button"
            >
              <Menu size={17} />
            </button>
            <div className="lg:hidden">
              <PaceLogo variant="compact" />
            </div>

            {/* Dynamic Breadcrumbs */}
            <nav
              aria-label="Breadcrumb"
              className="hidden min-w-0 items-center gap-1.5 text-xs text-muted-foreground sm:flex"
            >
              <Link className="transition-colors hover:text-foreground" href="/">
                PACE
              </Link>
              {activeGroup && (
                <>
                  <ChevronRight className="opacity-50" size={13} />
                  <span className="truncate">{activeGroup.label}</span>
                </>
              )}
              {activeItem && (
                <>
                  <ChevronRight className="opacity-50" size={13} />
                  <span className="truncate font-semibold text-foreground">
                    {activeItem.shortLabel ?? activeItem.label}
                  </span>
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {/* Global Ctrl+K Command Palette Trigger */}
            <button
              className="flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card/70 px-2.5 text-xs text-muted-foreground transition-colors hover:border-[#2885f1]/50 hover:text-foreground sm:min-w-48 sm:justify-between"
              onClick={() => setPaletteOpen(true)}
              type="button"
            >
              <span className="flex items-center gap-1.5">
                <Search size={14} />
                <span className="hidden sm:inline">Tìm nhanh…</span>
              </span>
              <kbd className="hidden rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium sm:inline">
                Ctrl K
              </kbd>
            </button>

            {/* Notification Bell */}
            <div className="relative" ref={bellRef}>
              <button
                aria-label="Thông báo vận hành"
                className="relative grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border bg-card/70 text-muted-foreground transition-colors hover:border-[#2885f1]/50 hover:text-foreground"
                onClick={() => setBellOpen((prev) => !prev)}
                type="button"
              >
                <Bell size={15} />
                {bellTotal > 0 && (
                  <span className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-4 text-white">
                    {bellTotal > 99 ? "99+" : bellTotal}
                  </span>
                )}
              </button>
              {bellOpen && (
                <div className="absolute right-0 top-[calc(100%+0.5rem)] z-50 w-72 rounded-xl border border-border bg-popover p-2 shadow-[0_18px_50px_rgba(0,0,0,0.45)]">
                  <p className="px-2.5 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#59cbe8]">
                    Cần hành động
                  </p>
                  <Link
                    className="flex items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-secondary"
                    href="/soc/cases?status=NEEDS_APPROVAL"
                    onClick={() => setBellOpen(false)}
                  >
                    <span>Approvals chờ duyệt</span>
                    <span className={badges.pendingApprovals > 0 ? "font-bold text-rose-400" : "text-muted-foreground"}>
                      {badges.pendingApprovals}
                    </span>
                  </Link>
                  <Link
                    className="flex items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-secondary"
                    href="/soc/cases"
                    onClick={() => setBellOpen(false)}
                  >
                    <span>SOC Cases đang mở</span>
                    <span className="font-semibold text-foreground">{badges.openCases}</span>
                  </Link>
                  <Link
                    className="flex items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-secondary"
                    href="/tickets"
                    onClick={() => setBellOpen(false)}
                  >
                    <span>IT Tickets đang mở</span>
                    <span className="font-semibold text-foreground">{badges.openTickets}</span>
                  </Link>
                </div>
              )}
            </div>

            <ThemeToggle />

            {displayUser && (
              <div className="hidden items-center gap-1.5 sm:flex">
                <button
                  aria-label="Bảo mật 2FA"
                  className="relative grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border bg-card/70 text-muted-foreground transition-colors hover:border-[#2885f1]/50 hover:text-foreground"
                  onClick={() => setSecurityOpen(true)}
                  title={displayUser.totpEnabled ? "Bảo mật 2FA (đang bật)" : "Bảo mật 2FA (chưa bật)"}
                  type="button"
                >
                  <ShieldCheck size={15} />
                  {displayUser.totpEnabled && (
                    <span aria-hidden="true" className="absolute right-1 top-1 size-1.5 rounded-full bg-emerald-400" />
                  )}
                </button>
                <div className="flex items-center gap-2 rounded-lg border border-border bg-card/70 py-0.5 pl-1 pr-2.5">
                  <span
                    aria-hidden="true"
                    className="grid size-6 shrink-0 place-items-center rounded bg-gradient-to-br from-[#0047af] to-[#2885f1] font-display text-[10px] font-bold text-white"
                  >
                    {getInitials(displayUser.name)}
                  </span>
                  <span className="hidden leading-tight xl:block">
                    <span className="block max-w-28 truncate text-[11px] font-semibold text-foreground">
                      {displayUser.name}
                    </span>
                    <span className="block text-[9px] uppercase tracking-[0.1em] text-muted-foreground">
                      {displayUser.role.replace("_", " ")}
                    </span>
                  </span>
                </div>
                <button
                  aria-label="Đăng xuất"
                  className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border bg-card/70 text-muted-foreground transition-colors hover:border-rose-500/50 hover:text-rose-400"
                  onClick={() => void signOut()}
                  title="Đăng xuất"
                  type="button"
                >
                  <LogOut size={15} />
                </button>
              </div>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[96rem] flex-1 px-4 py-5 sm:px-6 lg:px-7">
          {children}
        </main>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <button
            aria-label="Đóng menu"
            className="absolute inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
            type="button"
          />
          <aside
            aria-label="Điều hướng mobile"
            className="absolute inset-y-0 left-0 flex w-[min(90vw,22rem)] flex-col border-r border-border bg-sidebar shadow-2xl"
          >
            <div className="flex h-[52px] items-center justify-between border-b border-border px-4">
              <PaceLogo variant="lockup" />
              <button
                aria-label="Đóng menu điều hướng"
                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-border text-muted-foreground hover:text-foreground"
                onClick={() => setMobileOpen(false)}
                type="button"
              >
                <X size={16} />
              </button>
            </div>
            <nav className="flex-1 space-y-1.5 overflow-y-auto overscroll-contain p-3">
              <Link
                className={`flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-sm font-medium ${
                  pathname === "/"
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-secondary"
                }`}
                href="/"
                onClick={() => setMobileOpen(false)}
              >
                <LayoutDashboard size={16} />
                Tổng quan
              </Link>
              {groups.map((group) => {
                const active = groupMatches(pathname, group);
                const open =
                  openMobileGroup === group.label || (openMobileGroup === null && active);
                return (
                  <section className="rounded-xl border border-border bg-card/50 p-1" key={group.label}>
                    <button
                      aria-expanded={open}
                      className={`flex min-h-10 w-full cursor-pointer items-center justify-between rounded-lg px-3 text-sm font-semibold ${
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
                      <div className="space-y-0.5 pb-1">
                        {group.items.map((item) => (
                          <SidebarLink
                            active={itemMatches(pathname, item)}
                            badge={item.badgeKey ? badges[item.badgeKey] : 0}
                            collapsed={false}
                            href={item.href}
                            icon={item.icon}
                            key={item.href}
                            label={item.label}
                            onNavigate={() => setMobileOpen(false)}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </nav>
            {displayUser && (
              <div className="flex items-center justify-between border-t border-border p-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded bg-primary text-[11px] font-bold text-white">
                    {getInitials(displayUser.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold">{displayUser.name}</p>
                    <p className="text-[10px] uppercase text-muted-foreground">
                      {displayUser.role.replace("_", " ")}
                    </p>
                  </div>
                </div>
                <button
                  aria-label="Đăng xuất"
                  className="grid size-8 cursor-pointer place-items-center rounded-lg border border-border text-muted-foreground hover:text-rose-400"
                  onClick={() => void signOut()}
                  type="button"
                >
                  <LogOut size={15} />
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      <CommandPalette
        items={paletteItems}
        onClose={() => setPaletteOpen(false)}
        open={paletteOpen}
      />

      {(securityOpen || Boolean(displayUser?.mustEnableTotp && !displayUser.totpEnabled)) && (
        <TotpSecurityModal
          onClose={() => setSecurityOpen(false)}
          onStatusChange={(enabled) => setTotpOverride(enabled)}
          required={Boolean(displayUser?.mustEnableTotp && !displayUser.totpEnabled)}
        />
      )}
    </div>
  );
}

function SidebarLink({
  href,
  label,
  title,
  icon: Icon,
  active,
  collapsed,
  badge = 0,
  badgeTone = "blue",
  onNavigate,
}: {
  href: string;
  label: string;
  title?: string;
  icon: LucideIcon;
  active: boolean;
  collapsed: boolean;
  badge?: number;
  badgeTone?: "blue" | "rose";
  onNavigate?: () => void;
}) {
  return (
    <Link
      className={`group relative flex h-9 items-center rounded-lg text-[13px] font-medium transition-colors ${
        collapsed ? "justify-center px-0" : "justify-between gap-2 px-2.5"
      } ${
        active
          ? "bg-[#2885f1]/16 text-foreground shadow-[inset_2px_0_0_#2885f1]"
          : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground"
      }`}
      href={href}
      onClick={onNavigate}
      title={collapsed ? (title ?? label) : undefined}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon className={active ? "shrink-0 text-[#59cbe8]" : "shrink-0 opacity-75"} size={16} />
        {!collapsed && <span className="truncate">{label}</span>}
      </span>
      {badge > 0 && !collapsed && (
        <span
          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
            badgeTone === "rose"
              ? "bg-rose-500/20 text-rose-300"
              : "bg-[#2885f1]/20 text-[#59cbe8]"
          }`}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
      {badge > 0 && collapsed && (
        <span
          className={`absolute right-1.5 top-1.5 size-2 rounded-full ${
            badgeTone === "rose" ? "bg-rose-500" : "bg-[#59cbe8]"
          }`}
        />
      )}
    </Link>
  );
}
