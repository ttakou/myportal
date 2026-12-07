import { cn } from "@/lib/utils";
import { CONFIDENTIALITY_LABEL, RISK_LABEL, RISK_TONE, STAGE_HINT, STAGE_LABEL, STAGES, type Confidentiality, type Risk, type Stage } from "@/lib/legal/workflow";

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

/** The case path, numbered, with the current stage marked in words as well as colour. */
export function StageTrack({ stage, path }: { stage: Stage; path?: { stage: string; label: string }[] }) {
  const steps = [...(path?.length ? path : STAGES.filter((s) => s !== "closed").map((s) => ({ stage: s as string, label: STAGE_LABEL[s] }))), { stage: "closed", label: STAGE_LABEL.closed }];
  // A matter sitting in a stage that is no longer in its lifecycle still shows where it is.
  if (!steps.some((s) => s.stage === stage)) steps.splice(Math.max(0, steps.length - 1), 0, { stage, label: STAGE_LABEL[stage] });
  const at = steps.findIndex((s) => s.stage === stage);
  return (
    <ol aria-label="Case lifecycle" className="flex flex-wrap items-center gap-1 text-xs">
      {steps.map((s, i) => (
        <li key={s.stage} aria-current={i === at ? "step" : undefined} className="flex items-center gap-1">
          <span
            title={STAGE_HINT[s.stage as Stage]}
            className={cn(
              "flex items-center gap-1.5 rounded-full border px-2.5 py-1",
              i === at ? "border-primary bg-primary text-primary-foreground font-semibold" : i < at ? "border-green-300 bg-green-50 text-green-900" : "text-muted-foreground",
            )}
          >
            <span className={cn("flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold", i === at ? "bg-primary-foreground text-primary" : i < at ? "bg-green-600 text-white" : "bg-muted text-muted-foreground")}>
              {i < at ? "✓" : i + 1}
            </span>
            {s.label}
            {i === at ? <span className="sr-only"> (current)</span> : null}
          </span>
          {i < steps.length - 1 && <span aria-hidden="true" className="text-muted-foreground">→</span>}
        </li>
      ))}
    </ol>
  );
}
