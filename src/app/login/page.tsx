import type { Metadata } from "next";

import { safeRedirectPath } from "@/lib/security";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Đăng nhập · PACE IT Central Management" };

export default async function LoginPage({
  searchParams,
}: Readonly<{ searchParams: Promise<{ redirect?: string | string[] }> }>) {
  const { redirect } = await searchParams;

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-card p-8 shadow-[0_24px_70px_rgba(0,0,0,0.5)]">
        <p className="text-xs font-bold uppercase tracking-[0.25em] text-primary">PACE IT Central</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">Đăng nhập</h1>
        <p className="mt-1 text-sm text-muted-foreground">SOC Monitor · Digital Twin · IT Assets</p>
        <LoginForm redirectTo={safeRedirectPath(redirect)} />
      </div>
    </main>
  );
}
