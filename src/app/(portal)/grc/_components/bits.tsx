import Link from "next/link";
import { cn } from "@/lib/utils";
import { heatmap, rating, RATING_LABEL, RATING_TONE } from "@/lib/grc/scoring";
import { LIFECYCLE, STATUS_LABEL, type RiskStatus } from "@/lib/grc/workflow";
import { RESULT_LABEL, RESULT_TONE, type TestResult } from "@/lib/grc/controls";

/** Score badge: colour plus the words, never colour alone. */
export function RatingBadge({ score, className }: { score: number | null | undefined; className?: string }) {
  if (score == null) return <span className={cn("text-xs text-muted-foreground", className)}>Not assessed</span>;
  const r = rating(score);
  return (
    <span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-semibold", RATING_TONE[r], className)}>
      {RATING_LABEL[r]} · {score}
    </span>
  );
}

export function StatusPill({ status }: { status: RiskStatus }) {
  return <span className="inline-block rounded-full border px-2 py-0.5 text-xs">{STATUS_LABEL[status]}</span>;
}

/** The lifecycle, with the current step marked in words as well as colour. */
export function Lifecycle({ status }: { status: RiskStatus }) {
  const at = LIFECYCLE.indexOf(status);
  return (
    <ol aria-label="Lifecycle" className="flex flex-wrap gap-1.5 text-xs">
      {LIFECYCLE.map((s, i) => (
        <li
          key={s}
          aria-current={i === at ? "step" : undefined}
          className={cn(
            "rounded-full border px-2.5 py-1",
            i === at ? "border-primary bg-primary/10 font-semibold text-foreground" : i < at ? "bg-muted text-foreground" : "text-muted-foreground",
          )}
        >
          {i < at ? "✓ " : ""}
          {STATUS_LABEL[s]}
          {i === at ? " (current)" : ""}
        </li>
      ))}
    </ol>
  );
}

const CELL: Record<string, string> = {
  low: "bg-green-100 text-green-900",
  moderate: "bg-amber-100 text-amber-900",
  high: "bg-orange-200 text-orange-950",
  critical: "bg-red-200 text-red-950",
};

/** 5 × 5 residual heatmap; each non-empty cell links to the matching risks. */
export function Heatmap({ points, query }: { points: { likelihood: number; impact: number }[]; /** Extra register filters for the drill-down links. */ query?: string }) {
  const cells = heatmap(points);
  return (
    <div className="flex gap-2">
      <div className="flex items-center text-xs text-muted-foreground [writing-mode:vertical-rl] rotate-180">Likelihood →</div>
      <div className="flex-1">
        <div className="grid grid-cols-5 gap-1.5">
          {cells.map((c) =>
            c.count > 0 ? (
              <Link
                key={`${c.likelihood}-${c.impact}`}
                href={`/grc/risks?l=${c.likelihood}&i=${c.impact}${query ? `&${query}` : ""}`}
                className={cn("flex h-12 flex-col items-center justify-center rounded-md text-sm font-semibold hover:ring-2 hover:ring-ring", CELL[rating(c.score)])}
                aria-label={`Likelihood ${c.likelihood}, impact ${c.impact}: ${c.count} risk${c.count === 1 ? "" : "s"}`}
              >
                {c.count}
                <span className="text-[10px] font-normal opacity-80">score {c.score}</span>
              </Link>
            ) : (
              <div key={`${c.likelihood}-${c.impact}`} className={cn("flex h-12 items-center justify-center rounded-md text-[10px] opacity-60", CELL[rating(c.score)])}>
                {c.score}
              </div>
            ),
          )}
        </div>
        <p className="mt-1.5 text-center text-xs text-muted-foreground">Impact →</p>
      </div>
    </div>
  );
}

export function Card({ title, children, className }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border bg-card p-4", className)}>
      {title && <h2 className="mb-3 text-sm font-semibold">{title}</h2>}
      {children}
    </section>
  );
}

export const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? `${d}T00:00:00Z` : d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Douala" }) : "—";
export const fmtDateTime = (d: string) =>
  new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Douala" });

/** Control test result badge: words plus colour. */
export function ResultBadge({ result }: { result: TestResult | null | undefined }) {
  const r = result ?? "not_tested";
  return <span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-semibold", RESULT_TONE[r])}>{RESULT_LABEL[r]}</span>;
}
