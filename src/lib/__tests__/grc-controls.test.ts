import { describe, expect, it } from "vitest";
import { isFailed, latestResults, overallResult, type TestLike } from "@/lib/grc/controls";

describe("control test results", () => {
  it("takes the worse of design and operating effectiveness", () => {
    expect(overallResult("effective", "ineffective")).toBe("ineffective");
    expect(overallResult("partially_effective", "effective")).toBe("partially_effective");
    expect(overallResult("not_tested", "effective")).toBe("effective");
    expect(overallResult("not_tested", "not_tested")).toBe("not_tested");
    expect(overallResult("not_applicable", "effective")).toBe("effective");
  });

  it("counts ineffective and partially effective as failed (they open a deficiency)", () => {
    expect(isFailed("ineffective")).toBe(true);
    expect(isFailed("partially_effective")).toBe(true);
    expect(isFailed("effective")).toBe(false);
    expect(isFailed("not_tested")).toBe(false);
  });

  it("reads the latest signed-off test, keeping self-assessment and audit apart (CTRL-05)", () => {
    const t = (status: "draft" | "final", source: "self_assessment" | "audit", date: string): TestLike => ({
      status, source, test_date: date, design_result: "effective", operating_result: "effective",
    });
    const tests = [t("final", "self_assessment", "2026-10-01"), t("final", "audit", "2026-09-01"), t("draft", "audit", "2026-12-01")];
    const r = latestResults(tests);
    expect(r.overall?.test_date).toBe("2026-10-01");
    expect(r.self?.source).toBe("self_assessment");
    expect(r.audit?.test_date).toBe("2026-09-01");
    expect(latestResults([t("draft", "audit", "2026-12-01")]).overall).toBeNull();
  });
});
