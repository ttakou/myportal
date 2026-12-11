import Link from "next/link";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getKpis, getRegisterKpis, getSettings, listMembers, listReportSchedules, listSnapshots } from "@/lib/compliance/data";
import { DOMAIN_LABEL, isDomain } from "@/lib/compliance/registers";
import { describeReportFilter, filterQuery, parseReportFilter, pct, ratio } from "@/lib/compliance/psc";
import { SEVERITY_LABEL } from "@/lib/compliance/rules";
import { alertTone, StatTile, type TileTone } from "@/components/ui/stat-tile";
import { Card, fmtDate, fmtDateTime, today as todayIn } from "../_components/ui";
import { PrintButton } from "../_components/print-button";
import { ScheduleActions, ScheduleForm } from "../_components/psc-forms";
import { SnapshotForm } from "../_components/completion-forms";

type SP = Promise<Record<string, string | undefined>>;
const target = (x: number | null, goal: number, watch: number): TileTone => (x == null ? "info" : x >= goal ? "good" : x >= watch ? "watch" : "bad");
const field = "rounded-md border bg-background px-2 py-1 text-sm";
const money = (n: number) => new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 }).format(n);

/**
 * Compliance reporting (CMP-RPT): each indicator with its numerator, denominator
 * and definition, the reader's scope, the data freshness, filters, controlled
 * exports and scheduled notices.
 */
