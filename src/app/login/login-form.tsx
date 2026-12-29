"use client";

import { useEffect, useState } from "react";

const inputClass =
  "mt-1.5 h-10 w-full rounded-lg border border-input bg-[#0c1522] px-3.5 text-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-[3px] focus:ring-ring/25";

const SSO_ERROR_MESSAGES: Record<string, string> = {
  sso_disabled: "Đăng nhập SSO chưa được bật trên hệ thống.",
  idp_unreachable: "Không thể kết nối tới nhà cung cấp SSO.",
  idp_denied: "Yêu cầu đăng nhập SSO đã bị hủy hoặc từ chối.",
  invalid_state: "Phiên đăng nhập SSO không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.",
  token_exchange_failed: "Trao đổi mã xác thực SSO thất bại.",
  missing_id_token: "Nhà cung cấp SSO không trả về ID token.",
  jwks_failed: "Không thể tải khóa xác minh từ nhà cung cấp SSO.",
  domain_not_allowed: "Tên miền email của bạn không được phép đăng nhập SSO.",
  account_not_found: "Tài khoản SSO chưa được tạo trên PACE IT Central. Liên hệ quản trị viên.",
  account_disabled: "Tài khoản này đang bị vô hiệu hóa.",
  verification_failed: "Không thể xác minh danh tính SSO.",
};

export function LoginForm({
  redirectTo,
  ssoError,
}: Readonly<{ redirectTo: string; ssoError?: string }>) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [requiresTotp, setRequiresTotp] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [sso, setSso] = useState<{ enabled: boolean; providerName: string | null }>({
    enabled: false,
    providerName: null,
  });
  const [error, setError] = useState<string | null>(
    ssoError ? (SSO_ERROR_MESSAGES[ssoError] ?? "Đăng nhập SSO thất bại.") : null,
  );
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/oidc/status", { cache: "no-store", signal: controller.signal })
      .then(async (response) =>
        response.ok
          ? ((await response.json()) as { enabled: boolean; providerName: string | null })
          : null,
      )
      .then((data) => {
        if (data?.enabled) setSso(data);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          password,
          ...(requiresTotp ? { totpCode } : {}),
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        authenticated?: boolean;
        requiresTotp?: boolean;
        errors?: { message?: string }[];
      } | null;

      if (response.ok) {
        if (body?.requiresTotp && !body.authenticated) {
          setRequiresTotp(true);
          setPending(false);
          return;
        }
        window.location.assign(redirectTo);
        return;
      }

      setError(
        body?.errors?.[0]?.message ?? "Không thể đăng nhập. Vui lòng thử lại.",
      );
    } catch {
      setError("Không thể kết nối máy chủ.");
    }
    setPending(false);
  }

  return (
    <form className="mt-6 space-y-4" method="post" onSubmit={submit}>
      {!requiresTotp ? (
        <>
          <label className="block text-sm font-medium text-foreground">
            Tên đăng nhập hoặc email
            <input
              autoComplete="username"
              autoFocus
              className={inputClass}
              maxLength={254}
              name="username"
              onChange={(event) => setUsername(event.target.value)}
              required
              value={username}
            />
          </label>
          <label className="block text-sm font-medium text-foreground">
            Mật khẩu
            <input
              autoComplete="current-password"
              className={inputClass}
              maxLength={256}
              name="password"
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>
        </>
      ) : (
        <div className="space-y-3">
          <p className="rounded-lg border border-[#2885f1]/35 bg-[#2885f1]/10 px-3.5 py-2.5 text-sm text-[#cfe6ff]">
            Tài khoản đã bật xác thực 2 bước. Nhập mã 6 số từ ứng dụng
            Authenticator cho <strong>{username}</strong>.
          </p>
          <label className="block text-sm font-medium text-foreground">
            Mã xác thực 2FA (6 chữ số)
            <input
              autoComplete="one-time-code"
              autoFocus
              className={`${inputClass} text-center font-mono text-lg tracking-[0.35em]`}
              inputMode="numeric"
              maxLength={6}
              name="totpCode"
              onChange={(event) =>
                setTotpCode(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              pattern="[0-9]{6}"
              placeholder="000000"
              required
              value={totpCode}
            />
          </label>
        </div>
      )}

      {error && (
        <p
          className="rounded-lg border border-rose-400/35 bg-rose-500/12 px-3.5 py-2.5 text-sm text-rose-300"
          role="alert"
        >
          {error}
        </p>
      )}

      <button
        className="h-10 w-full cursor-pointer rounded-lg bg-primary text-sm font-semibold text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-colors hover:bg-[#3a93f5] disabled:cursor-not-allowed disabled:opacity-60"
        disabled={pending}
        type="submit"
      >
        {pending
          ? requiresTotp
            ? "Đang xác thực…"
            : "Đang đăng nhập…"
          : requiresTotp
            ? "Xác nhận & Đăng nhập"
            : "Đăng nhập"}
      </button>

      {requiresTotp && (
        <button
          className="h-9 w-full cursor-pointer rounded-lg border border-border text-sm text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          onClick={() => {
            setRequiresTotp(false);
            setTotpCode("");
            setError(null);
          }}
          type="button"
        >
          Quay lại đăng nhập
        </button>
      )}

      {!requiresTotp && sso.enabled && (
        <div className="pt-2">
          <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            <span>hoặc</span>
            <span className="h-px flex-1 bg-border" />
          </div>
          <a
            className="flex h-10 w-full items-center justify-center rounded-lg border border-[#2885f1]/45 bg-[#2885f1]/10 px-4 text-sm font-semibold text-[#59cbe8] transition-colors hover:bg-[#2885f1]/20"
            href={`/api/auth/oidc/start?redirect=${encodeURIComponent(redirectTo)}`}
          >
            Đăng nhập bằng SSO ({sso.providerName ?? "OIDC"})
          </a>
        </div>
      )}
    </form>
  );
}
