// Sidebar submenu for MyGRC. Real routes; each item appears only when the
// user's MyGRC grants allow that page (the same checks each page makes), so
// the panel never offers a page that would answer "not found".

import type { GrcLevel } from "@/lib/grc/access";

export interface GrcNavItem {
  key: string;
  label: string;
  icon: string; // lucide-react name (PascalCase)
  href: string;
  section?: string;
  /** Also active on the item's sub-pages (e.g. a risk record under the register). */
  matchPrefix?: boolean;
}

/** The highest level held for each capability the menu needs. */
export type GrcMenuLevels = Record<
  | "risks.edit"
  | "controls.view"
  | "controls.edit"
  | "audit.view"
  | "audit.edit"
  | "findings.view"
  | "actions.view"
  | "actions.edit"
  | "reports.view"
  | "access.manage"
  | "log.view",
  GrcLevel
>;

export function grcSubmenu(l: GrcMenuLevels): GrcNavItem[] {
  const has = (k: keyof GrcMenuLevels) => l[k] !== "none";
  const items: GrcNavItem[] = [];
  const add = (section: string, key: string, label: string, icon: string, href: string, matchPrefix = false) =>
    items.push({ section, key, label, icon, href, matchPrefix });

  add("Risk", "overview", "Overview", "LayoutDashboard", "/grc");
  add("Risk", "risks", "Risk register", "ListChecks", "/grc/risks", true);
  if (has("risks.edit")) add("Risk", "risk-new", "New risk", "Plus", "/grc/risks/new");

  if (has("controls.view")) {
    add("Controls", "controls", "Control library (RCM)", "ShieldCheck", "/grc/controls", true);
    if (has("controls.edit")) add("Controls", "control-new", "New control", "Plus", "/grc/controls/new");
  }

  if (has("audit.view")) {
    add("Internal audit", "engagements", "Engagements", "Briefcase", "/grc/audit", true);
    add("Internal audit", "universe", "Audit universe", "Globe", "/grc/audit/universe");
    add("Internal audit", "plan", "Annual audit plan", "CalendarRange", "/grc/audit/plan");
    if (has("audit.edit")) add("Internal audit", "engagement-new", "New engagement", "Plus", "/grc/audit/new");
  }
  if (has("findings.view")) add("Internal audit", "findings", "Findings & responses", "MessageSquareWarning", "/grc/findings");

  if (has("actions.view")) {
    add("Actions", "mine", "My actions", "UserCheck", "/grc/actions?view=mine");
    add("Actions", "verify", "To verify", "BadgeCheck", "/grc/actions?view=verify");
    add("Actions", "extensions", "Extension requests", "CalendarClock", "/grc/actions?view=extensions");
    add("Actions", "overdue", "Overdue actions", "AlarmClock", "/grc/actions?view=overdue");
    add("Actions", "all", "All actions", "List", "/grc/actions?view=all");
    if (has("actions.edit")) add("Actions", "action-new", "New action", "Plus", "/grc/actions/new");
  }

  if (has("reports.view")) add("Reporting", "reports", "Dashboards, exports & snapshots", "ChartColumn", "/grc/reports", true);

  if (l["access.manage"] === "all") add("Administration", "access", "Access & settings", "KeyRound", "/grc/access");
  if (l["log.view"] === "all") add("Administration", "trail", "Audit trail", "History", "/grc/trail");

  return items;
}