export default async function Reports({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireCmpCap("/compliance/reports", "reports.view");
  const today = todayIn();
  const f = parseReportFilter(sp, today);
  const canExport = level(access, "reports.export") !== "none";
  const canSchedule = level(access, "reports.export") === "all";
  const canVersion = canSchedule && level(access, "reports.view") === "all";
  const [k, settings, schedules, members, registers, versions] = await Promise.all([
    getKpis(f),
    getSettings(),
    canSchedule ? listReportSchedules() : Promise.resolve([]),
    canSchedule ? listMembers() : Promise.resolve([]),
    getRegisterKpis(f.department),
    level(access, "reports.view") === "all" ? listSnapshots() : Promise.resolve([]),
  ]);
  await cmpLog("view", "dashboard", null, null, `Opened reports — ${describeReportFilter(f)}`);
  const q = filterQuery(f);
  const catLabel = (c: string | null) => c ?? "—";

  if (!k) return <p className="text-sm text-muted-foreground">The indicators could not be computed. Try again.</p>;
  const onTime = ratio(k.on_time, k.due);
  const verified = ratio(k.verified, k.due);
  const evidence = ratio(k.evidence_complete, k.verified);
  const owned = ratio(k.owned_obligations, k.active_obligations);
  const pscRate = ratio(k.psc.achieved, k.psc.commitments);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reports &amp; dashboard</h1>
          <p className="text-sm text-muted-foreground">
            {fmtDate(f.from)} – {fmtDate(f.to)} · {k.scope === "all" ? "all records" : "your departments and assignments only"} · computed {fmtDateTime(k.as_of)}
            {k.freshness ? ` · last activity change ${fmtDateTime(k.freshness)}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <PrintButton />
        </div>
      </div>
      <p className="hidden text-xs print:block">CONFIDENTIAL — MyCompliance — internal use only · filters: {describeReportFilter(f)}</p>

      <form action="/compliance/reports" className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3 text-xs print:hidden">
        <label className="flex flex-col gap-1">From<input type="date" name="from" defaultValue={f.from} className={field} /></label>
        <label className="flex flex-col gap-1">To<input type="date" name="to" defaultValue={f.to} className={field} /></label>
        <label className="flex flex-col gap-1">Department<select name="department" defaultValue={f.department ?? ""} className={field}><option value="">All</option>{settings.departments.map((d) => <option key={d}>{d}</option>)}</select></label>
        <label className="flex flex-col gap-1">Category<select name="category" defaultValue={f.category ?? ""} className={field}><option value="">All</option>{settings.categories.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}</select></label>
        <label className="flex flex-col gap-1">Severity<select name="severity" defaultValue={f.severity ?? ""} className={field}><option value="">All</option>{Object.entries(SEVERITY_LABEL).map(([s, l]) => <option key={s} value={s}>{l}</option>)}</select></label>
        {settings.entities.length > 0 && <label className="flex flex-col gap-1">Entity<select name="entity" defaultValue={f.entity ?? ""} className={field}><option value="">All</option>{settings.entities.map((e) => <option key={e}>{e}</option>)}</select></label>}
        {settings.assets.length > 0 && <label className="flex flex-col gap-1">Asset / site<select name="asset" defaultValue={f.asset ?? ""} className={field}><option value="">All</option>{settings.assets.map((a) => <option key={a}>{a}</option>)}</select></label>}
        <button type="submit" className="rounded-md border bg-primary px-3 py-1.5 text-sm text-primary-foreground">Apply</button>
        <Link href="/compliance/reports" className="px-2 py-1.5 underline">Reset</Link>
      </form>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="On-time compliance" value={pct(onTime)} note={`${k.on_time} of ${k.due} due activities verified on time`} tone={target(onTime, 0.95, 0.85)} />
        <StatTile label="Verified" value={pct(verified)} note={`${k.verified} of ${k.due} (${k.completed_late} late)`} tone={target(verified, 0.95, 0.85)} />
        <StatTile label="Overdue" value={k.overdue} note={`${k.critical_overdue} critical`} tone={alertTone(k.overdue, k.critical_overdue ? "bad" : "warn")} href="/compliance/calendar" />
        <StatTile label="Awaiting verification" value={k.pending_verification} note={`${k.upcoming} upcoming in the period`} tone={alertTone(k.pending_verification, "watch")} />
        <StatTile label="Evidence complete" value={pct(evidence)} note={`${k.evidence_complete} of ${k.verified} verified with an approved file`} tone={target(evidence, 1, 0.9)} />
        <StatTile label="Ownership" value={pct(owned)} note={`${k.owned_obligations} of ${k.active_obligations} active obligations have an owner`} tone={target(owned, 1, 0.95)} />
        <StatTile label="Open non-compliance" value={k.exceptions.open} note={`${k.exceptions.critical_open} critical · ${k.exceptions.raised_in_period} raised, ${k.exceptions.closed_in_period} closed in the period`} tone={alertTone(k.exceptions.open, k.exceptions.critical_open ? "bad" : "warn")} href="/compliance/exceptions" />
        <StatTile label="Permits" value={k.permits.current} note={`${k.permits.expired_required} required expired · ${k.permits.renewal_due} renewal due · ${k.permits.expiring_90} expiring ≤ 90 d`} tone={k.permits.expired_required ? "bad" : k.permits.renewal_due ? "warn" : "good"} href="/compliance/permits?view=attention" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="By department" className="print:break-inside-avoid">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1 font-medium">Department</th><th scope="col" className="py-1 font-medium">Due</th><th scope="col" className="py-1 font-medium">On time</th><th scope="col" className="py-1 font-medium">Verified</th><th scope="col" className="py-1 font-medium">Overdue</th></tr></thead>
            <tbody className="divide-y">
              {k.by_department.map((d) => (
                <tr key={d.key ?? "-"}><td className="py-1.5">{d.key ? <Link href={`/compliance/calendar?dept=${encodeURIComponent(d.key)}&view=${d.overdue ? "overdue" : "all"}`} className="underline">{d.key}</Link> : "—"}</td><td>{d.due}</td><td>{pct(ratio(d.on_time, d.due))} <span className="text-xs text-muted-foreground">({d.on_time})</span></td><td>{d.verified}</td><td className={d.overdue ? "font-semibold text-red-800" : ""}>{d.overdue}</td></tr>
              ))}
              {k.by_department.length === 0 && <tr><td colSpan={5} className="py-2 text-muted-foreground">Nothing due in the period.</td></tr>}
            </tbody>
          </table>
        </Card>
        <Card title="By category" className="print:break-inside-avoid">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1 font-medium">Category</th><th scope="col" className="py-1 font-medium">Due</th><th scope="col" className="py-1 font-medium">On time</th><th scope="col" className="py-1 font-medium">Verified</th></tr></thead>
            <tbody className="divide-y">
              {k.by_category.map((d) => (
                <tr key={d.key ?? "-"}><td className="py-1.5">{catLabel(d.key)}</td><td>{d.due}</td><td>{pct(ratio(d.on_time, d.due))} <span className="text-xs text-muted-foreground">({d.on_time})</span></td><td>{d.verified}</td></tr>
              ))}
              {k.by_category.length === 0 && <tr><td colSpan={4} className="py-2 text-muted-foreground">Nothing due in the period.</td></tr>}
            </tbody>
          </table>
        </Card>
        <Card title="PSC commitments" className="print:break-inside-avoid">
          <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-3">
            <div><dt className="text-xs text-muted-foreground">Achieved (verified)</dt><dd className="font-semibold">{pct(pscRate)} <span className="text-xs font-normal">({k.psc.achieved} of {k.psc.commitments})</span></dd></div>
            <div><dt className="text-xs text-muted-foreground">At risk</dt><dd className={`font-semibold ${k.psc.at_risk ? "text-red-800" : ""}`}>{k.psc.at_risk}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Awaiting verification</dt><dd className="font-semibold">{k.psc.pending_verification}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Not achieved</dt><dd className="font-semibold">{k.psc.not_achieved}</dd></div>
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">All contracts, filtered by department only; restricted contracts are counted only for readers cleared for them.</p>
        </Card>
        <Card title="Penalties recorded in the period" className="print:break-inside-avoid">
          <ul className="text-sm">
            {k.exceptions.penalties.map((p) => <li key={p.currency}>{money(p.amount)} {p.currency}</li>)}
            {k.exceptions.penalties.length === 0 && <li className="text-muted-foreground">None.</li>}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">Actual penalties on non-compliance records detected in the period, by currency (never converted or added across currencies).</p>
        </Card>
      </div>

      {registers.length > 0 && (
        <Card title="Domain registers (current items)" className="print:break-inside-avoid">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1 font-medium">Domain</th><th scope="col" className="py-1 font-medium">Current</th><th scope="col" className="py-1 font-medium">Overdue</th><th scope="col" className="py-1 font-medium">Expired</th><th scope="col" className="py-1 font-medium">Expiring ≤ 60 d</th><th scope="col" className="py-1 font-medium">Awaiting verification</th><th scope="col" className="py-1 font-medium">Flagged</th></tr></thead>
              <tbody className="divide-y">
                {registers.map((d) => (
                  <tr key={d.domain}>
                    <td className="py-1.5">{isDomain(d.domain) ? <Link href={`/compliance/domains/${d.domain}`} className="underline">{DOMAIN_LABEL[d.domain]}</Link> : d.domain}</td>
                    <td>{d.current}</td><td className={d.overdue ? "font-semibold text-red-800" : ""}>{d.overdue}</td><td className={d.expired ? "font-semibold text-red-800" : ""}>{d.expired}</td><td>{d.expiring_60}</td><td>{d.awaiting_verification}</td><td className={d.flagged ? "font-semibold text-amber-800" : ""}>{d.flagged}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Only the domains and items your access opens; restricted items count only for cleared readers. Filtered by department only.</p>
        </Card>
      )}

      {canExport && (
        <Card title="Export" className="print:hidden">
          <p className="mb-2 text-xs text-muted-foreground">CSV, marked confidential, with the filters on top. Each export is recorded in the audit trail. Lists contain only the records your access opens.</p>
          <div className="flex flex-wrap gap-2 text-sm">
            {[["indicators", "Indicators"], ["activities", "Activities in the period"], ["obligations", "Obligations register"], ["exceptions", "Non-compliance"], ["commitments", "PSC commitments"]].map(([t, l]) => (
              <span key={t} className="inline-flex overflow-hidden rounded-md border">
                <span className="px-3 py-1.5">{l}</span>
                <a href={`/compliance/reports/export?type=${t}&format=xlsx${q ? `&${q}` : ""}`} className="border-l px-2 py-1.5 hover:bg-muted">Excel</a>
                <a href={`/compliance/reports/export?type=${t}${q ? `&${q}` : ""}`} className="border-l px-2 py-1.5 hover:bg-muted">CSV</a>
              </span>
            ))}
          </div>
        </Card>
      )}

      {(canVersion || versions.length > 0) && (
        <Card title={`Report versions · ${versions.length}`} className="print:hidden">
          <p className="mb-2 text-xs text-muted-foreground">A version freezes these figures as computed now (organisation-wide). It is approved by someone other than its author and never changes afterwards.</p>
          <ul className="mb-3 divide-y text-sm">
            {versions.map((s) => (
              <li key={s.id} className="py-1.5"><Link href={`/compliance/reports/versions/${s.id}`} className="font-medium hover:underline">{s.ref} · {s.title}</Link> <span className="text-xs text-muted-foreground">· {s.status} · {fmtDateTime(s.created_at)} by {s.created_by_name}{s.approved_by_name ? ` · approved by ${s.approved_by_name}` : ""}</span></li>
            ))}
            {versions.length === 0 && <li className="py-1.5 text-muted-foreground">None.</li>}
          </ul>
          {canVersion && <SnapshotForm filters={Object.fromEntries(Object.entries(f).map(([a, b]) => [a, b ?? ""]))} />}
        </Card>
      )}

      {canSchedule && (
        <Card title={`Scheduled reports · ${schedules.length}`} className="print:hidden">
          <ul className="mb-4 divide-y text-sm">
            {schedules.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{s.name}</span> <span className="text-xs text-muted-foreground">· {s.frequency} · {s.recipients.length} recipient{s.recipients.length === 1 ? "" : "s"}{Object.keys(s.filters).length ? ` · ${Object.entries(s.filters).map(([a, b]) => `${a} ${b}`).join(", ")}` : ""} · {s.active ? (s.last_sent_on ? `last sent ${fmtDate(s.last_sent_on)}` : "not sent yet") : "paused"}</span>
                </span>
                <ScheduleActions id={s.id} active={s.active} values={{ name: s.name, frequency: s.frequency, ...s.filters, recipients: s.recipients.join(",") }} />
              </li>
            ))}
            {schedules.length === 0 && <li className="py-2 text-muted-foreground">None.</li>}
          </ul>
          <ScheduleForm people={members.map((m) => ({ id: m.id, name: m.name }))} departments={settings.departments} categories={settings.categories} entities={settings.entities} assets={settings.assets} />
        </Card>
      )}

      <Card title="Definitions" className="print:break-inside-avoid">
        <dl className="grid gap-2 text-xs md:grid-cols-2">
          <div><dt className="font-semibold">Due activities</dt><dd className="text-muted-foreground">Activities whose original due date falls in the period and is not after today; cancelled activities are excluded. Extended due dates do not move an activity out of its period.</dd></div>
          <div><dt className="font-semibold">On-time compliance</dt><dd className="text-muted-foreground">Due activities verified (or remediated) with evidence submitted by the due date ÷ due activities. Shown as “—” when nothing was due.</dd></div>
          <div><dt className="font-semibold">Overdue</dt><dd className="text-muted-foreground">Activities in the period still open (scheduled, in progress, submitted, rejected or non-compliant) after their current due date.</dd></div>
          <div><dt className="font-semibold">Evidence complete</dt><dd className="text-muted-foreground">Verified activities with an approved submission carrying at least one file ÷ verified activities.</dd></div>
          <div><dt className="font-semibold">Ownership</dt><dd className="text-muted-foreground">Active obligations with a named owner ÷ active obligations.</dd></div>
          <div><dt className="font-semibold">PSC achieved</dt><dd className="text-muted-foreground">Commitments verified as achieved or partially achieved ÷ all commitments. “At risk” = open, not submitted and past due.</dd></div>
          <div><dt className="font-semibold">Scope</dt><dd className="text-muted-foreground">“All records” for readers with dashboard access to everything; otherwise the reader’s own obligations and those of the departments on their grant.</dd></div>
          <div><dt className="font-semibold">Freshness</dt><dd className="text-muted-foreground">Figures are computed live when the page opens; “last activity change” is the latest update to any activity.</dd></div>
        </dl>
      </Card>
    </div>
  );
}
