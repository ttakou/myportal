import Link from "next/link";
import { redirect } from "next/navigation";
import { level, requireLegal } from "@/lib/legal/access";
import { getSettings, listClaims, listDeadlines, listLetters, listMatters, listMyTasks, listRestrictedStubs } from "@/lib/legal/data";
import { claimWaiting, letterWaiting, replyState } from "@/lib/legal/registers";
import { daysBetween, isOverdue, localDay } from "@/lib/legal/calendar";
import { reviewDue, STAGE_LABEL, OPEN_STAGES } from "@/lib/legal/workflow";
import { Card, ConfidentialityTag, fmtDate, RiskBadge } from "./_components/ui";
import { alertTone, STAGE_BAR, StatTile } from "@/components/ui/stat-tile";

/** Portfolio overview of the matters the user may see (spec §11 indicators that stage 1 can compute). */
export default async function LegalOverview() {
  const access = await requireLegal("/legal");
  // People without case access (e.g. business requesters) land on their legal requests.
  if (level(access, "matters.view") === "none") {
    redirect(
      level(access, "advice.request") !== "none" || level(access, "advice.handle") !== "none" ? "/legal/advice"
      : level(access, "finance.view") !== "none" ? "/legal/finance"
      : level(access, "correspondence.view") !== "none" ? "/legal/correspondence"
      : level(access, "knowledge.view") !== "none" ? "/legal/knowledge"
      : level(access, "corporate.view") !== "none" ? "/legal/corporate"
      : "/legal/reports",
    );
  }
  const seesMail = level(access, "correspondence.view") !== "none";
  const [visibleMatters, stubs, settings, tasks, deadlines, claims, letters] = await Promise.all([
    listMatters(),
    level(access, "matters.view") === "all" ? listRestrictedStubs() : Promise.resolve([]),
    getSettings(),
    listMyTasks(access.userId),
    listDeadlines({ fromIso: new Date(Date.now() - 400 * 864e5).toISOString(), toIso: new Date(Date.now() + 15 * 864e5).toISOString() }),
    listClaims(),
    seesMail ? listLetters() : Promise.resolve([]),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const openDl = deadlines.filter((d) => d.status === "scheduled" && d.matter_stage !== "closed");
  // Upcoming: verified dates in the next 14 days. Overdue: required dates past due, not done or cancelled.
  const upcoming = openDl.filter((d) => { const n = daysBetween(today, localDay(d.due_at, d.timezone)); return n >= 0 && n <= 14 && d.verified_by; });
  const overdueDl = openDl.filter((d) => isOverdue(d, today));
  const unverifiedSoon = openDl.filter((d) => !d.verified_by && daysBetween(today, localDay(d.due_at, d.timezone)) <= 14);
  // Restricted cases the user may not open still count (masked: no title, parties or content).
  const matters = [...visibleMatters, ...stubs];
  const active = matters.filter((m) => m.stage !== "closed");
  const high = active.filter((m) => m.risk_rating === "high" || m.risk_rating === "critical");
  const overdueReview = active.filter((m) => !m.masked && reviewDue(m.last_reviewed, m.intake_date, settings.reviewMonths, today));
  const mine = active.filter((m) => m.officer_id === access.userId);
  const openClaims = claims.filter((c) => claimWaiting(c.status) || c.status === "responded");
  const claimsOverdue = openClaims.filter((c) => replyState(c.response_due, claimWaiting(c.status), today) === "overdue");
  const waitingLetters = letters.filter((l) => letterWaiting(l.status));
  const lettersOverdue = waitingLetters.filter((l) => replyState(l.response_due, true, today) === "overdue");
  const byStage = OPEN_STAGES.map((s) => ({ s, n: active.filter((m) => m.stage === s).length }));
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
        <p className="text-sm text-muted-foreground">Matters you are allowed to see, as of {fmtDate(today)}. Closed matters are excluded.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <StatTile label="Active matters" value={active.length} note="open, any stage" href="/legal/matters" tone="info" />
        <StatTile label="High-risk cases" value={high.length} note="high or critical rating" href="/legal/matters?risk=high" tone={alertTone(high.length, "warn")} />
        <StatTile label="Reviews overdue" value={overdueReview.length} note={`assessment older than ${settings.reviewMonths} months`} tone={alertTone(overdueReview.length, "bad")} />
        <StatTile label="My tasks" value={tasks.length} note="open tasks assigned to me" tone="people" />
        <StatTile label="Upcoming deadlines" value={upcoming.length} note={`verified, next 14 days · ${unverifiedSoon.length} unverified`} href="/legal/calendar" tone={unverifiedSoon.length ? "watch" : "time"} />
        <StatTile label="Overdue deadlines" value={overdueDl.length} note="required, past due, still open" href="/legal/calendar?view=overdue" tone={alertTone(overdueDl.length, "bad")} />
      </div>
      <div className={`grid grid-cols-2 gap-3 ${seesMail ? "lg:grid-cols-4" : "lg:grid-cols-2"}`}>
        <StatTile size="md" label="Open claims & demands" value={openClaims.length} note="pre-litigation, not finished" href="/legal/claims" tone="info" />
        <StatTile size="md" label="Claim replies overdue" value={claimsOverdue.length} note="reply date passed" href="/legal/claims?view=overdue" tone={alertTone(claimsOverdue.length, "bad")} />
        {seesMail && <StatTile size="md" label="Letters awaiting reply" value={waitingLetters.length} note="in the mail register" href="/legal/correspondence" tone="time" />}
        {seesMail && <StatTile size="md" label="Letter replies overdue" value={lettersOverdue.length} note="reply date passed" href="/legal/correspondence?view=overdue" tone={alertTone(lettersOverdue.length, "bad")} />}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Active matters by stage">
          <ul className="space-y-1.5 text-sm">
            {byStage.map(({ s, n }) => (
              <li key={s} className="flex items-center gap-3">
                <span className="w-28 shrink-0">{STAGE_LABEL[s]}</span>
                <span className={`h-2 rounded ${STAGE_BAR[s]}`} style={{ width: `${active.length ? Math.max(2, (n / active.length) * 100) : 0}%` }} aria-hidden="true" />
                <span className="tabular-nums text-muted-foreground">{n}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={`My tasks · ${tasks.length}`}>
          <ul className="divide-y text-sm">
            {tasks.map((t) => (
              <li key={t.id} className="flex flex-wrap justify-between gap-2 py-2">
                <Link href={`/legal/matters/${t.matter_id}`} className="font-medium hover:underline">{t.matter_ref} · {t.title}</Link>
                <span className={t.due_date && t.due_date < today ? "font-semibold text-red-800" : "text-muted-foreground"}>due {fmtDate(t.due_date)}</span>
              </li>
            ))}
            {tasks.length === 0 && <li className="py-2 text-muted-foreground">Nothing assigned to you.</li>}
          </ul>
        </Card>
      </div>
      <Card title={`High-risk and reviews due · ${new Set([...high, ...overdueReview]).size}`}>
        <ul className="divide-y text-sm">
          {[...new Set([...high, ...overdueReview])].map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link href={`/legal/matters/${m.id}`} className="font-medium hover:underline">{m.ref} · {m.title}</Link>
              <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <ConfidentialityTag value={m.confidentiality} /> <RiskBadge risk={m.risk_rating} /> {STAGE_LABEL[m.stage]} · {m.officer_name}
                {reviewDue(m.last_reviewed, m.intake_date, settings.reviewMonths, today) && <strong className="text-red-800">review overdue</strong>}
              </span>
            </li>
          ))}
          {high.length + overdueReview.length === 0 && <li className="py-2 text-muted-foreground">None.</li>}
        </ul>
      </Card>
      {mine.length > 0 && (
        <Card title={`Assigned to me · ${mine.length}`}>
          <ul className="divide-y text-sm">
            {mine.map((m) => (
              <li key={m.id} className="flex flex-wrap justify-between gap-2 py-2">
                <Link href={`/legal/matters/${m.id}`} className="font-medium hover:underline">{m.ref} · {m.title}</Link>
                <span className="text-muted-foreground">{STAGE_LABEL[m.stage]}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
