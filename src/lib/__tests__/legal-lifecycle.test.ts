import { describe, expect, it } from "vitest";
import { lifecycleOf, normaliseLifecycles, OPEN_STAGES, stageLabel } from "@/lib/legal/workflow";

describe("MyLegal configurable lifecycles", () => {
  const cfg = {
    pre_litigation: { stages: ["decision", "intake", "assessment"], labels: { decision: "Settlement / outcome" } },
  };

  it("keeps the canonical order and applies custom names", () => {
    expect(lifecycleOf(cfg, "pre_litigation")).toEqual([
      { stage: "intake", label: "Registration" },
      { stage: "assessment", label: "Legal assessment" },
      { stage: "decision", label: "Settlement / outcome" },
    ]);
  });

  it("falls back to every open stage when a kind of case is not configured", () => {
    expect(lifecycleOf(cfg, "litigation").map((s) => s.stage)).toEqual(OPEN_STAGES);
    expect(lifecycleOf(null, "other")).toHaveLength(OPEN_STAGES.length);
  });

  it("names stages per kind of case", () => {
    expect(stageLabel(cfg, "pre_litigation", "decision")).toBe("Settlement / outcome");
    expect(stageLabel(cfg, "litigation", "decision")).toBe("Decision / settlement");
    expect(stageLabel(cfg, "litigation", "closed")).toBe("Closed & archived");
  });

  it("cleans settings input: known stages only, registration always kept, default names dropped", () => {
    const out = normaliseLifecycles(
      { arbitration: { stages: ["proceedings", "bogus", "decision"], labels: { proceedings: " Arbitral proceedings ", decision: "Decision / settlement", bogus: "x" } } },
      ["arbitration", "other"],
    )!;
    expect(out.arbitration.stages).toEqual(["intake", "proceedings", "decision"]);
    expect(out.arbitration.labels).toEqual({ proceedings: "Arbitral proceedings" });
    expect(out.other.stages).toEqual(OPEN_STAGES);
  });
});
