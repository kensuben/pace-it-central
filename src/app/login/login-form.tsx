"use client";

import { useState } from "react";

const inputClass =
  "mt-1.5 h-10 w-full rounded-lg border border-input bg-[#0c1522] px-3.5 text-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-[3px] focus:ring-ring/25";

export function LoginForm({ redirectTo }: Readonly<{ redirectTo: string }>) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [requiresTotp, setRequiresTotp] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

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
    </form>
  );
}
