import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { level, requireGrc } from "@/lib/grc/access";
import { GrcNav } from "./_components/grc-nav";

export const metadata: Metadata = { title: "MyGRC", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * MyGRC appears in the portal menu only for people on its access list. Every
 * page under /grc passes through this gate: anyone without an active MyGRC
 * grant gets "page not found" and the attempt is recorded in the audit trail.
 */
export default async function GrcLayout({ children }: { children: React.ReactNode }) {
  const access = await requireGrc("/grc");
  const manage = level(access, "access.manage") === "all";
  const trail = level(access, "log.view") === "all";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-lg font-semibold leading-tight">MyGRC</p>
          <p className="text-xs text-muted-foreground">Enterprise risk &amp; audit · restricted · every action is recorded</p>
        </div>
      </div>
      <GrcNav
        manage={manage}
        trail={trail}
        controls={level(access, "controls.view") !== "none"}
        audit={level(access, "audit.view") !== "none"}
        findings={level(access, "findings.view") !== "none"}
        actions={level(access, "actions.view") !== "none"}
        reports={level(access, "reports.view") !== "none"}
      />
      {children}
    </div>
  );
}
