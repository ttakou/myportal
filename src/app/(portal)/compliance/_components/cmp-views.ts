// MyCompliance menus (side panel and tab bar): each item appears only when the
// user's MyCompliance grants open that page (the same checks the page makes).

import type { CmpCap, CmpLevel } from "@/lib/compliance/access";

export interface CmpNavItem {
  key: string;
  label: string;
  icon: string; // lucide-react name
  href: string;
  section?: string;
  matchPrefix?: boolean;
}

export const MENU_CAPS = ["obligations.view", "obligations.edit", "sources.view", "evidence.verify", "psc.view", "domain.jv", "domain.finance", "domain.hse", "domain.third_party", "domain.equipment", "directives.view", "lc.view", "changes.view", "ethics.review", "ethics.manage", "asm.view", "asm.manage", "asm.review", "asm.certify", "records.hold", "reports.view", "access.manage", "log.view"] as const satisfies readonly CmpCap[];
export type CmpMenuLevels = Record<(typeof MENU_CAPS)[number], CmpLevel>;

export function complianceSubmenu(l: CmpMenuLevels): CmpNavItem[] {
  const has = (k: keyof CmpMenuLevels) => l[k] !== "none";
  const items: CmpNavItem[] = [];
  if (has("obligations.view") || has("reports.view")) items.push({ section: "Assurance & monitoring", key: "overview", label: "Overview", icon: "LayoutDashboard", href: "/compliance" });
  if (has("obligations.view")) {
    items.push(
      { section: "Assurance & monitoring", key: "calendar", label: "Calendar & deadlines", icon: "CalendarClock", href: "/compliance/calendar", matchPrefix: true },
      { section: "Regulatory & contractual", key: "obligations", label: "Obligations register", icon: "ListChecks", href: "/compliance/obligations", matchPrefix: true },
    );
  }
  if (has("obligations.edit")) items.push({ section: "Regulatory & contractual", key: "obligation-new", label: "New obligation", icon: "Plus", href: "/compliance/obligations/new" });
  if (has("obligations.edit")) items.push({ section: "Regulatory & contractual", key: "import", label: "Import from Excel", icon: "FileSpreadsheet", href: "/compliance/obligations/import" });
  if (has("obligations.view")) {
    items.push(
      { section: "Operational compliance", key: "permits", label: "Licenses & permits", icon: "BadgeCheck", href: "/compliance/permits", matchPrefix: true },
      { section: "Assurance & monitoring", key: "exceptions", label: "Non-compliance & actions", icon: "TriangleAlert", href: "/compliance/exceptions", matchPrefix: true },
    );
  }
  if (has("reports.view")) items.push({ section: "Assurance & monitoring", key: "reports", label: "Reports & dashboard", icon: "ChartColumn", href: "/compliance/reports", matchPrefix: true });
  if (has("psc.view")) items.push({ section: "Regulatory & contractual", key: "psc", label: "PSC compliance", icon: "Landmark", href: "/compliance/psc", matchPrefix: true });
  if (has("obligations.view") || has("sources.view")) items.push({ section: "Regulatory & contractual", key: "correspondence", label: "Regulatory correspondence", icon: "Mail", href: "/compliance/correspondence", matchPrefix: true });
  if (has("asm.view") || has("asm.manage") || has("asm.review") || has("asm.certify")) items.push({ section: "Assurance & monitoring", key: "assessments", label: "Assessments", icon: "ClipboardCheck", href: "/compliance/assessments", matchPrefix: true });
  if (has("ethics.review") || has("ethics.manage")) items.push({ section: "Domain compliance", key: "ethics", label: "Ethics & integrity", icon: "Scale", href: "/compliance/ethics", matchPrefix: true });
  if (has("changes.view")) items.push({ section: "Regulatory & contractual", key: "changes", label: "Regulatory change", icon: "GitCompareArrows", href: "/compliance/changes", matchPrefix: true });
  if (has("directives.view")) items.push({ section: "Domain compliance", key: "directives", label: "Corporate directives", icon: "Network", href: "/compliance/directives", matchPrefix: true });
  if (has("lc.view")) items.push({ section: "Domain compliance", key: "local-content", label: "Local content", icon: "Users", href: "/compliance/local-content", matchPrefix: true });
  const domains: [keyof CmpMenuLevels, string, string, string][] = [
    ["domain.jv", "jv", "Partner & JV", "Handshake"],
    ["domain.finance", "finance", "Tax, customs & finance", "Receipt"],
    ["domain.hse", "hse", "HSE & environment", "Leaf"],
    ["domain.third_party", "third_party", "Third parties & contractors", "Building2"],
    ["domain.equipment", "equipment", "Equipment & inspections", "Wrench"],
  ];
  for (const [cap, key, text, icon] of domains) if (has(cap)) items.push({ section: "Domain compliance", key: `domain-${key}`, label: text, icon, href: `/compliance/domains/${key}`, matchPrefix: true });
  if (has("sources.view")) items.push({ section: "Regulatory & contractual", key: "sources", label: "Legal & regulatory register", icon: "BookOpenText", href: "/compliance/sources", matchPrefix: true });
  if (l["access.manage"] === "all") items.push({ section: "Administration", key: "access", label: "Access & settings", icon: "KeyRound", href: "/compliance/access" });
  if (l["records.hold"] === "all") items.push({ section: "Administration", key: "records", label: "Records & legal hold", icon: "Archive", href: "/compliance/records" });
  items.push({ section: "Administration", key: "delegations", label: "My delegations", icon: "UserCog", href: "/compliance/delegations" });
  if (l["log.view"] === "all") items.push({ section: "Administration", key: "trail", label: "Audit trail", icon: "History", href: "/compliance/trail" });
  return items;
}
