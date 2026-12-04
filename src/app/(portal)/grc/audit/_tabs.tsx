import Link from "next/link";
import { cn } from "@/lib/utils";

/** Sub-navigation inside the audit workspace. */
export function AuditTabs({ at }: { at: "engagements" | "plan" | "universe" }) {
  const tabs = [
    { key: "engagements", href: "/grc/audit", label: "Engagements" },
    { key: "plan", href: "/grc/audit/plan", label: "Annual plan" },
    { key: "universe", href: "/grc/audit/universe", label: "Audit universe" },
  ] as const;
  return (
    <nav aria-label="Audit workspace" className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={at === t.key ? "page" : undefined}
          className={cn("rounded-full border px-3 py-1 text-sm", at === t.key ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground hover:text-foreground")}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function RestrictedBanner() {
  return (
    <p role="note" className="rounded-md bg-slate-900 px-3 py-2 text-xs text-slate-50">
      <strong>Restricted.</strong> Internal Audit workspace: working papers and draft findings are visible to audit staff only. Every opening and export is recorded.
    </p>
  );
}
