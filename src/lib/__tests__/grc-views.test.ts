import { describe, expect, it } from "vitest";
import { grcSubmenu, type GrcMenuLevels } from "@/app/(portal)/grc/_components/grc-views";

const none: GrcMenuLevels = {
  "risks.edit": "none", "controls.view": "none", "controls.edit": "none", "audit.view": "none", "audit.edit": "none",
  "findings.view": "none", "actions.view": "none", "actions.edit": "none", "reports.view": "none", "access.manage": "none", "log.view": "none",
};

describe("MyGRC side-panel submenu", () => {
  it("offers only what the grants open", () => {
    expect(grcSubmenu(none).map((i) => i.key)).toEqual(["overview", "risks"]);
    const mgr = grcSubmenu({ ...none, "risks.edit": "scoped", "controls.view": "scoped", "findings.view": "scoped", "actions.view": "scoped", "reports.view": "scoped", "access.manage": "scoped" });
    const keys = mgr.map((i) => i.key);
    expect(keys).toContain("findings");
    expect(keys).toContain("reports");
    expect(keys).not.toContain("engagements");
    expect(keys).not.toContain("access"); // access and the trail need the "all" level
  });

  it("lists every function for an owner", () => {
    const all = Object.fromEntries(Object.keys(none).map((k) => [k, "all"])) as GrcMenuLevels;
    const items = grcSubmenu(all);
    expect(items).toHaveLength(19);
    expect(new Set(items.map((i) => i.section))).toEqual(new Set(["Risk", "Controls", "Internal audit", "Actions", "Reporting", "Administration"]));
  });
});
