import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { TLSSocket } from "node:tls";

import { load } from "cheerio";

import { isBlockedIpAddress, isSafePublicUrl } from "@/lib/security";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 8000;

export class WebAnalyzerError extends Error {
  constructor(
    public readonly code: "BLOCKED_TARGET" | "FETCH_FAILED",
    message: string,
  ) {
    super(message);
    this.name = "WebAnalyzerError";
  }
}

export interface PublicResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
  truncated: boolean;
  ip: string;
  certificate: { issuer: string; validTo: string } | null;
}

export async function resolvePublicAddress(url: string): Promise<{ address: string; family: number }> {
  if (!isSafePublicUrl(url)) throw new WebAnalyzerError("BLOCKED_TARGET", "Only public HTTP(S) URLs are allowed.");
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  let addresses: { address: string; family: number }[];
  try {
    addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  } catch {
    throw new WebAnalyzerError("FETCH_FAILED", "The host name could not be resolved.");
  }
  if (addresses.length === 0 || addresses.some((a) => isBlockedIpAddress(a.address))) {
    throw new WebAnalyzerError("BLOCKED_TARGET", "The target resolves to a private or reserved address.");
  }
  return addresses[0];
}

/** Connects to the validated address only (no DNS rebinding) and never follows redirects. */
export async function safePublicFetch(url: string, method: "GET" | "HEAD" = "GET"): Promise<PublicResponse> {
  const target = await resolvePublicAddress(url);
  const pinned: LookupFunction = (_host, options, callback) => {
    if (options.all) callback(null, [target]);
    else callback(null, target.address, target.family);
  };
  const send = url.startsWith("https:") ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      url,
      {
        method,
        lookup: pinned,
        agent: false,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "User-Agent": "PACE-SOC-WebAnalyzer/1.0", "Accept-Encoding": "identity" },
      },
      (res) => {
        const socket = res.socket as Partial<TLSSocket>;
        const cert = socket.getPeerCertificate?.();
        const chunks: Buffer[] = [];
        let size = 0;
        const done = (truncated: boolean) =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
            truncated,
            ip: target.address,
            certificate: cert?.valid_to
              ? { issuer: String(cert.issuer?.O ?? cert.issuer?.CN ?? ""), validTo: cert.valid_to }
              : null,
          });
        res.on("data", (chunk: Buffer) => {
          const room = MAX_BODY_BYTES - size;
          chunks.push(chunk.subarray(0, room));
          size += Math.min(chunk.length, room);
          if (chunk.length > room) {
            done(true);
            req.destroy();
          }
        });
        res.on("end", () => done(false));
        res.on("error", reject);
      },
    );
    req.on("error", (error: NodeJS.ErrnoException) =>
      reject(new WebAnalyzerError("FETCH_FAILED", `Request failed (${error.code ?? error.name}).`)),
    );
    req.end();
  });
}

export interface Finding {
  status: "pass" | "fail" | "warning" | "info";
  message: string;
  details?: string;
  score?: number;
  remediation?: string;
}

const HEADER_CHECKS = [
  [
    "HSTS",
    "strict-transport-security",
    "fail",
    20,
    'add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;',
  ],
  [
    "CSP",
    "content-security-policy",
    "warning",
    15,
    "add_header Content-Security-Policy \"default-src 'self'; object-src 'none';\" always;",
  ],
  ["X-Frame", "x-frame-options", "fail", 10, 'add_header X-Frame-Options "SAMEORIGIN" always;'],
] as const;

export function analyzeHeaders(headers: IncomingHttpHeaders): Record<string, Finding> {
  const results: Record<string, Finding> = {};
  for (const [key, header, status, score, remediation] of HEADER_CHECKS) {
    const value = headers[header];
    results[key] = value
      ? { status: "pass", message: `${header} is set.`, details: String(value), score: 0 }
      : { status, message: `${header} header is missing.`, score, remediation };
  }
  if (headers.server)
    results.Server = { status: "info", message: `Server banner exposed: ${headers.server}`, score: 5 };
  return results;
}

export function analyzeCookies(headers: IncomingHttpHeaders): Finding[] {
  return (headers["set-cookie"] ?? []).map((cookie) => {
    const [pair, ...attributes] = cookie.split(";");
    const flags = new Set(attributes.map((a) => a.split("=")[0].trim().toLowerCase()));
    const missing = ["Secure", "HttpOnly", "SameSite"].filter((flag) => !flags.has(flag.toLowerCase()));
    const name = pair.split("=")[0].trim();
    return missing.length
      ? { status: "warning", message: `Cookie '${name}' is missing: ${missing.join(", ")}`, score: 5 * missing.length }
      : { status: "pass", message: `Cookie '${name}' is secure.` };
  });
}

