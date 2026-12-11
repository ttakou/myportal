import Link from "next/link";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSettings, listOccurrences } from "@/lib/compliance/data";
import { deadlineFlag, openStatus } from "@/lib/compliance/rules";
import { Card, Flag, fmtDate, OccurrenceStatus, SeverityBadge, today as todayIn } from "../_components/ui";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { CalendarLink } from "../_components/completion-forms";

type SP = Promise<Record<string, string | undefined>>;
const field = "h-9 rounded-md border bg-background px-2 text-sm";

/** Calendar & deadlines (CMP-CAL): every activity the user may see, by due date. */
export default async function ComplianceCalendar({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireCmpCap("/compliance/calendar", "obligations.view");
  const [all, settings, { data: hasFeed }, h] = await Promise.all([listOccurrences(), getSettings(), createClient().rpc("cmp_calendar_has_token"), headers()]);
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? ""}`;
  await cmpLog("view", "cmp_occurrences", null, null, "Opened the compliance calendar");
  const today = todayIn();
  const view = sp.view ?? "upcoming";
  const verifyAll = level(access, "evidence.verify") === "all";
  const me = access.userId;
  const base = all.filter((o) => {
    if (sp.dept && o.department !== sp.dept) return false;
    if (sp.severity && o.severity !== sp.severity) return false;
    if (sp.month && !o.due_date.startsWith(sp.month)) return false;
    switch (view) {
      case "upcoming": return openStatus(o.status) && o.due_date >= today;
      case "overdue": return openStatus(o.status) && o.due_date < today;
      case "mine": return openStatus(o.status) && (o.owner_id === me || o.deputy_id === me);
      case "verify": return o.status === "submitted" && (verifyAll || o.reviewer_id === me);
      case "done": return ["verified", "remediated"].includes(o.status);
      default: return o.status !== "cancelled";
    }
  });
  const rows = view === "done" ? [...base].sort((a, b) => b.due_date.localeCompare(a.due_date)) : base;
  const counts = {
    upcoming: all.filter((o) => openStatus(o.status) && o.due_date >= today).length,
    overdue: all.filter((o) => openStatus(o.status) && o.due_date < today).length,
    mine: all.filter((o) => openStatus(o.status) && (o.owner_id === me || o.deputy_id === me)).length,
    verify: all.filter((o) => o.status === "submitted" && (verifyAll || o.reviewer_id === me)).length,
  };
  const qs = (v: string) => {
    const p = new URLSearchParams(Object.entries(sp).filter(([, x]) => x) as [string, string][]);
    p.set("view", v);
    return `/compliance/calendar?${p}`;
  };
  const tab = (v: string, t: string, n?: number) => (
    <Link key={v} href={qs(v)} aria-current={view === v ? "page" : undefined} className={`rounded-full border px-3 py-1 text-xs ${view === v ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground"}`}>
      {t}{n != null ? ` · ${n}` : ""}
    </Link>
  );
  // Group by month for a calendar-like reading.
  const byMonth = new Map<string, typeof rows>();
  for (const r of rows) byMonth.set(r.due_date.slice(0, 7), [...(byMonth.get(r.due_date.slice(0, 7)) ?? []), r]);
  const monthName = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Calendar &amp; deadlines</h1>
        <p className="text-sm text-muted-foreground">Owners and deputies are reminded {settings.reminderDays.join(", ")} days before each deadline; once overdue, the department&apos;s managers and Compliance are told weekly, and executives for critical obligations. A missed deadline is flagged here whatever happens to the e-mails.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {[tab("upcoming", "Upcoming", counts.upcoming), tab("overdue", "Overdue", counts.overdue), tab("mine", "Mine", counts.mine), tab("verify", "To verify", counts.verify), tab("done", "Completed"), tab("all", "All")]}
      </div>
      <form className="flex flex-wrap items-end gap-2" action="/compliance/calendar">
        <input type="hidden" name="view" value={view} />
        <select name="dept" defaultValue={sp.dept ?? ""} className={field}><option value="">All departments</option>{settings.departments.map((d) => <option key={d}>{d}</option>)}</select>
        <select name="severity" defaultValue={sp.severity ?? ""} className={field}><option value="">Any severity</option><option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
        <input type="month" name="month" defaultValue={sp.month ?? ""} className={field} />
        <button className="h-9 rounded-md border px-3 text-sm">Filter</button>
      </form>
      {[...byMonth.entries()].map(([m, list]) => (
        <Card key={m} title={`${monthName(m)} · ${list.length}`}>
          <ul className="divide-y text-sm">
            {list.map((o) => (
              <li key={o.id} className="relative flex flex-wrap items-center justify-between gap-2 py-2 hover:bg-muted/40">
                <span className="flex min-w-0 items-center gap-3">
                  <span className="w-14 shrink-0 text-center text-xs font-semibold tabular-nums">{fmtDate(o.due_date).split(" ").slice(0, 2).join(" ")}</span>
                  <Link href={`/compliance/occurrences/${o.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{o.obligation_ref} · {o.obligation_title}</Link>
                </span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {o.period_label} · {o.department} · {o.owner_name ?? "no owner"} <SeverityBadge s={o.severity} /> <OccurrenceStatus s={o.status} /> <Flag f={deadlineFlag(o, today, settings.dueSoonDays)} />
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {rows.length === 0 && <Card><p className="text-sm text-muted-foreground">Nothing here.</p></Card>}
      <Card title="My deadlines in Outlook" className="print:hidden"><CalendarLink has={!!hasFeed} base={origin} /></Card>
    </div>
  );
}
