import type { NextConfig } from "next";

const isDevelopment = process.env.NODE_ENV === "development";

// Next.js emits inline bootstrap scripts; 'unsafe-eval' is only needed by dev tooling.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDevelopment ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDevelopment ? " ws:" : ""}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Local development is normally opened via 127.0.0.1 while Next binds to
  // 0.0.0.0. Allow the loopback origin so the dev-only HMR WebSocket upgrade
  // is not rejected by Next's cross-origin protection.
  allowedDevOrigins: ["127.0.0.1"],
  // Next 16.3's CLI checker can emit non-JSON output before `--showConfig`
  // under the managed Node runtime. TypeScript 6 still exposes the compiler API.
  experimental: {
    useTypeScriptCli: false,
    // Proxy buffers request bodies (10MB by default) and silently truncates larger ones.
    // Keep above the 50MB drawing upload limit plus multipart overhead.
    proxyClientMaxBodySize: "52mb",
  },
  serverExternalPackages: ["nodemailer"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
