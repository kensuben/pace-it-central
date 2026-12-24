"use client";

import { Activity, Bell, Boxes, Briefcase, Bug, Building2, ChevronDown, CircleDollarSign, Crosshair, FileSignature, FileText, FlaskConical, Laptop, LayoutDashboard, Link2, ListChecks, LogOut, type LucideIcon, Map, Menu, Network, Plug, ScrollText, Search, Server, Settings, ShieldCheck, SlidersHorizontal, Ticket, Users, WandSparkles, Wrench, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";

interface NavItem { href: string; label: string; description: string; icon: LucideIcon; section?: string; exact?: boolean }
interface NavGroup { label: string; adminOnly?: boolean; items: readonly NavItem[] }
interface CurrentUser { name: string; role: string }

const navigation: readonly NavGroup[] = [
  { label: "SOC Monitor", items: [
    { href: "/soc", label: "Vigil Alert Flow", description: "Luồng cảnh báo và triage bằng AI", icon: Activity, exact: true },
    { href: "/soc/cases", label: "AI Cases & Approvals", description: "Vụ việc và phê duyệt hành động", icon: Briefcase },
    { href: "/soc/alerts", label: "Alert Queue", description: "Hàng đợi cảnh báo", icon: Bell },
    { href: "/soc/logs", label: "Event Explorer", description: "Tra cứu sự kiện", icon: Search },
    { href: "/soc/vulnerabilities", label: "Vulnerabilities", description: "Lỗ hổng trên thiết bị", icon: Bug },
    { href: "/soc/mitre", label: "MITRE ATT&CK", description: "Phân bố tactic và technique", icon: Crosshair },
    { href: "/soc/devices", label: "Device Links", description: "Liên kết thiết bị với Wazuh agent", icon: Link2 },
    { href: "/soc/rules", label: "Rules", description: "Quy tắc phát hiện và loại trừ", icon: ListChecks },
    { href: "/soc/reports", label: "Reports", description: "Báo cáo SOC", icon: FileText },
    { href: "/soc/tools", label: "Tools", description: "Công cụ điều tra", icon: Wrench },
  ]},
  { label: "Digital Twin", items: [
    { href: "/topology", label: "Floor Topology", description: "Thiết kế vật lý theo từng tầng", icon: Network, section: "Thiết kế" },
    { href: "/design-wizard", label: "Design Wizard", description: "Quy trình thiết kế từng bước", icon: WandSparkles, section: "Thiết kế" },
    { href: "/network-config", label: "LAG / VLAN / IP", description: "Cấu hình mạng logical", icon: SlidersHorizontal, section: "Thiết kế" },
    { href: "/validation", label: "Validation", description: "Kiểm tra lỗi và tính sẵn sàng", icon: ShieldCheck, section: "Thiết kế" },
    { href: "/inventory", label: "Inventory", description: "Thiết bị theo scenario và vị trí", icon: Boxes, section: "Tài sản" },
    { href: "/catalog", label: "Device Catalog", description: "Model, thông số và port profile", icon: Server, section: "Tài sản" },
    { href: "/costs", label: "Project Costs", description: "Chi phí thiết bị và tổng đầu tư", icon: CircleDollarSign, section: "Tài sản" },
    { href: "/drawings", label: "Drawings", description: "Bản vẽ, floor map và spatial editor", icon: Map, section: "Không gian" },
    { href: "/racks", label: "B2 Rack Designer", description: "Bố trí thiết bị trực quan theo rack unit", icon: Server, section: "Không gian" },
    { href: "/scenarios", label: "Scenario Lab", description: "Clone và mô phỏng sự cố", icon: FlaskConical, section: "Kịch bản" },
    { href: "/scenarios/compare", label: "Scenario Compare", description: "So sánh thiết bị, rủi ro và chi phí", icon: LayoutDashboard, section: "Kịch bản" },
  ]},
  { label: "IT Assets", items: [
    { href: "/assets", label: "Assets", description: "Tài sản CNTT", icon: Laptop, exact: true },
    { href: "/organization", label: "Organization", description: "Đơn vị, địa điểm và nhân sự", icon: Building2 },
    { href: "/assets/contracts", label: "Contracts", description: "Hợp đồng và bảo hành", icon: FileSignature },
    { href: "/tickets", label: "Tickets", description: "Yêu cầu và sự cố", icon: Ticket },
  ]},
  { label: "Admin", adminOnly: true, items: [
    { href: "/admin/users", label: "Users", description: "Tài khoản và phân quyền", icon: Users },
    { href: "/admin/settings", label: "Settings", description: "Cấu hình hệ thống", icon: Settings },
    { href: "/admin/integrations", label: "Integrations", description: "Wazuh, LLM, GLPI, Jira", icon: Plug },
    { href: "/admin/audit", label: "Audit Log", description: "Nhật ký thay đổi", icon: ScrollText },
  ]},
];

function matches(pathname: string, href: string) { return pathname === href || pathname.startsWith(`${href}/`); }
function itemMatches(pathname: string, item: NavItem) { return item.exact || item.href === "/scenarios" ? pathname === item.href : matches(pathname, item.href); }
function groupMatches(pathname: string, group: NavGroup) { return group.items.some((item) => matches(pathname, item.href)); }

function useCurrentUser() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (response) => (response.ok ? ((await response.json()) as { user: CurrentUser }).user : null))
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

