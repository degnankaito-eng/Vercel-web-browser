import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Browser Proxy Shell Pro",
  description: "Hardened in-app browser shell with SSRF guards and session isolation for Vercel.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-zinc-950 text-zinc-100 antialiased">{children}</body>
    </html>
  );
}