"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Building2, ShoppingCart, Boxes, Landmark, Receipt, LogOut, Users, HardHat, PhoneCall, ClipboardCheck, type LucideIcon,
} from "lucide-react";
import { api, getToken, setToken } from "@/lib/api";
import { HOME, MeContext, type Me, type Role } from "@/lib/me";

interface Page { href: string; label: string; icon: LucideIcon }

/** Each role gets its own menu — items a role cannot use are not shown at all. */
const MENUS: Record<Role, Page[]> = {
  OWNER_ADMIN: [
    { href: "/projects", label: "Projects", icon: Building2 },
    { href: "/orders", label: "Orders", icon: ShoppingCart },
    { href: "/stock", label: "Stock", icon: Boxes },
    { href: "/attendance", label: "Attendance", icon: ClipboardCheck },
    { href: "/expense", label: "Expense", icon: Receipt },
    { href: "/enquiries", label: "Enquiries", icon: PhoneCall },
    { href: "/accounts", label: "Accounts", icon: Landmark },
    { href: "/team", label: "Team", icon: Users },
  ],
  PROJECT_MANAGER: [
    { href: "/projects", label: "Projects", icon: Building2 },
    { href: "/orders", label: "Orders", icon: ShoppingCart },
    { href: "/stock", label: "Stock", icon: Boxes },
    { href: "/attendance", label: "Attendance", icon: ClipboardCheck },
    { href: "/expense", label: "Expense", icon: Receipt },
    { href: "/enquiries", label: "Enquiries", icon: PhoneCall },
    { href: "/accounts", label: "Billing", icon: Landmark },
    { href: "/team", label: "Team", icon: Users },
  ],
  SITE_ENGINEER: [
    { href: "/site", label: "My site", icon: HardHat },
    { href: "/attendance", label: "Attendance", icon: ClipboardCheck },
    { href: "/stock", label: "Material", icon: Boxes },
    { href: "/orders", label: "Deliveries", icon: ShoppingCart },
    { href: "/expense", label: "My expenses", icon: Receipt },
  ],
};

/** Pages a role may open even though they are not in its menu. */
function allowed(role: Role, path: string) {
  if (role === "SITE_ENGINEER" && /^\/projects\/[^/]+\/planning/.test(path)) return true;
  return MENUS[role].some((p) => path === p.href || path.startsWith(p.href + "/"));
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);

  function withReload(data: Omit<Me, "reload">) {
    setMe({ ...data, reload: () => api<Omit<Me, "reload">>("/me").then(withReload).catch(() => {}) });
  }

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    api<Omit<Me, "reload">>("/me").then(withReload).catch(() => {
      setToken(null);
      router.replace("/login");
    });
  }, [router]);

  // send people to their own home if they open a page their role does not have
  useEffect(() => {
    if (me && !allowed(me.role, pathname)) router.replace(HOME[me.role]);
  }, [me, pathname, router]);

  if (!me || !allowed(me.role, pathname)) return null;

  const pages = MENUS[me.role];
  const signOut = () => {
    setToken(null);
    router.replace("/login");
  };

  return (
    <MeContext.Provider value={me}>
      <div className="min-h-screen flex">
        <aside className="hidden md:flex flex-col w-56 bg-stone-900 text-stone-300 sticky top-0 h-screen">
          <div className="px-4 py-5 border-b border-stone-800">
            <div className="text-white font-bold tracking-tight">Nirman One</div>
            <div className="text-xs text-stone-500 mt-0.5 truncate">{me.companyName ?? "Construction ERP"}</div>
          </div>
          <nav className="p-2 space-y-1 flex-1">
            {pages.map((p) => {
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
          <div className="m-2 px-3 py-3 rounded-lg bg-stone-800/60">
            <div className="text-sm text-white truncate">{me.name}</div>
            <div className="text-xs text-amber-400">{me.roleLabel}</div>
            <button onClick={signOut}
              className="mt-2 flex items-center gap-2 text-xs text-stone-400 hover:text-white">
              <LogOut size={13} /> Sign out
            </button>
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <header className="md:hidden sticky top-0 z-20 bg-stone-900 text-white px-4 py-3 flex items-center justify-between">
            <div className="min-w-0">
              <div className="font-bold tracking-tight leading-none">Nirman One</div>
              <div className="text-xs text-stone-400 mt-0.5 truncate">{me.name} · {me.roleLabel}</div>
            </div>
            <button onClick={signOut} className="text-stone-400" aria-label="Sign out"><LogOut size={17} /></button>
          </header>

          <main className="flex-1 px-4 py-4 pb-24 md:pb-8 max-w-4xl w-full mx-auto">{children}</main>

          <nav className="md:hidden fixed bottom-0 inset-x-0 bg-stone-900 border-t border-stone-800 flex z-30">
            {pages.map((p) => {
              const Icon = p.icon;
              const active = pathname.startsWith(p.href);
              return (
                <Link key={p.href} href={p.href}
                  className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-[11px] ${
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
    </MeContext.Provider>
  );
}
