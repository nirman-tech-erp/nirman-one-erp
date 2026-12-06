import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Nirman One",
  description: "Construction ERP — projects, purchase, stock, accounts, expense",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased bg-stone-100 text-stone-900">{children}</body>
    </html>
  );
}
