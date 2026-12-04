/**
 * MyGRC risk scoring, matrix version 1 (specification §03): a 5 × 5
 * likelihood × impact matrix. Score = likelihood × impact.
 * Low 1–4 · Moderate 5–11 · High 12–19 · Critical 20–25. The overall impact
 * is the highest of the dimensions that apply. Pure: no data access.
 */

export const MATRIX_VERSION = 1;

export const LIKELIHOOD: Record<number, string> = {
  1: "Rare",
  2: "Unlikely",
  3: "Possible",
  4: "Likely",
  5: "Almost certain",
};

export const IMPACT: Record<number, string> = {
  1: "Negligible",
  2: "Minor",
  3: "Moderate",
  4: "Major",
  5: "Severe",
};

export const DIMENSIONS = ["financial", "safety", "environmental", "operational", "legal", "reputational"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export const DIMENSION_LABEL: Record<Dimension, string> = {
  financial: "Financial",
  safety: "Safety",
  environmental: "Environmental",
  operational: "Operational",
  legal: "Legal",
  reputational: "Reputational",
};

export type Rating = "low" | "moderate" | "high" | "critical";
export const RATING_LABEL: Record<Rating, string> = { low: "Low", moderate: "Moderate", high: "High", critical: "Critical" };

/** Badge colours: text stays readable, and the label is always shown too. */
export const RATING_TONE: Record<Rating, string> = {
  low: "bg-green-100 text-green-900",
  moderate: "bg-amber-100 text-amber-900",
  high: "bg-orange-100 text-orange-900",
  critical: "bg-red-100 text-red-900",
};

export function score(likelihood: number, impact: number): number {
  if (!isLevel(likelihood) || !isLevel(impact)) throw new Error("Likelihood and impact run from 1 to 5.");
  return likelihood * impact;
}

export function rating(s: number): Rating {
  if (s >= 20) return "critical";
  if (s >= 12) return "high";
  if (s >= 5) return "moderate";
  return "low";
}

export function ratingText(s: number | null | undefined): string {
  return s == null ? "Not assessed" : `${RATING_LABEL[rating(s)]} · ${s}`;
}

export function isLevel(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 5;
}

/** Overall impact = the highest dimension that applies; null when none is set. */
export function overallImpact(impacts: Partial<Record<Dimension, number | null>>): number | null {
  const set = DIMENSIONS.map((d) => impacts[d]).filter(isLevel);
  return set.length ? Math.max(...set) : null;
}

export function aboveAppetite(residual: number | null | undefined, appetite: number): boolean {
  return residual != null && residual >= appetite;
}

/** Count of risks per cell, likelihood 5 at the top, impact 1 on the left. */
export function heatmap(points: { likelihood: number; impact: number }[]): { likelihood: number; impact: number; score: number; count: number }[] {
  const cells: { likelihood: number; impact: number; score: number; count: number }[] = [];
  for (let l = 5; l >= 1; l--) {
    for (let i = 1; i <= 5; i++) {
      cells.push({ likelihood: l, impact: i, score: l * i, count: points.filter((p) => p.likelihood === l && p.impact === i).length });
    }
  }
  return cells;
}
