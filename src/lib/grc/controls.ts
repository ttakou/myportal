/**
 * MyGRC internal controls (specification §04): labels and the rules for
 * reading test results. Pure: no data access.
 */

export type Nature = "preventive" | "detective" | "corrective";
export type Automation = "manual" | "automated" | "it_dependent";
export type Frequency = "per_transaction" | "daily" | "weekly" | "monthly" | "quarterly" | "semi_annual" | "annual" | "ad_hoc";
export type TestResult = "not_tested" | "effective" | "partially_effective" | "ineffective" | "not_applicable";
export type TestSource = "self_assessment" | "audit";
export type TestMethod = "inquiry" | "observation" | "inspection" | "reperformance" | "data_analysis";
export type Severity = "low" | "moderate" | "high" | "critical";

export const NATURE_LABEL: Record<Nature, string> = { preventive: "Preventive", detective: "Detective", corrective: "Corrective" };
export const AUTOMATION_LABEL: Record<Automation, string> = { manual: "Manual", automated: "Automated", it_dependent: "IT-dependent manual" };
export const FREQUENCY_LABEL: Record<Frequency, string> = {
  per_transaction: "Each transaction",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  semi_annual: "Twice a year",
  annual: "Yearly",
  ad_hoc: "As needed",
};
export const RESULT_LABEL: Record<TestResult, string> = {
  not_tested: "Not tested",
  effective: "Effective",
  partially_effective: "Partially effective",
  ineffective: "Ineffective",
  not_applicable: "Not applicable",
};
export const RESULT_TONE: Record<TestResult, string> = {
  not_tested: "bg-muted text-foreground",
  effective: "bg-green-100 text-green-900",
  partially_effective: "bg-amber-100 text-amber-900",
  ineffective: "bg-red-100 text-red-900",
  not_applicable: "bg-muted text-muted-foreground",
};
export const SOURCE_LABEL: Record<TestSource, string> = { self_assessment: "Management self-assessment", audit: "Independent audit test" };
export const METHOD_LABEL: Record<TestMethod, string> = {
  inquiry: "Inquiry",
  observation: "Observation",
  inspection: "Inspection of evidence",
  reperformance: "Re-performance",
  data_analysis: "Data analysis",
};
export const SEVERITY_LABEL: Record<Severity, string> = { low: "Low", moderate: "Moderate", high: "High", critical: "Critical" };

const ORDER: Record<TestResult, number> = { ineffective: 4, partially_effective: 3, effective: 2, not_applicable: 1, not_tested: 0 };

/** A test's overall result is the worse of design and operation; "not tested" only when neither was. */
export function overallResult(design: TestResult, operating: TestResult): TestResult {
  if (design === "not_tested" && operating === "not_tested") return "not_tested";
  const tested = [design, operating].filter((r) => r !== "not_tested");
  return tested.reduce((a, b) => (ORDER[b] > ORDER[a] ? b : a));
}

export function isFailed(r: TestResult): boolean {
  return r === "ineffective" || r === "partially_effective";
}

export interface TestLike {
  status: "draft" | "final";
  source: TestSource;
  test_date: string;
  design_result: TestResult;
  operating_result: TestResult;
}

/** The latest signed-off test overall and per source; drafts never count. */
export function latestResults<T extends TestLike>(tests: T[]): { overall: T | null; self: T | null; audit: T | null } {
  const final = tests.filter((t) => t.status === "final").sort((a, b) => b.test_date.localeCompare(a.test_date));
  return {
    overall: final[0] ?? null,
    self: final.find((t) => t.source === "self_assessment") ?? null,
    audit: final.find((t) => t.source === "audit") ?? null,
  };
}
