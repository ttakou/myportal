"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function LegalNav({ manage, trail, finance, counsel }: { manage: boolean; trail: boolean; finance: boolean; counsel: boolean }) {
  const path = usePathname();
  const links = [
    { href: "/legal", label: "Overview", exact: true },
    { href: "/legal/matters", label: "Litigation register" },
    { href: "/legal/calendar", label: "Court calendar" },
    { href: "/legal/holds", label: "Legal holds" },
    ...(counsel ? [{ href: "/legal/counsel", label: "External counsel" }] : []),
    ...(finance ? [{ href: "/legal/finance", label: "Financial view" }] : []),
    ...(manage ? [{ href: "/legal/access", label: "Access & settings" }] : []),
    ...(trail ? [{ href: "/legal/trail", label: "Audit trail" }] : []),
  ];
  return (
    <nav aria-label="MyLegal" className="flex flex-wrap items-center gap-1 border-b print:hidden">
      {links.map((l) => {
        const on = "exact" in l && l.exact ? path === l.href : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={on ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm",
              on ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {l.label}
          </Link>
        );
      })}
      <span className="ml-auto hidden text-xs text-muted-foreground md:inline">Coming next: Dashboards & reports</span>
    </nav>
  );
}
