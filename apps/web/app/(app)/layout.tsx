"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { Building2, ShoppingCart, Boxes, Landmark, Receipt, LogOut } from "lucide-react";
import { getToken, setToken } from "@/lib/api";

const PAGES = [
  { href: "/projects", label: "Projects", icon: Building2 },
  { href: "/orders", label: "Orders", icon: ShoppingCart },
  { href: "/stock", label: "Stock", icon: Boxes },
  { href: "/accounts", label: "Accounts", icon: Landmark },
  { href: "/expense", label: "Expense", icon: Receipt },
];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!getToken()) router.replace("/login");
    else setReady(true);
  }, [router]);

  if (!ready) return null;

  const signOut = () => {
    setToken(null);
    router.replace("/login");
  };

  return (
    <div className="min-h-screen flex">
      <aside className="hidden md:flex flex-col w-56 bg-stone-900 text-stone-300 sticky top-0 h-screen">
        <div className="px-4 py-5 border-b border-stone-800">
          <div className="text-white font-bold tracking-tight">Nirman One</div>
          <div className="text-xs text-stone-500 mt-0.5">Construction ERP</div>
        </div>
        <nav className="p-2 space-y-1 flex-1">
          {PAGES.map((p) => {
            const Icon = p.icon;
            const active = pathname.startsWith(p.href);
            return (
              <Link key={p.href} href={p.href}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm ${
                  active ? "bg-stone-800 text-amber-400 border-l-2 border-amber-400" : "hover:bg-stone-800"
                }`}>
                <Icon size={17} /> {p.label}
              </Link>
            );
          })}
        </nav>
        <button onClick={signOut}
          className="m-2 flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-stone-400 hover:bg-stone-800">
          <LogOut size={15} /> Sign out
        </button>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="md:hidden sticky top-0 z-20 bg-stone-900 text-white px-4 py-3 flex items-center justify-between">
          <div>
            <div className="font-bold tracking-tight leading-none">Nirman One</div>
            <div className="text-xs text-stone-400 mt-0.5">Construction ERP</div>
          </div>
          <button onClick={signOut} className="text-stone-400"><LogOut size={17} /></button>
        </header>

        <main className="flex-1 px-4 py-4 pb-24 md:pb-8 max-w-4xl w-full mx-auto">{children}</main>

        <nav className="md:hidden fixed bottom-0 inset-x-0 bg-stone-900 border-t border-stone-800 flex z-30">
          {PAGES.map((p) => {
            const Icon = p.icon;
            const active = pathname.startsWith(p.href);
            return (
              <Link key={p.href} href={p.href}
                className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-xs ${
                  active ? "text-amber-400" : "text-stone-500"
                }`}>
                <Icon size={19} />
                {p.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
