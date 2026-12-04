"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LIVE = [
  { href: "/grc", label: "Overview", exact: true },
  { href: "/grc/risks", label: "Risk register" },
];
export function GrcNav({ manage, trail, controls, audit, findings, actions, reports }: { manage: boolean; trail: boolean; controls: boolean; audit: boolean; findings: boolean; actions: boolean; reports: boolean }) {
  const path = usePathname();
  const links = [
    ...LIVE,
    ...(controls ? [{ href: "/grc/controls", label: "Controls" }] : []),
    ...(audit ? [{ href: "/grc/audit", label: "Audit workspace" }] : []),
    ...(findings ? [{ href: "/grc/findings", label: "Findings" }] : []),
    ...(actions ? [{ href: "/grc/actions", label: "Actions" }] : []),
    ...(reports ? [{ href: "/grc/reports", label: "Reports" }] : []),
    ...(manage ? [{ href: "/grc/access", label: "Access & settings" }] : []),
    ...(trail ? [{ href: "/grc/trail", label: "Audit trail" }] : []),
  ];
  return (
    <nav aria-label="MyGRC" className="flex flex-wrap items-center gap-1 border-b print:hidden">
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
    </nav>
  );
}
