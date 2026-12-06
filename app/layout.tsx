import type { Metadata } from "next";
import type { ReactNode } from "react";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";

export const metadata: Metadata = {
  title: "RiskScope — Unified Risk Dashboard for Solana Perps & Prediction Markets",
  description:
    "Real-time liquidation distance, funding burn, VaR and cascade risk across perp venues and prediction markets. Built for the Solana Perps & Prediction Markets hackathon.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-slate-950 text-slate-200">{children}</body>
    </html>
  );
}
