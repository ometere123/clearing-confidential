import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { SessionProvider } from "@/components/Session";

export const metadata: Metadata = {
  title: { default: "Clearing, Settle more. Keep your business running.", template: "%s · Clearing" },
  description: "Multilateral obligation clearing on Stellar Soroban: discharge more invoices with less cash, under limits you set, with a certificate anyone can check. Testnet only.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
