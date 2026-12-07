"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** Item pages open as a focused workspace: the module menu gives way to a breadcrumb back to the list. */
const WORKSPACES: { re: RegExp; list: string; label: string }[] = [
  { re: /^\/legal\/matters\/[0-9a-f-]{36}/i, list: "/legal/matters", label: "Litigation register" },
  { re: /^\/legal\/claims\/[0-9a-f-]{36}/i, list: "/legal/claims", label: "Claims & demands" },
  { re: /^\/legal\/correspondence\/[0-9a-f-]{36}/i, list: "/legal/correspondence", label: "Correspondence" },
  { re: /^\/legal\/advice\/[0-9a-f-]{36}/i, list: "/legal/advice", label: "Legal requests" },
];

/** The MyLegal tab bar: the same items as the side panel, minus shortcuts. */
export function LegalNav({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname();
  const ws = WORKSPACES.find((w) => w.re.test(path));
  if (ws) {
    return (
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 border-b pb-2 text-sm print:hidden">
        <Link href={ws.list} className="rounded-md border px-2.5 py-1 font-medium hover:bg-muted">← Back to {ws.label.toLowerCase()}</Link>
        <ol className="flex flex-wrap items-center gap-1 text-muted-foreground">
          <li><Link href="/legal" className="hover:underline">MyLegal</Link></li>
          <li aria-hidden="true">›</li>
          <li><Link href={ws.list} className="hover:underline">{ws.label}</Link></li>
          <li aria-hidden="true">›</li>
          <li aria-current="page" className="font-medium text-foreground">Workspace</li>
        </ol>
      </nav>
    );
  }
  return (
    <nav aria-label="MyLegal" className="flex flex-wrap items-center gap-1 border-b print:hidden">
      {items.map((l) => {
        const on = l.href === "/legal" ? path === l.href : path.startsWith(l.href);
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
