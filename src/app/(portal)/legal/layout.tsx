import type { Metadata } from "next";
import { Gavel } from "lucide-react";
import { level, requireLegal } from "@/lib/legal/access";
import { LegalNav } from "./_components/legal-nav";
import { legalSubmenu, MENU_CAPS, type LegalMenuLevels } from "./_components/legal-views";

export const metadata: Metadata = { title: "MyLegal", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * MyLegal appears in the portal menu only for people on its access list.
 * Every page under /legal passes through this gate: anyone without an
 * active MyLegal grant gets "page not found" and the attempt is recorded.
 */
export default async function LegalLayout({ children }: { children: React.ReactNode }) {
  const access = await requireLegal("/legal");
  const levels = Object.fromEntries(MENU_CAPS.map((c) => [c, level(access, c)])) as LegalMenuLevels;
  const items = legalSubmenu(levels).filter((i) => i.key !== "matter-new");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Gavel className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-lg font-semibold leading-tight">MyLegal</p>
          <p className="text-xs text-muted-foreground">Legal affairs &amp; litigation · privileged and confidential · every action is recorded</p>
        </div>
      </div>
      <LegalNav items={items} />
      {children}
    </div>
  );
}
