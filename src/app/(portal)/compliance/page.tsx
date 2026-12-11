import Link from "next/link";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getSettings, listDueChanges, listExceptions, listMyActions, listObligations, listOccurrences, listPermits } from "@/lib/compliance/data";
import { permitFlag } from "@/lib/compliance/stage2";
import { computeKpis, deadlineFlag, openStatus } from "@/lib/compliance/rules";
import { alertTone, StatTile, type TileTone } from "@/components/ui/stat-tile";
import { Card, Flag, fmtDate, OccurrenceStatus, SeverityBadge, today as todayIn } from "./_components/ui";
import { AreaTiles } from "./_components/area-tiles";

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const target = (x: number | null, goal: number, watch: number): TileTone => (x == null ? "info" : x >= goal ? "good" : x >= watch ? "watch" : "bad");

/** Compliance overview (§16): indicators with their denominators, then what needs attention. */
export default async function ComplianceOverview() {
  const access = await requireCmp("/compliance");
  const seesObligations = level(access, "obligations.view") !== "none";
  const [obligations, occurrences, settings, permits, exceptions, dueChanges, myActions] = await Promise.all([
    seesObligations ? listObligations() : Promise.resolve([]),
    seesObligations ? listOccurrences() : Promise.resolve([]),
    getSettings(),
    seesObligations ? listPermits() : Promise.resolve([]),
    seesObligations ? listExceptions() : Promise.resolve([]),
    level(access, "obligations.approve") !== "none" ? listDueChanges({ pendingOnly: true }) : Promise.resolve([]),
    listMyActions(access.userId),
  ]);
  await cmpLog("view", "dashboard", null, null, "Opened the compliance overview");
  const today = todayIn();
  const k = computeKpis({ occurrences: occurrences.map((o) => ({ ...o, hasEvidence: true })), obligations }, today);
  const open = occurrences.filter((o) => openStatus(o.status));
  const overdue = open.filter((o) => o.due_date < today).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const soon = open.filter((o) => deadlineFlag(o, today, settings.dueSoonDays) === "due_soon");
  const mine = open.filter((o) => o.owner_id === access.userId || o.deputy_id === access.userId);
  const toVerify = occurrences.filter((o) => o.status === "submitted" && (o.reviewer_id === access.userId || level(access, "evidence.verify") === "all"));
  const active = obligations.filter((o) => o.status === "active");
  const pending = obligations.filter((o) => o.status === "pending_validation");
  const review = obligations.filter((o) => o.review_required && !["retired", "not_applicable", "superseded"].includes(o.status));
  const openNc = exceptions.filter((e) => !["closed", "cancelled"].includes(e.status));
  const flags = permits.map((p) => permitFlag(p, today));
  const permitAttention = flags.filter((f) => ["expired", "renewal_due", "expiring"].includes(f)).length;
  const permitsExpired = flags.filter((f) => f === "expired").length;

  const list = (rows: typeof occurrences, empty: string) => (
    <ul className="divide-y text-sm">
      {rows.slice(0, 12).map((o) => (
        <li key={o.id} className="relative flex flex-wrap items-center justify-between gap-2 py-2 hover:bg-muted/40">
          <Link href={`/compliance/occurrences/${o.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{o.obligation_ref} · {o.obligation_title}</Link>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {o.period_label} · due {fmtDate(o.due_date)} <SeverityBadge s={o.severity} /> <Flag f={deadlineFlag(o, today, settings.dueSoonDays)} />
          </span>
        </li>
      ))}
      {rows.length === 0 && <li className="py-2 text-muted-foreground">{empty}</li>}
      {rows.length > 12 && <li className="py-2 text-xs"><Link href="/compliance/calendar" className="underline">See all {rows.length} in the calendar</Link></li>}
    </ul>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
        <p className="text-sm text-muted-foreground">
          Obligations and activities you are allowed to see, as of {fmtDate(today)}. Ratios use the activities due so far ({k.due}); lateness is measured against the original approved deadline.
        </p>
      </div>
      <AreaTiles access={access} today={today} />
      {seesObligations ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <StatTile label="On-time completion" value={pct(k.onTime)} note={`verified by the original deadline · target ≥ 98% · of ${k.due} due`} tone={target(k.onTime, 0.98, 0.9)} href="/compliance/calendar?view=done" />
            <StatTile label="Verified compliance" value={pct(k.verified)} note={`verified activities / activities due (${k.due})`} tone={target(k.verified, 0.98, 0.9)} />
            <StatTile label="Ownership coverage" value={pct(k.ownership)} note={`active obligations with an owner (${active.length}) · target 100%`} tone={target(k.ownership, 1, 0.9)} href="/compliance/obligations" />
            <StatTile label="Critical overdue" value={k.criticalOverdue} note="open critical activities past due · target zero" tone={alertTone(k.criticalOverdue, "bad")} href="/compliance/calendar?view=overdue" />
            <StatTile label="Overdue activities" value={k.overdue} note={`${k.completedLate} completed late so far`} tone={alertTone(k.overdue, "warn")} href="/compliance/calendar?view=overdue" />
            <StatTile label="Awaiting verification" value={toVerify.length} note="submitted evidence to check" tone={toVerify.length ? "watch" : "good"} href="/compliance/calendar?view=verify" />
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile size="md" label="Open non-compliance" value={openNc.length} note={`${openNc.filter((e) => e.severity === "critical").length} critical`} tone={alertTone(openNc.length, openNc.some((e) => e.severity === "critical") ? "bad" : "warn")} href="/compliance/exceptions" />
            <StatTile size="md" label="Permits needing attention" value={permitAttention} note="expired, renewal due or expiring in 90 days" tone={alertTone(permitAttention, permitsExpired ? "bad" : "watch")} href="/compliance/permits?view=attention" />
            <StatTile size="md" label="My corrective actions" value={myActions.length} note="open or awaiting verification" tone={myActions.length ? "people" : "good"} href="/compliance/exceptions?view=mine" />
            <StatTile size="md" label="Date changes to approve" value={dueChanges.length} note="due-date requests" tone={dueChanges.length ? "watch" : "good"} />
          </div>
          {dueChanges.length > 0 && (
            <Card title={`Due-date changes awaiting approval · ${dueChanges.length}`}>
              <ul className="divide-y text-sm">
                {dueChanges.map((d) => (
                  <li key={d.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                    <Link href={`/compliance/occurrences/${d.occurrence_id}`} className="hover:underline">{d.obligation_ref} · {d.period_label}: {fmtDate(d.from_date)} → {fmtDate(d.to_date)}</Link>
                    <span className="text-xs text-muted-foreground">asked by {d.requested_by_name}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={`Overdue · ${overdue.length}`}>{list(overdue, "Nothing overdue.")}</Card>
            <Card title={`Due in the next ${settings.dueSoonDays} days · ${soon.length}`}>{list(soon, "Nothing due soon.")}</Card>
            <Card title={`My activities · ${mine.length}`}>{list(mine, "Nothing assigned to you.")}</Card>
            <Card title={`Evidence to verify · ${toVerify.length}`}>{list(toVerify, "Nothing waiting for you.")}</Card>
          </div>
          {(pending.length > 0 || review.length > 0) && (
            <Card title={`Register needing attention · ${pending.length + review.length}`}>
              <ul className="divide-y text-sm">
                {[...pending, ...review.filter((r) => !pending.includes(r))].map((o) => (
                  <li key={o.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                    <Link href={`/compliance/obligations/${o.id}`} className="hover:underline">{o.ref} · {o.title}</Link>
                    <span className="text-xs text-muted-foreground">{o.status === "pending_validation" ? "awaiting validation" : o.review_reason ?? "review required"}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {open.length === 0 && obligations.length === 0 && (
            <Card title="Getting started">
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>Register the legal and regulatory sources and their clauses; Legal records whether each applies.</li>
                <li>Register each obligation against its clause, with an owner, a reviewer and a schedule.</li>
                <li>A coordinator validates it: its activities are generated and the owner is reminded before each deadline.</li>
              </ol>
            </Card>
          )}
        </>
      ) : (
        <Card title="Indicators">
          <p className="text-sm text-muted-foreground">Your role shows aggregated indicators: open the <Link href="/compliance/reports" className="underline">reports &amp; dashboard</Link>.</p>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">Open activities: {open.length} · <OccurrenceStatus s="submitted" /> {occurrences.filter((o) => o.status === "submitted").length}</p>
    </div>
  );
}
