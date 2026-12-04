import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * A dashboard box whose colour carries meaning (always alongside words):
 * - bad (red): overdue, critical, over budget — act now
 * - warn (orange): high risk, above appetite — watch closely
 * - watch (amber): needs a check soon (unverified dates, reviews coming up)
 * - good (green): the problem count is zero / on track
 * - info, money, people, time (blue, violet, teal, indigo): plain volumes, no judgement
 */
export type TileTone = "bad" | "warn" | "watch" | "good" | "info" | "money" | "people" | "time";

const TONES: Record<TileTone, { box: string; value: string; dot: string }> = {
  bad: { box: "border-red-200 border-l-red-600 bg-red-50", value: "text-red-800", dot: "bg-red-600" },
  warn: { box: "border-orange-200 border-l-orange-500 bg-orange-50", value: "text-orange-800", dot: "bg-orange-500" },
  watch: { box: "border-amber-200 border-l-amber-500 bg-amber-50", value: "text-amber-800", dot: "bg-amber-500" },
  good: { box: "border-green-200 border-l-green-600 bg-green-50", value: "text-green-800", dot: "bg-green-600" },
  info: { box: "border-blue-200 border-l-blue-600 bg-blue-50", value: "text-blue-900", dot: "bg-blue-600" },
  money: { box: "border-violet-200 border-l-violet-600 bg-violet-50", value: "text-violet-900", dot: "bg-violet-600" },
  people: { box: "border-teal-200 border-l-teal-600 bg-teal-50", value: "text-teal-900", dot: "bg-teal-600" },
  time: { box: "border-indigo-200 border-l-indigo-600 bg-indigo-50", value: "text-indigo-900", dot: "bg-indigo-600" },
};

/** Problem counters: red/orange/amber when there is something, green when there is none. */
export const alertTone = (n: number, when: Exclude<TileTone, "good">): TileTone => (n > 0 ? when : "good");

export function StatTile({
  label,
  value,
  note,
  tone = "info",
  href,
  size = "lg",
}: {
  label: string;
  value: string | number;
  note: string;
  tone?: TileTone;
  href?: string;
  size?: "lg" | "md";
}) {
  const t = TONES[tone];
  const body = (
    <div className={cn("h-full rounded-lg border border-l-4 p-4 print:break-inside-avoid", t.box)}>
      <p className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
        <span className={cn("h-2 w-2 shrink-0 rounded-full", t.dot)} aria-hidden="true" />
        {label}
      </p>
      <p className={cn("mt-1 font-semibold tabular-nums", size === "lg" ? "text-3xl" : "text-2xl", t.value)}>{value}</p>
      <p className="mt-1 text-xs text-slate-600">{note}</p>
    </div>
  );
  return href ? (
    <Link href={href} className="rounded-lg transition hover:ring-2 hover:ring-ring">
      {body}
    </Link>
  ) : (
    body
  );
}

/** One colour per case stage, cool (early) to warm (court) to grey (closed). */
export const STAGE_BAR: Record<string, string> = {
  intake: "bg-sky-500",
  assessment: "bg-blue-500",
  preparation: "bg-indigo-500",
  proceedings: "bg-violet-500",
  decision: "bg-fuchsia-500",
  appeal: "bg-orange-500",
  enforcement: "bg-amber-500",
  closed: "bg-slate-400",
};
