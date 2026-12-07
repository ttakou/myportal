import Link from "next/link";
import { Plus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { level, requireLegal } from "@/lib/legal/access";
import { listAdvice } from "@/lib/legal/data";
import { ADVICE_CATEGORY_LABEL, ADVICE_STATUS_LABEL, OPEN_ADVICE, slaState, URGENCY_LABEL } from "@/lib/legal/advice";
import { notFound } from "next/navigation";
import { fmtDate } from "../_components/ui";

type SP = Promise<Record<string, string | undefined>>;

/** §10: legal requests — the requester's own, and Legal's queues. */
export default async function AdviceList({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireLegal("/legal/advice");
  const canRequest = level(access, "advice.request") !== "none";
  const handler = level(access, "advice.handle") !== "none";
  if (!canRequest && !handler) notFound();
  const all = await listAdvice();
  const today = new Date().toISOString().slice(0, 10);
  const mineAsked = all.filter((r) => r.requester_id === access.userId);
  const queues = handler
    ? {
        new: all.filter((r) => r.status === "submitted" && !r.assignee_id),
        mine: all.filter((r) => r.assignee_id === access.userId && OPEN_ADVICE.has(r.status)),
        approval: all.filter((r) => r.status === "pending_approval"),
        late: all.filter((r) => slaState(r, today) === "late"),
        open: all.filter((r) => OPEN_ADVICE.has(r.status)),
        all,
      }
    : null;
  const view = queues ? (sp.view ?? (queues.new.length ? "new" : "open")) : "asked";
  const list = view === "asked" ? mineAsked : ((queues as Record<string, typeof all>)?.[view] ?? []);
  const tab = (key: string, name: string, n: number) => (
    <Link
      key={key}
      href={`/legal/advice?view=${key}`}
      aria-current={view === key ? "page" : undefined}
      className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === key ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}
    >
      {name} · {n}
    </Link>
  );
  const tone = { late: "bg-red-200 text-red-950", due_soon: "bg-amber-100 text-amber-900", on_track: "bg-green-100 text-green-900", done: "border" } as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Legal requests</h1>
          <p className="text-sm text-muted-foreground">Ask Legal for advice or a contract review. Targets depend on urgency and are service levels, not legal deadlines.</p>
        </div>
        {canRequest && <Link href="/legal/advice/new" className={buttonVariants()}><Plus className="h-4 w-4" /> New request</Link>}
      </div>
      <nav aria-label="Request views" className="flex flex-wrap gap-1 border-b">
        {queues && tab("new", "To acknowledge", queues.new.length)}
        {queues && tab("mine", "Assigned to me", queues.mine.length)}
        {queues && tab("approval", "Answers to approve", queues.approval.length)}
        {queues && tab("late", "Past target", queues.late.length)}
        {queues && tab("open", "All open", queues.open.length)}
        {canRequest && tab("asked", "My requests", mineAsked.length)}
        {queues && tab("all", "Everything", queues.all.length)}
      </nav>
      <ul className="divide-y rounded-md border bg-card">
        {list.map((r) => {
          const s = slaState(r, today);
          return (
            <li key={r.id} className="relative flex cursor-pointer flex-wrap items-start justify-between gap-2 p-3 text-sm hover:bg-muted/50">
              <div className="min-w-0">
                <Link href={`/legal/advice/${r.id}`} className="font-medium hover:underline after:absolute after:inset-0 after:content-['']">{r.ref} · {r.title}</Link>
                <p className="text-xs text-muted-foreground">
                  {ADVICE_CATEGORY_LABEL[r.category]} · {URGENCY_LABEL[r.urgency]} · by {r.requester_name}{r.department ? ` (${r.department})` : ""} · {r.assignee_name ? `handled by ${r.assignee_name}` : "not yet assigned"} · submitted {fmtDate(r.created_at)}
                </p>
              </div>
              <span className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="rounded-full border px-2 py-0.5">{ADVICE_STATUS_LABEL[r.status]}</span>
                {s !== "done" && <span className={`rounded-full px-2 py-0.5 font-semibold ${tone[s]}`}>{s === "late" ? "Past target" : `Target ${fmtDate(r.target_date)}`}</span>}
              </span>
            </li>
          );
        })}
        {list.length === 0 && <li className="p-3 text-sm text-muted-foreground">Nothing here.</li>}
      </ul>
    </div>
  );
}
