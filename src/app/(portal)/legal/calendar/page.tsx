import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { level, requireLegal } from "@/lib/legal/access";
import { editableMatterIds, listDeadlines } from "@/lib/legal/data";
import { bucketOf, isOverdue } from "@/lib/legal/calendar";
import { DeadlineList } from "../_components/deadline-list";

type SP = Promise<Record<string, string | undefined>>;

/** Court calendar (CAL-01..04): every hearing and deadline on the matters the user may see. */
export default async function LegalCalendar({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireLegal("/legal/calendar");
  const today = new Date().toISOString().slice(0, 10);
  const view = sp.view ?? "upcoming";
  const all = await listDeadlines({ fromIso: view === "history" ? undefined : new Date(Date.now() - 400 * 864e5).toISOString() });
  const open = all.filter((d) => d.status === "scheduled" && d.matter_stage !== "closed");
  const list =
    view === "mine"
      ? open.filter((d) => d.owner_id === access.userId)
      : view === "unverified"
        ? open.filter((d) => !d.verified_by)
        : view === "overdue"
          ? open.filter((d) => isOverdue(d, today))
          : view === "history"
            ? all
            : open.filter((d) => bucketOf(d, today) !== "later" || !d.verified_by);
  const editable = await editableMatterIds(access.userId, level(access, "matters.edit"), [...new Set(all.map((d) => d.matter_id))]);
  const counts = {
    overdue: open.filter((d) => isOverdue(d, today)).length,
    unverified: open.filter((d) => !d.verified_by).length,
    mine: open.filter((d) => d.owner_id === access.userId).length,
  };
  const tab = (key: string, label: string) => (
    <Link
      href={key === "upcoming" ? "/legal/calendar" : `/legal/calendar?view=${key}`}
      aria-current={view === key ? "page" : undefined}
      className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === key ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}
    >
      {label}
    </Link>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Court calendar</h1>
          <p className="text-sm text-muted-foreground">Hearings, filing, appeal and court-imposed deadlines on the matters you may see. Times are Douala time. Reminders go out 30, 15, 7, 3 and 1 day before, and missed required dates are escalated weekly to the Legal Managers.</p>
        </div>
        <a href={`/legal/calendar/ics${view === "mine" ? "?mine=1" : ""}`} className={buttonVariants({ variant: "outline" })}>
          <CalendarDays className="h-4 w-4" /> Add to my calendar (.ics)
        </a>
      </div>
      <nav aria-label="Calendar views" className="flex flex-wrap gap-1 border-b">
        {tab("upcoming", "Next 30 days & overdue")}
        {tab("overdue", `Overdue · ${counts.overdue}`)}
        {tab("unverified", `Unverified · ${counts.unverified}`)}
        {tab("mine", `I am responsible · ${counts.mine}`)}
        {tab("history", "Everything")}
      </nav>
      <DeadlineList items={list} today={today} userId={access.userId} editable={editable} canApprove={level(access, "matters.approve") !== "none"} showMatter />
      <p className="text-xs text-muted-foreground">The calendar file holds only the matter reference and the kind of date — no case title, party or court — and its download is recorded.</p>
    </div>
  );
}
