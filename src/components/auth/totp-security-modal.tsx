"use client";

import { Check, Copy, ShieldCheck, ShieldOff, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";

interface TotpStatus {
  enabled: boolean;
  enabledAt: string | null;
}

interface TotpSetup {
  secret: string;
  formattedSecret: string;
  otpauthUri: string;
  qrSvg: string;
}

interface TotpSecurityModalProps {
  onClose: () => void;
  onStatusChange?: (enabled: boolean) => void;
  /** When true, modal cannot be dismissed until 2FA is enabled or the user signs out. */
  required?: boolean;
}

export function TotpSecurityModal({
  onClose,
  onStatusChange,
  required = false,
}: Readonly<TotpSecurityModalProps>) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<TotpStatus>({ enabled: false, enabledAt: null });
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/totp", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as {
          data?: TotpStatus;
          errors?: { message?: string }[];
        } | null;
        if (!response.ok || !body?.data) {
          throw new Error(body?.errors?.[0]?.message ?? "Không thể tải trạng thái 2FA.");
        }
        setStatus(body.data);
      })
      .catch((cause) => {
        if ((cause as { name?: string }).name !== "AbortError") {
          setError(cause instanceof Error ? cause.message : "Không thể tải trạng thái 2FA.");
        }
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, []);

  async function startSetup() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/auth/totp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setup" }),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: TotpSetup;
        errors?: { message?: string }[];
      } | null;
      if (!response.ok || !body?.data) {
        throw new Error(body?.errors?.[0]?.message ?? "Không thể khởi tạo 2FA.");
      }
      setSetup(body.data);
      setCode("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể khởi tạo 2FA.");
    } finally {
      setBusy(false);
    }
  }

  async function enableTotp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/auth/totp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enable", code }),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: TotpStatus;
        errors?: { message?: string }[];
      } | null;
      if (!response.ok || !body?.data) {
        throw new Error(body?.errors?.[0]?.message ?? "Mã xác thực không hợp lệ.");
      }
      setStatus(body.data);
      setSetup(null);
      setCode("");
      setMessage("Đã bật xác thực 2 bước (TOTP) cho tài khoản của bạn.");
      onStatusChange?.(true);
      if (required) {
        window.location.reload();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể kích hoạt 2FA.");
    } finally {
      setBusy(false);
    }
  }

  async function disableTotp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/auth/totp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disable", password, code }),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: { enabled: boolean };
        errors?: { message?: string }[];
      } | null;
      if (!response.ok || !body?.data) {
        throw new Error(body?.errors?.[0]?.message ?? "Không thể tắt 2FA.");
      }
      setStatus({ enabled: false, enabledAt: null });
      setPassword("");
      setCode("");
      setMessage("Đã tắt xác thực 2 bước.");
      onStatusChange?.(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể tắt 2FA.");
    } finally {
      setBusy(false);
    }
  }

  async function copySecret() {
    if (!setup) return;
    await navigator.clipboard.writeText(setup.secret).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  async function signOut() {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.push("/login");
      router.refresh();
    }
  }

  const qrDataUri = setup
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qrSvg)}`
    : null;

  return (
    <div
      aria-labelledby="totp-modal-title"
      aria-modal="true"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
    >
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span
              className={`grid size-9 place-items-center rounded-lg border ${
                status.enabled
                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                  : "border-[#2885f1]/35 bg-[#2885f1]/15 text-[#59cbe8]"
              }`}
            >
              {status.enabled ? <ShieldCheck size={18} /> : <ShieldOff size={18} />}
            </span>
            <div>
              <h2 className="text-lg font-semibold text-foreground" id="totp-modal-title">
                Bảo mật tài khoản (2FA)
              </h2>
              <p className="text-xs text-muted-foreground">
                Xác thực 2 bước chuẩn RFC 6238 (TOTP)
              </p>
            </div>
          </div>
          {!required && (
            <button
              aria-label="Đóng"
              className="grid size-8 cursor-pointer place-items-center rounded-lg border border-border text-muted-foreground hover:text-foreground"
              onClick={onClose}
              type="button"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="mt-5 space-y-4">
          {required && !status.enabled && (
            <p
              className="rounded-lg border border-amber-400/35 bg-amber-500/12 px-3 py-2 text-xs text-amber-200"
              role="alert"
            >
              Tài khoản Quản trị / SOC Analyst bắt buộc bật xác thực 2 bước (2FA) trước khi tiếp tục
              sử dụng hệ thống.
            </p>
          )}
          {error && (
            <p
              className="rounded-lg border border-rose-400/35 bg-rose-500/12 px-3 py-2 text-sm text-rose-300"
              role="alert"
            >
              {error}
            </p>
          )}
          {message && (
            <p
              className="rounded-lg border border-emerald-400/35 bg-emerald-500/12 px-3 py-2 text-sm text-emerald-300"
              role="status"
            >
              {message}
            </p>
          )}

          {loading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Đang tải…</p>
          ) : status.enabled ? (
            <form className="space-y-4" onSubmit={disableTotp}>
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">
                <strong className="block">2FA đang được bật</strong>
                {status.enabledAt && (
                  <span className="mt-0.5 block text-xs text-emerald-200/80">
                    Kích hoạt lúc: {new Date(status.enabledAt).toLocaleString()}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Để tắt 2FA, hãy nhập mật khẩu hiện tại và mã 6 số từ ứng dụng Authenticator.
              </p>
              <label className="block text-sm font-medium text-foreground">
                Mật khẩu hiện tại
                <input
                  autoComplete="current-password"
                  className="mt-1.5 h-10 w-full rounded-lg border border-input bg-[#0c1522] px-3 text-sm"
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  type="password"
                  value={password}
                />
              </label>
              <label className="block text-sm font-medium text-foreground">
                Mã xác thực 6 số
                <input
                  autoComplete="one-time-code"
                  className="mt-1.5 h-10 w-full rounded-lg border border-input bg-[#0c1522] px-3 text-center font-mono tracking-[0.3em]"
                  inputMode="numeric"
                  maxLength={6}
                  onChange={(event) =>
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  pattern="[0-9]{6}"
                  placeholder="000000"
                  required
                  value={code}
                />
              </label>
              <div className="flex justify-end gap-2">
                <Button onClick={onClose} type="button" variant="outline">
                  Đóng
                </Button>
                <Button disabled={busy} type="submit" variant="destructive">
                  {busy ? "Đang xử lý…" : "Tắt 2FA"}
                </Button>
              </div>
            </form>
          ) : setup ? (
            <form className="space-y-4" onSubmit={enableTotp}>
              <p className="text-sm text-muted-foreground">
                Quét mã QR bằng Google Authenticator, Microsoft Authenticator hoặc Bitwarden, sau
                đó nhập mã 6 số để xác nhận.
              </p>
              {qrDataUri && (
                <div className="flex justify-center">
                  <div className="rounded-xl border border-border bg-white p-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      alt="Mã QR thiết lập xác thực 2 bước"
                      height={196}
                      src={qrDataUri}
                      width={196}
                    />
                  </div>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-[#0c1522] px-3 py-2">
                <code className="truncate font-mono text-xs text-[#59cbe8]">
                  {setup.formattedSecret}
                </code>
                <button
                  aria-label="Sao chép khóa bí mật"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"
                  onClick={() => void copySecret()}
                  type="button"
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  {copied ? "Đã copy" : "Copy"}
                </button>
              </div>
              <label className="block text-sm font-medium text-foreground">
                Mã xác nhận 6 số
                <input
                  autoComplete="one-time-code"
                  autoFocus
                  className="mt-1.5 h-10 w-full rounded-lg border border-input bg-[#0c1522] px-3 text-center font-mono text-lg tracking-[0.35em]"
                  inputMode="numeric"
                  maxLength={6}
                  onChange={(event) =>
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  pattern="[0-9]{6}"
                  placeholder="000000"
                  required
                  value={code}
                />
              </label>
              <div className="flex justify-end gap-2">
                <Button onClick={() => setSetup(null)} type="button" variant="outline">
                  Hủy
                </Button>
                <Button disabled={busy} type="submit">
                  {busy ? "Đang xác nhận…" : "Kích hoạt 2FA"}
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Tài khoản chưa bật xác thực 2 bước. Bật TOTP để yêu cầu mã 6 số mỗi khi đăng nhập
                (khuyên dùng cho tài khoản Quản trị và SOC Analyst).
              </p>
              <div className="flex justify-end gap-2">
                {required ? (
                  <Button disabled={busy} onClick={() => void signOut()} type="button" variant="outline">
                    Đăng xuất
                  </Button>
                ) : (
                  <Button onClick={onClose} type="button" variant="outline">
                    Đóng
                  </Button>
                )}
                <Button disabled={busy} onClick={() => void startSetup()} type="button">
                  {busy ? "Đang khởi tạo…" : "Thiết lập 2FA"}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