const LIBRARIES: [RegExp, "fail" | "warning", string][] = [
  [/jquery[-/@]1\./i, "fail", "jQuery 1.x (CVE-2020-11022, XSS)"],
  [/bootstrap[-/@]3\./i, "warning", "Bootstrap 3 (end of life)"],
  [/angular(js)?[-/@]1\.[0-7]\./i, "fail", "AngularJS below 1.8 (XSS)"],
];

export function analyzeContentHtml(html: string, headers: IncomingHttpHeaders) {
  const $ = load(html);
  const scripts = $("script[src]")
    .toArray()
    .map((el) => $(el).attr("src") ?? "");
  const supplyChain: Finding[] = scripts.flatMap((src) =>
    LIBRARIES.filter(([pattern]) => pattern.test(src)).map(([, status, label]) => ({
      status,
      message: `Outdated library: ${label}`,
      details: src,
    })),
  );
  const tech: Finding[] = [];
  const generator = $('meta[name="generator"]').attr("content");
  if (generator) tech.push({ status: "info", message: `Generator: ${generator}` });
  if (scripts.some((src) => src.includes("/_next/"))) tech.push({ status: "info", message: "Framework: Next.js" });
  if (headers.server) tech.push({ status: "info", message: `Web server: ${headers.server}` });
  if (headers["x-powered-by"]) tech.push({ status: "info", message: `Backend: ${String(headers["x-powered-by"])}` });
  return { tech, supplyChain };
}

const PROBE_PATHS = [
  "/admin",
  "/login",
  "/dashboard",
  "/.env",
  "/config.php",
  "/backup",
  "/.git/config",
  "/api",
  "/swagger.json",
];

export async function analyzeWebsite(input: string, deep = false) {
  const url = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  const started = Date.now();
  const main = await safePublicFetch(url);
  const duration = Date.now() - started;
  const headers = analyzeHeaders(main.headers);
  const cookies = analyzeCookies(main.headers);
  const { tech, supplyChain } = analyzeContentHtml(main.body, main.headers);

  let robots: Finding;
  try {
    const res = await safePublicFetch(new URL("/robots.txt", url).toString());
    const rules = res.body.split("\n").filter((l) => /^\s*disallow:/i.test(l));
    robots =
      res.status === 200
        ? {
            status: "info",
            message: `robots.txt has ${rules.length} disallow rules.`,
            details: rules.slice(0, 5).join("\n"),
          }
        : { status: "info", message: "No robots.txt found." };
  } catch {
    robots = { status: "info", message: "robots.txt could not be fetched." };
  }

  const ssl: Finding = !url.startsWith("https:")
    ? { status: "warning", message: "Not using HTTPS.", score: 50 }
    : {
        status: "pass",
        message: "TLS certificate verified.",
        details: main.certificate ? `${main.certificate.issuer}, valid to ${main.certificate.validTo}` : undefined,
      };

  const content: Finding[] = [];
  if (deep) {
    await Promise.all(
      PROBE_PATHS.map(async (path) => {
        try {
          const target = new URL(path, url).toString();
          const { status } = await safePublicFetch(target, "HEAD");
          if (![200, 401, 403].includes(status)) return;
          const sensitive = status === 200 && /\.env|\.git/.test(path);
          content.push({
            status: sensitive ? "fail" : "info",
            message: `Found ${path} (HTTP ${status})`,
            details: target,
          });
        } catch {
          // Unreachable probe paths are not findings.
        }
      }),
    );
  }

  const deductions = [...Object.values(headers), ...cookies, ssl].reduce((sum, f) => sum + (f.score ?? 0), 0);
  const penalty =
    content.filter((f) => f.status === "fail").length * 15 +
    supplyChain.reduce((sum, f) => sum + (f.status === "fail" ? 20 : 10), 0);
  return {
    general: {
      url,
      status: main.status,
      durationMs: duration,
      size: main.body.length,
      truncated: main.truncated,
      ip: main.ip,
    },
    headers,
    cookies,
    tech,
    robots,
    ssl,
    supplyChain,
    content,
    riskScore: Math.max(0, 100 - deductions - penalty),
  };
}
