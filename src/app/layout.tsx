import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

// Always serve the current application shell rather than a year-long cached
// static document pointing to an outdated client bundle after deployment.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "смена. — Учёт продаж и зарплаты",
  description: "Прозрачный учёт смен, продаж и выплат для вашей команды.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="ru"><body>{children}</body></html>;
}