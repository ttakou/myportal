import Link from "next/link";
import { cn } from "@/lib/utils";
import type { Deadline } from "@/lib/legal/data";
import { bucketOf, BUCKET_LABEL, DEADLINE_KIND_LABEL, isOverdue, localDay, localTime, type Bucket } from "@/lib/legal/calendar";
import { fmtDate, fmtDateTime } from "./ui";
import { DeadlineActions } from "./deadline-forms";

const ORDER: Bucket[] = ["overdue", "today", "week", "month", "later", "closed"];

/** Deadlines grouped by urgency. Unverified dates are flagged in words and colour (CAL-01). */
export function DeadlineList({
  items,
  today,
  userId,
  editable,
  canApprove,
  showMatter,
}: {
  items: Deadline[];
  today: string;
  userId: string;
  /** Matters the user may work on (actions shown only there). */
  editable: Set<string>;
  canApprove: boolean;
  showMatter: boolean;
}) {
  const groups = ORDER.map((b) => ({ b, list: items.filter((d) => bucketOf(d, today) === b) })).filter((g) => g.list.length);
  if (!groups.length) return <p className="text-sm text-muted-foreground">No dates recorded.</p>;
  return (
    <div className="space-y-4">
      {groups.map(({ b, list }) => (
        <section key={b}>
          <h3 className={cn("mb-1.5 text-xs font-semibold uppercase tracking-wide", b === "overdue" ? "text-red-800" : "text-muted-foreground")}>
            {BUCKET_LABEL[b]} · {list.length}
          </h3>
          <ul className="divide-y rounded-md border">
            {list.map((d) => {
              const day = localDay(d.due_at, d.timezone);
              const late = isOverdue(d, today);
              const mine = d.date_entered_by === userId;
              return (
                <li key={d.id} className={cn("space-y-1.5 p-3 text-sm", late && "bg-red-50")}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium">
                        <span className="tabular-nums">{fmtDate(day)}{d.all_day ? "" : ` · ${localTime(d.due_at, d.timezone)}`}</span>
                        {" — "}
                        {DEADLINE_KIND_LABEL[d.kind] ?? d.kind}: {d.title}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {showMatter && (
                          <>
                            <Link href={`/legal/matters/${d.matter_id}`} className="font-medium text-foreground hover:underline">{d.matter_ref} · {d.matter_title}</Link>
                            {" · "}
                          </>
                        )}
                        {d.owner_name}
                        {d.location ? ` · ${d.location}` : ""}
                        {" · source: "}
                        {d.source}
                        {d.required ? "" : " · optional"}
                      </p>
                    </div>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {late && <span className="rounded-full bg-red-200 px-2 py-0.5 text-xs font-semibold text-red-950">OVERDUE</span>}
                      {d.status === "scheduled" &&
                        (d.verified_by ? (
                          <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-900" title={d.verified_at ? `Verified ${fmtDateTime(d.verified_at)}` : undefined}>
                            ✓ Verified by {d.verified_by_name}
                          </span>
                        ) : (
                          <span className="rounded-full border border-amber-400 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">⚠ Unverified</span>
                        ))}
                      {d.status !== "scheduled" && (
                        <span className="rounded-full border px-2 py-0.5 text-xs">{d.status === "completed" ? "Done" : "Cancelled"} {fmtDate(d.closed_at)}{d.outcome_note ? ` — ${d.outcome_note}` : ""}</span>
                      )}
                    </span>
                  </div>
                  {d.changes.length > 0 && (
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer">Rescheduled {d.changes.length} time{d.changes.length === 1 ? "" : "s"}</summary>
                      <ul className="mt-1 space-y-0.5">
                        {d.changes.map((c) => (
                          <li key={c.id}>
                            {fmtDateTime(c.from_at)} → {fmtDateTime(c.to_at)} · {c.reason} · source: {c.new_source} · {c.changed_by_name}, {fmtDateTime(c.changed_at)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {d.status === "scheduled" && editable.has(d.matter_id) && (
                    <DeadlineActions
                      id={d.id}
                      matterId={d.matter_id}
                      canVerify={!d.verified_by && !mine}
                      verifyWhy={!d.verified_by && mine ? "You entered this date — someone else verifies it." : undefined}
                      canCancelRequired={canApprove}
                      required={d.required}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
