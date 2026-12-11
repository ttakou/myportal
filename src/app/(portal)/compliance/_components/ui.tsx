import { cn } from "@/lib/utils";
import { FLAG_LABEL, FLAG_TONE, OBLIGATION_STATUS_LABEL, OBLIGATION_STATUS_TONE, OCCURRENCE_STATUS_LABEL, SEVERITY_LABEL, SEVERITY_TONE, type DeadlineFlag } from "@/lib/compliance/rules";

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

/** Calendar days (YYYY-MM-DD) display as entered; timestamps in Africa/Douala. */
export const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: d.length === 10 ? "UTC" : "Africa/Douala" }) : "—";
export const fmtDateTime = (d: string) =>
  new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Douala" });
export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Douala" });

export function SeverityBadge({ s }: { s: string }) {
  return <span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-semibold", SEVERITY_TONE[s])}>{SEVERITY_LABEL[s] ?? s}</span>;
}
export function StatusBadge({ s }: { s: string }) {
  return <span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-medium", OBLIGATION_STATUS_TONE[s])}>{OBLIGATION_STATUS_LABEL[s] ?? s}</span>;
}
export function OccurrenceStatus({ s }: { s: string }) {
  const tone = s === "verified" || s === "remediated" ? "border-green-300 bg-green-50 text-green-900" : s === "rejected" || s === "non_compliant" ? "border-red-300 bg-red-50 text-red-900" : s === "submitted" ? "border-blue-300 bg-blue-50 text-blue-900" : "";
  return <span className={cn("inline-block rounded-full border px-2 py-0.5 text-xs", tone)}>{OCCURRENCE_STATUS_LABEL[s] ?? s}</span>;
}
export function Flag({ f }: { f: DeadlineFlag }) {
  return <span className={cn("text-xs", FLAG_TONE[f])}>{FLAG_LABEL[f]}</span>;
}
