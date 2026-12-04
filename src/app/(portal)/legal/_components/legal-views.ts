// Sidebar submenu for MyLegal. Each item appears only when the user's MyLegal
// grants open that page (the same checks each page makes).

import type { LegalLevel } from "@/lib/legal/access";

export interface LegalNavItem {
  key: string;
  label: string;
  icon: string; // lucide-react name (PascalCase)
  href: string;
  section?: string;
  matchPrefix?: boolean;
}

export type LegalMenuLevels = Record<"matters.edit" | "access.manage" | "log.view" | "finance.view" | "counsel.manage" | "reports.view", LegalLevel>;

export function legalSubmenu(l: LegalMenuLevels): LegalNavItem[] {
  const items: LegalNavItem[] = [
    { section: "Litigation", key: "overview", label: "Overview", icon: "LayoutDashboard", href: "/legal" },
    { section: "Litigation", key: "matters", label: "Litigation register", icon: "Scale", href: "/legal/matters", matchPrefix: true },
    { section: "Litigation", key: "calendar", label: "Court calendar", icon: "CalendarClock", href: "/legal/calendar" },
    { section: "Litigation", key: "holds", label: "Legal holds", icon: "Lock", href: "/legal/holds" },
  ];
  if (l["matters.edit"] !== "none") items.push({ section: "Litigation", key: "matter-new", label: "New matter", icon: "Plus", href: "/legal/matters/new" });
  if (l["matters.edit"] !== "none" || l["finance.view"] !== "none" || l["counsel.manage"] !== "none") items.push({ section: "Money & counsel", key: "counsel", label: "External counsel", icon: "Briefcase", href: "/legal/counsel" });
  if (l["finance.view"] !== "none") items.push({ section: "Money & counsel", key: "finance", label: "Financial view", icon: "Banknote", href: "/legal/finance" });
  if (l["reports.view"] !== "none") items.push({ section: "Reporting", key: "reports", label: "Dashboard & reports", icon: "ChartColumn", href: "/legal/reports", matchPrefix: true });
  if (l["access.manage"] === "all") items.push({ section: "Administration", key: "access", label: "Access & settings", icon: "KeyRound", href: "/legal/access" });
  if (l["log.view"] === "all") items.push({ section: "Administration", key: "trail", label: "Audit trail", icon: "History", href: "/legal/trail" });
  return items;
}
