"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** Item pages open as a focused workspace: the module menu gives way to a breadcrumb back to the list. */
const WORKSPACES: { re: RegExp; list: string; label: string }[] = [
  { re: /^\/compliance\/obligations\/[0-9a-f-]{36}/i, list: "/compliance/obligations", label: "Obligations register" },
  { re: /^\/compliance\/occurrences\/[0-9a-f-]{36}/i, list: "/compliance/calendar", label: "Calendar & deadlines" },
  { re: /^\/compliance\/sources\/[0-9a-f-]{36}/i, list: "/compliance/sources", label: "Legal & regulatory register" },
  { re: /^\/compliance\/permits\/[0-9a-f-]{36}/i, list: "/compliance/permits", label: "Licenses & permits" },
  { re: /^\/compliance\/exceptions\/[0-9a-f-]{36}/i, list: "/compliance/exceptions", label: "Non-compliance register" },
  { re: /^\/compliance\/ethics\/[0-9a-f-]{36}/i, list: "/compliance/ethics", label: "Ethics & integrity" },
  { re: /^\/compliance\/correspondence\/[0-9a-f-]{36}/i, list: "/compliance/correspondence", label: "Regulatory correspondence" },
  { re: /^\/compliance\/assessments\/(templates|campaigns|responses)\/[0-9a-f-]{36}/i, list: "/compliance/assessments", label: "Assessments" },
  { re: /^\/compliance\/reports\/versions\/[0-9a-f-]{36}/i, list: "/compliance/reports", label: "Reports & dashboard" },
  { re: /^\/compliance\/directives\/[0-9a-f-]{36}/i, list: "/compliance/directives", label: "Corporate directives" },
  { re: /^\/compliance\/local-content\/[0-9a-f-]{36}/i, list: "/compliance/local-content", label: "Local content" },
  { re: /^\/compliance\/changes\/[0-9a-f-]{36}/i, list: "/compliance/changes", label: "Regulatory change" },
  { re: /^\/compliance\/registers\/[0-9a-f-]{36}/i, list: "/compliance", label: "Domain registers" },
  { re: /^\/compliance\/psc\/[0-9a-f-]{36}/i, list: "/compliance/psc", label: "PSC compliance" },
  { re: /^\/compliance\/psc\/commitments\/[0-9a-f-]{36}/i, list: "/compliance/psc", label: "PSC compliance" },
];

export function CmpNav({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname();
  const ws = WORKSPACES.find((w) => w.re.test(path));
  if (ws) {
    return (
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 border-b pb-2 text-sm print:hidden">
        <Link href={ws.list} className="rounded-md border px-2.5 py-1 font-medium hover:bg-muted">← Back to {ws.label.toLowerCase()}</Link>
        <ol className="flex flex-wrap items-center gap-1 text-muted-foreground">
          <li><Link href="/compliance" className="hover:underline">MyCompliance</Link></li>
          <li aria-hidden="true">›</li>
          <li><Link href={ws.list} className="hover:underline">{ws.label}</Link></li>
          <li aria-hidden="true">›</li>
          <li aria-current="page" className="font-medium text-foreground">Workspace</li>
        </ol>
      </nav>
    );
  }
  return (
    <nav aria-label="MyCompliance" className="flex flex-wrap items-center gap-1 border-b print:hidden">
      {items.map((l) => {
        const on = l.href === "/compliance" ? path === l.href : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={on ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm", on ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
