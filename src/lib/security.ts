// Pure, dependency-free security helpers. Safe to import from client components.

const AGENT_ID_PATTERN = /^\d{1,8}$/;
const METADATA_HOSTNAMES = new Set(["metadata", "metadata.google.internal", "instance-data"]);

export function isValidAgentId(agentId: unknown): agentId is string {
  return typeof agentId === "string" && AGENT_ID_PATTERN.test(agentId);
}

/** Strict dotted-quad parser: no octal, hex, shorthand or leading zeros. */
function parseIpv4(value: string): number[] | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  if (!parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part))) return null;
  const octets = parts.map(Number);
  return octets.every((octet) => octet <= 255) ? octets : null;
}

/** Expands an IPv6 literal (optionally bracketed or zoned) into eight 16-bit groups. */
function parseIpv6(value: string): number[] | null {
  let text = value.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const v4 = parseIpv4(dotted[2]);
    if (!v4) return null;
    text = `${dotted[1]}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => Number.parseInt(group, 16));
}

function embeddedIpv4(high: number, low: number): string {
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

export function isLoopbackIpv4(ip: string): boolean {
  return parseIpv4(ip)?.[0] === 127;
}

/** RFC1918 private ranges only. */
export function isPrivateIpv4(ip: string): boolean {
  const octets = parseIpv4(ip);
  if (!octets) return false;
  const [a, b] = octets;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isBlockedIpv4([a, b, c]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT, includes 100.100.0.0/16
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast and reserved
  );
}

/** True for any address that must not be reached by user-supplied URLs. Fails closed. */
export function isBlockedIpAddress(ip: string): boolean {
  const v4 = parseIpv4(ip);
  if (v4) return isBlockedIpv4(v4);
  const g = parseIpv6(ip);
  if (!g) return true;
  const zeroPrefix = g.slice(0, 5).every((group) => group === 0);
  // ::, ::1, IPv4-compatible (::a.b.c.d) and IPv4-translated forms.
  if (zeroPrefix && g[5] === 0) return true;
  // IPv4-mapped, in either dotted or hex form.
  if (zeroPrefix && g[5] === 0xffff) return isBlockedIpAddress(embeddedIpv4(g[6], g[7]));
  if (g.slice(0, 4).every((group) => group === 0) && g[4] === 0xffff) return true;
  if (g[0] === 0x64 && g[1] === 0xff9b) return isBlockedIpAddress(embeddedIpv4(g[6], g[7])); // NAT64
  if (g[0] === 0x2002) return isBlockedIpAddress(embeddedIpv4(g[1], g[2])); // 6to4
  return (
    (g[0] & 0xfe00) === 0xfc00 || // fc00::/7
    (g[0] & 0xff80) === 0xfe80 || // link-local and deprecated site-local
    (g[0] & 0xff00) === 0xff00 // multicast
  );
}

/** Monitoring agents live on the LAN: only RFC1918 or loopback IPv4 literals. */
export function isAllowedAgentIp(ip: string): boolean {
  return isPrivateIpv4(ip) || isLoopbackIpv4(ip);
}

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password || !url.hostname) return null;
    return url;
  } catch {
    return null;
  }
}

function normalizedHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
}

function isIpLiteral(host: string): boolean {
  return host.includes(":") || parseIpv4(host) !== null;
}

/**
 * For user-configured external destinations (webhooks, web analyzer).
 * This is a syntactic check: it does not resolve DNS, so callers must also use
 * `redirect: "manual"` and, where rebinding matters, check resolved addresses
 * with `isBlockedIpAddress`.
 */
export function isSafePublicUrl(value: string): boolean {
  const url = parseHttpUrl(value);
  if (!url) return false;
  const host = normalizedHost(url);
  if (isIpLiteral(host)) return !isBlockedIpAddress(host);
  if (!host.includes(".")) return false;
  return !/(^|\.)(localhost|local|internal|lan|home\.arpa)$/.test(host);
}

/** For ADMIN-configured on-prem services: private hosts are allowed, cloud metadata is not. */
export function isSafeAdminServiceUrl(value: string): boolean {
  const url = parseHttpUrl(value);
  if (!url) return false;
  const host = normalizedHost(url);
  if (METADATA_HOSTNAMES.has(host)) return false;
  if (!isIpLiteral(host)) return true;

  const isMetadataIpv4 = (ip: number[]) =>
    ip[0] === 0 || (ip[0] === 169 && ip[1] === 254) || (ip[0] === 100 && ip[1] === 100);
  const v4 = parseIpv4(host);
  if (v4) return !isMetadataIpv4(v4);
  const g = parseIpv6(host);
  if (!g) return false;
  if ((g[0] & 0xffc0) === 0xfe80) return false;
  if (g[0] === 0xfd00 && g[1] === 0x0ec2) return false; // AWS IMDS over IPv6
  if (g.every((group) => group === 0)) return false;
  const mapped = g.slice(0, 5).every((group) => group === 0) && (g[5] === 0xffff || g[5] === 0);
  const translated = g[0] === 0x64 && g[1] === 0xff9b;
  if ((mapped && g[6] !== 0) || translated) {
    return !isMetadataIpv4(parseIpv4(embeddedIpv4(g[6], g[7]))!);
  }
  return true;
}

/** Returns a same-origin relative path, or the fallback. Prevents open redirects. */
export function safeRedirectPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return fallback;
  // Backslashes and control characters are normalised by browsers into "//host".
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  const base = "http://redirect.invalid";
  const url = new URL(value, base);
  if (url.origin !== base || url.pathname.startsWith("//")) return fallback;
  if (url.pathname === "/login" || url.pathname.startsWith("/api/")) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Neutralises spreadsheet formula injection and applies RFC 4180 quoting. */
export function sanitizeCsvCell(value: unknown): string {
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  let text = String(value ?? "");
  const dangerous = /^[=+\-@\t\r]/.test(text);
  if (dangerous) text = `'${text}`;
  return dangerous || /[",;\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
