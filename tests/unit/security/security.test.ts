import { describe, expect, it } from "vitest";

import {
  escapeHtml,
  isAllowedAgentIp,
  isBlockedIpAddress,
  isLoopbackIpv4,
  isPrivateIpv4,
  isSafeAdminServiceUrl,
  isSafePublicUrl,
  isValidAgentId,
  safeRedirectPath,
  sanitizeCsvCell,
} from "@/lib/security";

describe("isValidAgentId", () => {
  it("accepts numeric Wazuh IDs only", () => {
    expect(isValidAgentId("000")).toBe(true);
    expect(isValidAgentId("1024")).toBe(true);
    for (const value of ["", "../001", "001?x=1", "001,002", "abc", "123456789", 1]) {
      expect(isValidAgentId(value)).toBe(false);
    }
  });
});

describe("IP classification", () => {
  it.each([
    "0.0.0.1", "10.0.0.1", "100.64.0.1", "100.100.100.200", "127.0.0.1", "169.254.169.254",
    "172.16.0.1", "172.31.255.255", "192.168.1.1", "224.0.0.1", "::", "::1", "[::1]", "fc00::1",
    "fd12::1", "fe80::1%eth0", "::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:a9fe:a9fe",
    "64:ff9b::7f00:1", "2002:0a00:0001::", "not-an-ip", "1:::2",
  ])("blocks %s", (ip) => expect(isBlockedIpAddress(ip)).toBe(true));

  it.each(["8.8.8.8", "100.128.0.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "::ffff:808:808"])(
    "allows %s",
    (ip) => expect(isBlockedIpAddress(ip)).toBe(false),
  );

  it("separates private, loopback and agent addresses", () => {
    expect(isPrivateIpv4("192.168.0.5")).toBe(true);
    expect(isPrivateIpv4("127.0.0.1")).toBe(false);
    expect(isLoopbackIpv4("127.8.8.8")).toBe(true);
    expect(isAllowedAgentIp("10.1.2.3")).toBe(true);
    for (const ip of ["8.8.8.8", "169.254.169.254", "100.100.100.200", "10.0.0.1.evil.test"]) {
      expect(isAllowedAgentIp(ip)).toBe(false);
    }
  });
});

describe("URL safety", () => {
  it("rejects internal destinations for public URLs", () => {
    expect(isSafePublicUrl("https://hooks.example.com/x")).toBe(true);
    for (const url of [
      "http://localhost/", "http://localhost./", "http://127.1/", "http://2130706433/", "http://0x7f.0.0.1/",
      "http://[::ffff:127.0.0.1]/", "http://10.0.0.1/", "http://intranet/", "http://nas.local/",
      "https://user:pw@example.com/", "file:///etc/passwd", "nonsense",
    ]) {
      expect(isSafePublicUrl(url), url).toBe(false);
    }
  });

  it("allows internal admin services but never metadata or credentials", () => {
    for (const url of ["https://10.0.0.5:55000", "http://localhost:11434", "http://glpi:8080", "http://[fd12::5]/"]) {
      expect(isSafeAdminServiceUrl(url), url).toBe(true);
    }
    for (const url of [
      "http://169.254.169.254/", "http://100.100.100.200/", "http://[::ffff:169.254.169.254]/",
      "http://[64:ff9b::a9fe:a9fe]/", "http://[fe80::1]/", "http://[fd00:ec2::254]/",
      "http://metadata.google.internal./", "http://admin:pw@10.0.0.5/", "ftp://10.0.0.5/",
    ]) {
      expect(isSafeAdminServiceUrl(url), url).toBe(false);
    }
  });
});

describe("safeRedirectPath", () => {
  it("keeps same-origin paths", () => {
    expect(safeRedirectPath("/soc/cases?id=1#top")).toBe("/soc/cases?id=1#top");
  });

  it.each([
    "https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "/a/..//evil.test",
    "javascript:alert(1)", "/login", "/api/auth/logout", "", undefined, ["/a"],
  ])("falls back for %j", (value) => expect(safeRedirectPath(value)).toBe("/"));
});

describe("output encoding", () => {
  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(escapeHtml(null)).toBe("");
  });

  it("neutralises formulas and quotes CSV cells", () => {
    for (const prefix of ["=", "+", "-", "@", "\t", "\r"]) {
      expect(sanitizeCsvCell(`${prefix}cmd`)).toBe(`"'${prefix}cmd"`);
    }
    expect(sanitizeCsvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(sanitizeCsvCell("plain")).toBe("plain");
    expect(sanitizeCsvCell(-5)).toBe("-5");
    expect(sanitizeCsvCell(undefined)).toBe("");
  });
});
