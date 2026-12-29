import type { Metadata } from "next";
import { Barlow, JetBrains_Mono, Noto_Sans } from "next/font/google";

import { ToastProvider } from "@/components/layout/toast-provider";

import "./globals.css";

const barlow = Barlow({
  subsets: ["latin", "vietnamese"],
  weight: ["500", "600", "700"],
  variable: "--font-barlow",
  display: "swap",
});

const notoSans = Noto_Sans({
  subsets: ["latin", "vietnamese"],
  variable: "--font-noto-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "PACE IT Central Management",
  description: "SOC monitoring, network digital twin and IT asset management for PACE",
  icons: { icon: "/favicon.ico" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      className={`${barlow.variable} ${notoSans.variable} ${jetbrainsMono.variable} dark`}
      lang="vi"
    >
      <body className="antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
