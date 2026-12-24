import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "PACE IT Central Management",
  description: "SOC monitoring, network digital twin and IT asset management for PACE",
  icons: { icon: "/favicon.ico" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
