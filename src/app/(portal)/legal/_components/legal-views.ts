// MyLegal menus (side panel and the tab bar). Each item appears only when the
// user's MyLegal grants open that page (the same checks each page makes).

import type { LegalCap, LegalLevel } from "@/lib/legal/access";

export interface LegalNavItem {
  key: string;
  label: string;
  icon: string; // lucide-react name (PascalCase)
  href: string;
  section?: string;
  matchPrefix?: boolean;
}

export const MENU_CAPS = [
  "matters.view",
  "matters.edit",
  "access.manage",
  "log.view",
  "finance.view",
  "counsel.manage",
  "reports.view",
  "advice.request",
  "advice.handle",
  "poa.manage",
  "corporate.view",
  "library.view",
  "correspondence.view",
  "knowledge.view",
] as const satisfies readonly LegalCap[];
export type LegalMenuLevels = Record<(typeof MENU_CAPS)[number], LegalLevel>;

export function legalSubmenu(l: LegalMenuLevels): LegalNavItem[] {
  const has = (k: keyof LegalMenuLevels) => l[k] !== "none";
  const items: LegalNavItem[] = [];
  if (has("matters.view")) {
    items.push(
      { section: "Litigation", key: "overview", label: "Overview", icon: "LayoutDashboard", href: "/legal" },
      { section: "Litigation", key: "claims", label: "Claims & demands", icon: "FileWarning", href: "/legal/claims", matchPrefix: true },
      { section: "Litigation", key: "matters", label: "Litigation register", icon: "Scale", href: "/legal/matters", matchPrefix: true },
      { section: "Litigation", key: "calendar", label: "Court calendar", icon: "CalendarClock", href: "/legal/calendar" },
      { section: "Litigation", key: "holds", label: "Legal holds", icon: "Lock", href: "/legal/holds" },
    );
  }
  if (has("finance.view") || has("matters.edit")) items.push({ section: "Litigation", key: "enforcement", label: "Enforcement", icon: "HandCoins", href: "/legal/enforcement" });
  if (has("correspondence.view")) items.push({ section: "Litigation", key: "correspondence", label: "Correspondence", icon: "Mail", href: "/legal/correspondence", matchPrefix: true });
  if (has("matters.edit")) items.push({ section: "Litigation", key: "matter-new", label: "New matter", icon: "Plus", href: "/legal/matters/new" });
  if (has("advice.request") || has("advice.handle")) items.push({ section: "Advisory", key: "advice", label: "Legal requests", icon: "MessageSquareText", href: "/legal/advice", matchPrefix: true });
  if (has("poa.manage") || has("matters.edit")) items.push({ section: "Advisory", key: "powers", label: "Powers of attorney", icon: "Stamp", href: "/legal/powers" });
  if (has("corporate.view")) items.push({ section: "Advisory", key: "corporate", label: "Corporate secretariat", icon: "Landmark", href: "/legal/corporate" });
  if (has("library.view")) items.push({ section: "Advisory", key: "library", label: "Reference library", icon: "Library", href: "/legal/library" });
  if (has("knowledge.view")) items.push({ section: "Advisory", key: "knowledge", label: "Knowledge & lessons", icon: "Lightbulb", href: "/legal/knowledge" });
  if (has("matters.edit") || has("finance.view") || has("counsel.manage")) items.push({ section: "Money & counsel", key: "counsel", label: "External counsel", icon: "Briefcase", href: "/legal/counsel" });
  if (has("finance.view")) items.push({ section: "Money & counsel", key: "finance", label: "Financial view", icon: "Banknote", href: "/legal/finance" });
  if (has("reports.view")) items.push({ section: "Reporting", key: "reports", label: "Dashboard & reports", icon: "ChartColumn", href: "/legal/reports", matchPrefix: true });
  if (l["access.manage"] === "all") items.push({ section: "Administration", key: "access", label: "Access & settings", icon: "KeyRound", href: "/legal/access" });
  if (l["log.view"] === "all") items.push({ section: "Administration", key: "trail", label: "Audit trail", icon: "History", href: "/legal/trail" });
  return items;
}