function UserMenu({ user }: { user: CurrentUser }) {
  return <div className="flex items-center gap-3"><span className="min-w-0 text-right"><span className="block max-w-40 truncate text-sm font-bold text-foreground">{user.name}</span><span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{user.role.replace("_", " ")}</span></span><button aria-label="Đăng xuất" className="grid size-10 shrink-0 place-items-center rounded-xl border bg-card text-muted-foreground transition hover:border-primary/50 hover:text-primary" onClick={() => void signOut()} title="Đăng xuất" type="button"><LogOut size={17}/></button></div>;
}

function NavigationList({ group, pathname, onNavigate }: { group: NavGroup; pathname: string; onNavigate: () => void }) {
  return <div className="space-y-1">{group.items.map((item, index) => <Fragment key={item.href}>{item.section && item.section !== group.items[index - 1]?.section && <p className="px-3 pt-2 text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">{item.section}</p>}<NavigationItem item={item} active={itemMatches(pathname, item)} onNavigate={onNavigate}/></Fragment>)}</div>;
}

export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const user = useCurrentUser();
  const groups = navigation.filter((group) => !group.adminOnly || user?.role === "ADMIN");
  const [openDesktopMenu, setOpenDesktopMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMobileGroup, setOpenMobileGroup] = useState<string | null>(null);
  const desktopNavigationRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function closeDesktopMenu(event: PointerEvent) { if (!desktopNavigationRef.current?.contains(event.target as Node)) setOpenDesktopMenu(null); }
    function closeOnEscape(event: KeyboardEvent) { if (event.key === "Escape") { setOpenDesktopMenu(null); setMobileOpen(false); } }
    document.addEventListener("pointerdown", closeDesktopMenu);
    document.addEventListener("keydown", closeOnEscape);
    return () => { document.removeEventListener("pointerdown", closeDesktopMenu); document.removeEventListener("keydown", closeOnEscape); };
  }, []);
  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [mobileOpen]);

  return <div className="min-h-screen">
    <header className="sticky top-0 z-40 border-b border-white/8 bg-background/82 shadow-[0_1px_0_rgba(255,255,255,0.025)] backdrop-blur-2xl">
      <div className="mx-auto flex h-[4.5rem] max-w-[90rem] items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
        <Brand />
        <nav aria-label="Điều hướng chính" className="hidden items-center gap-1 xl:flex" ref={desktopNavigationRef}>
          <DesktopHomeLink pathname={pathname}/>
          {groups.map((group) => {
            const active = groupMatches(pathname, group);
            const open = openDesktopMenu === group.label;
            return <div className="relative" key={group.label}>
              <button aria-expanded={open} className={`flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold transition ${active ? "bg-primary/12 text-primary" : "text-muted-foreground hover:bg-white/5 hover:text-foreground"}`} onClick={() => setOpenDesktopMenu(open ? null : group.label)} type="button">{group.label}<ChevronDown className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} size={15}/></button>
              {open && <div className="absolute right-0 top-[calc(100%+0.65rem)] z-50 max-h-[calc(100vh-6rem)] w-[21rem] overflow-y-auto rounded-2xl border border-white/10 bg-popover/98 p-2 shadow-[0_24px_70px_rgba(0,0,0,0.5)] backdrop-blur-2xl"><p className="px-3 pb-2 pt-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">{group.label}</p><NavigationList group={group} pathname={pathname} onNavigate={() => setOpenDesktopMenu(null)}/></div>}
            </div>;
          })}
        </nav>
        {user && <div className="hidden xl:block"><UserMenu user={user}/></div>}
        <button aria-expanded={mobileOpen} aria-label="Mở menu điều hướng" className="grid size-11 shrink-0 place-items-center rounded-xl border bg-card text-foreground shadow-sm transition hover:border-primary/50 hover:text-primary xl:hidden" onClick={() => setMobileOpen(true)} type="button"><Menu size={21}/></button>
      </div>
    </header>

    {mobileOpen && <div className="fixed inset-0 z-[60] xl:hidden">
      <button aria-label="Đóng menu" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setMobileOpen(false)} type="button"/>
      <aside aria-label="Điều hướng mobile" className="absolute inset-y-0 right-0 flex w-[min(90vw,25rem)] flex-col border-l border-white/10 bg-background shadow-2xl">
        <div className="flex h-[4.5rem] items-center justify-between border-b px-5"><Brand compact/><button aria-label="Đóng menu điều hướng" className="grid size-10 place-items-center rounded-xl bg-secondary text-muted-foreground hover:text-foreground" onClick={() => setMobileOpen(false)} type="button"><X size={20}/></button></div>
        <nav className="flex-1 overflow-y-auto overscroll-contain p-4">
          <Link className={`mb-2 flex min-h-12 items-center gap-3 rounded-xl px-3.5 font-semibold ${pathname === "/" ? "bg-primary text-primary-foreground" : "hover:bg-secondary"}`} href="/" onClick={() => setMobileOpen(false)}><LayoutDashboard size={19}/>Tổng quan</Link>
          <div className="space-y-2">{groups.map((group) => {
            const active = groupMatches(pathname, group);
            const open = openMobileGroup === group.label || (openMobileGroup === null && active);
            return <section className="rounded-2xl border bg-card/55 p-1.5" key={group.label}><button aria-expanded={open} className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-sm font-bold ${active ? "text-primary" : ""}`} onClick={() => setOpenMobileGroup(open ? "" : group.label)} type="button"><span>{group.label}</span><ChevronDown className={`transition-transform ${open ? "rotate-180" : ""}`} size={16}/></button>{open && <div className="pb-1"><NavigationList group={group} pathname={pathname} onNavigate={() => setMobileOpen(false)}/></div>}</section>;
          })}</div>
        </nav>
        <div className="border-t p-5 text-xs leading-5 text-muted-foreground">{user ? <UserMenu user={user}/> : <><strong className="block text-foreground">PACE IT Central</strong>Management platform</>}</div>
      </aside>
    </div>}
    <main className="mx-auto w-full max-w-[90rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-10">{children}</main>
  </div>;
}

function Brand({ compact = false }: { compact?: boolean }) { return <Link className="group min-w-0 shrink-0" href="/"><span className="block truncate text-[10px] font-bold uppercase tracking-[0.25em] text-primary sm:text-xs">PACE IT Central</span><span className={`mt-1 block truncate font-bold tracking-tight ${compact ? "text-sm" : "text-base sm:text-lg"}`}>Management</span></Link>; }
function DesktopHomeLink({ pathname }: { pathname: string }) { return <Link className={`flex h-10 items-center rounded-xl px-4 text-sm font-bold transition ${pathname === "/" ? "bg-primary text-primary-foreground shadow-lg shadow-primary/15" : "text-muted-foreground hover:bg-white/5 hover:text-foreground"}`} href="/">Tổng quan</Link>; }
function NavigationItem({ item, active, onNavigate }: { item: NavItem; active: boolean; onNavigate?: () => void }) {
  const Icon = item.icon;
  return <Link className={`group flex min-h-[3.65rem] items-center gap-3 rounded-xl px-3 py-2.5 transition ${active ? "bg-primary/12 text-primary" : "hover:bg-secondary/80"}`} href={item.href} onClick={onNavigate}><span className={`grid size-9 shrink-0 place-items-center rounded-lg ${active ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground group-hover:text-primary"}`}><Icon size={17}/></span><span className="min-w-0"><span className="block text-sm font-bold">{item.label}</span><span className="mt-0.5 block text-xs leading-4 text-muted-foreground">{item.description}</span></span></Link>;
}
