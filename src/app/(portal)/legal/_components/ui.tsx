import { cn } from "@/lib/utils";
import { CONFIDENTIALITY_LABEL, RISK_LABEL, RISK_TONE, STAGE_LABEL, STAGES, type Confidentiality, type Risk, type Stage } from "@/lib/legal/workflow";

export function Card({ title, children, className, actions }: { title?: string; children: React.ReactNode; className?: string; actions?: React.ReactNode }) {
  return (
    <section className={cn("rounded-lg border bg-card p-4", className)}>
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-sm font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** Dates stored as calendar days (YYYY-MM-DD) display exactly as entered. */
export const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: d.length === 10 ? "UTC" : "Africa/Douala" }) : "—";
export const fmtDateTime = (d: string) =>
  new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Douala" });

/** Risk in words and colour, never colour alone. */
export function RiskBadge({ risk }: { risk: Risk }) {
  return <span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-semibold", RISK_TONE[risk])}>{RISK_LABEL[risk]}</span>;
}

export function StagePill({ stage }: { stage: Stage }) {
  return (
    <span className={cn("inline-block rounded-full border px-2 py-0.5 text-xs", stage === "closed" ? "bg-muted text-muted-foreground" : "")}>{STAGE_LABEL[stage]}</span>
  );
}

export function ConfidentialityTag({ value }: { value: Confidentiality }) {
  if (value === "internal") return null;
  return (
    <span className={cn("inline-block rounded border px-1.5 text-[11px] font-semibold uppercase", value === "restricted" ? "border-red-300 bg-red-50 text-red-900" : "text-muted-foreground")}>
      {value === "restricted" ? "Restricted" : CONFIDENTIALITY_LABEL[value]}
    </span>
  );
}

/** The case path, with the current stage marked in words as well as colour. */
export function StageTrack({ stage }: { stage: Stage }) {
  const at = STAGES.indexOf(stage);
  return (
    <ol aria-label="Case stage" className="flex flex-wrap gap-1.5 text-xs">
      {STAGES.map((s, i) => (
        <li
          key={s}
          aria-current={i === at ? "step" : undefined}
          className={cn(
            "rounded-full border px-2.5 py-1",
            i === at ? "border-primary bg-primary/10 font-semibold text-foreground" : i < at ? "bg-muted text-foreground" : "text-muted-foreground",
          )}
        >
          {i < at ? "✓ " : ""}
          {STAGE_LABEL[s]}
          {i === at ? " (current)" : ""}
        </li>
      ))}
    </ol>
  );
}
