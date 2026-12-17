"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Users, UserRound, Settings, Receipt, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import type { UserRole } from "@/lib/auth/session";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: UserRole[];
  /** Geen React-pagina maar een losse route (volledige paginalading). */
  standalone?: boolean;
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, roles: ["admin", "hr", "manager", "employee"] },
  { href: "/medewerkers", label: "Medewerkers", icon: Users, roles: ["admin", "hr", "manager"] },
  { href: "/mijn-gegevens", label: "Mijn gegevens", icon: UserRound, roles: ["admin", "hr", "manager", "employee"] },
  { href: "/declaraties", label: "Declaraties", icon: Wallet, roles: ["admin", "hr", "manager", "employee"] },
  { href: "/bonnetjes", label: "Bonnetjes scannen", icon: Receipt, roles: ["admin", "hr", "manager", "employee"], standalone: true },
  { href: "/instellingen", label: "Instellingen", icon: Settings, roles: ["admin"] },
];

export function AppNav({ role }: { role: UserRole }) {
  const pathname = usePathname();
  const items = NAV_ITEMS.filter((item) => item.roles.includes(role));

  return (
    <nav className="flex flex-col gap-1">
      {items.map((item) => {
        const isActive = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        const Icon = item.icon;
        const className = cn(
          "flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-medium transition-colors",
          isActive
            ? "bg-sidebar-primary text-sidebar-primary-foreground"
            : "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        );
        if (item.standalone) {
          return (
            <a key={item.href} href={item.href} className={className}>
              <Icon className="size-4.5 shrink-0" />
              {item.label}
            </a>
          );
        }
        return (
          <Link key={item.href} href={item.href} className={className}>
            <Icon className="size-4.5 shrink-0" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
