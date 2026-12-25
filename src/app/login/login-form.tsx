"use client";

import { useState } from "react";

const inputClass =
  "mt-1.5 h-11 w-full rounded-xl border border-white/10 bg-background px-3.5 text-sm outline-none transition focus:border-primary";

export function LoginForm({ redirectTo }: Readonly<{ redirectTo: string }>) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      });
      if (response.ok) {
        window.location.assign(redirectTo);
        return;
      }
      const body = (await response.json().catch(() => null)) as { errors?: { message?: string }[] } | null;
      setError(body?.errors?.[0]?.message ?? "Không thể đăng nhập. Vui lòng thử lại.");
    } catch {
      setError("Không thể kết nối máy chủ.");
    }
    setPending(false);
  }

  return (
    <form className="mt-6 space-y-4" method="post" onSubmit={submit}>
      <label className="block text-sm font-semibold">
        Tên đăng nhập hoặc email
        <input autoComplete="username" autoFocus className={inputClass} maxLength={254} name="username" required />
      </label>
      <label className="block text-sm font-semibold">
        Mật khẩu
        <input autoComplete="current-password" className={inputClass} maxLength={256} name="password" required type="password" />
      </label>
      {error && <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300" role="alert">{error}</p>}
      <button className="h-11 w-full rounded-xl bg-primary text-sm font-bold text-primary-foreground transition hover:opacity-90 disabled:opacity-60" disabled={pending} type="submit">
        {pending ? "Đang đăng nhập…" : "Đăng nhập"}
      </button>
    </form>
  );
}
