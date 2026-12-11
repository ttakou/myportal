import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { level, requireCmp } from "@/lib/compliance/access";
import { CmpNav } from "./_components/cmp-nav";
import { complianceSubmenu, MENU_CAPS, type CmpMenuLevels } from "./_components/cmp-views";

export const metadata: Metadata = { title: "MyCompliance", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * MyCompliance appears in the portal menu only for people on its access list.
 * Every page passes through this gate: anyone without an active grant gets
 * "page not found" and the attempt is recorded.
 */
export default async function ComplianceLayout({ children }: { children: React.ReactNode }) {
  const access = await requireCmp("/compliance");
  const levels = Object.fromEntries(MENU_CAPS.map((c) => [c, level(access, c)])) as CmpMenuLevels;
  const items = complianceSubmenu(levels).filter((i) => i.key !== "obligation-new" && i.key !== "import");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-lg font-semibold leading-tight">MyCompliance</p>
          <p className="text-xs text-muted-foreground">Enterprise compliance &amp; obligations management · every action is recorded</p>
        </div>
      </div>
      <CmpNav items={items} />
      {children}
    </div>
  );
}
