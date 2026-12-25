"use client";

import { useState } from "react";

const inputClass =
  "mt-1.5 h-10 w-full rounded-lg border border-input bg-[#0c1522] px-3.5 text-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-[3px] focus:ring-ring/25";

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
        body: JSON.stringify({
          username: form.get("username"),
          password: form.get("password"),
        }),
      });
      if (response.ok) {
        window.location.assign(redirectTo);
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        errors?: { message?: string }[];
      } | null;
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
      <label className="block text-sm font-medium text-foreground">
        Tên đăng nhập hoặc email
        <input
          autoComplete="username"
          autoFocus
          className={inputClass}
          maxLength={254}
          name="username"
          required
        />
      </label>
      <label className="block text-sm font-medium text-foreground">
        Mật khẩu
        <input
          autoComplete="current-password"
          className={inputClass}
          maxLength={256}
          name="password"
          required
          type="password"
        />
      </label>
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
        {pending ? "Đang đăng nhập…" : "Đăng nhập"}
      </button>
    </form>
  );
}
