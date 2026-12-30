import type { UserRole } from "@/generated/prisma/client";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const SELF_SERVICE_PATHS = new Set(["/api/auth/totp"]);

// Mutation allow-lists (deny by default). Values are the first path segments under /api.
const SOC_ANALYST_WRITES = [
  "soc/ai/analyze",
  "soc/ai/remediation",
  "soc/alerts",
  "soc/cases",
  "soc/approvals",
  "soc/logs",
  "soc/reports",
  "soc/tools",
  "tickets",
];

const IT_ENGINEER_WRITES = [
  // Digital Twin
  "buildings", "cable-routes", "catalog", "device-placements", "devices", "discovery", "drawing-pages", "drawings",
  "failure-simulations", "floor-maps", "floors", "inventory", "lags", "links", "network-config",
  "rack-design", "rack-placements", "racks", "risers", "scenarios", "spatial-zones", "subnets",
  "vendors", "vlan-memberships", "vlans",
  // ITAM / ITSM
  "assets", "organization", "people", "contracts", "licenses", "tickets", "itam",
  // Device links & AI remediation advisor
  "soc/ai/remediation", "soc/devices", "soc/device-links", "device-links",
];

const WRITES: Record<Exclude<UserRole, "ADMIN">, readonly string[]> = {
  SOC_ANALYST: SOC_ANALYST_WRITES,
  IT_ENGINEER: IT_ENGINEER_WRITES,
  VIEWER: [],
};

export function isAdminOnlyPath(pathname: string): boolean {
  return /^\/(api\/)?admin(\/|$)/i.test(pathname);
}

/** Coarse path/method policy. Route handlers still call `requireRole`. */
export function canAccess(role: UserRole, method: string, pathname: string): boolean {
  if (role === "ADMIN") return true;
  if (!Object.hasOwn(WRITES, role)) return false;
  if (SELF_SERVICE_PATHS.has(pathname)) return true;
  if (isAdminOnlyPath(pathname)) return false;
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  return WRITES[role].some(
    (segment) => pathname === `/api/${segment}` || pathname.startsWith(`/api/${segment}/`),
  );
}

/** ADMIN always passes. */
export function hasRole(role: UserRole, allowedRoles: readonly UserRole[]): boolean {
  return role === "ADMIN" || allowedRoles.includes(role);
}
