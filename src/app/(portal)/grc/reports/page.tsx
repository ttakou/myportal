import Link from "next/link";
import { can, grcLog, level, requireGrcCap } from "@/lib/grc/access";
import { CATEGORIES, CATEGORY_LABEL, getSettings, listPeople } from "@/lib/grc/data";
import { computeFigures, describeFilter, filterQuery, parseFilter } from "@/lib/grc/kpis";
import { listSchedules, listSnapshots, loadKpiInput } from "@/lib/grc/reports-data";
import { RATING_LABEL } from "@/lib/grc/scoring";
import { LIFECYCLE, STATUS_LABEL, type RiskStatus } from "@/lib/grc/workflow";
import { Card, fmtDate, fmtDateTime } from "../_components/bits";
import { FiguresState, FiguresView } from "../_components/figures-view";
import { CategoryAppetiteForm, ScheduleForm, SnapshotForm } from "../_components/report-forms";

type SP = Promise<Record<string, string | undefined>>;
const field = "rounded-md border bg-background px-3 py-2 text-sm";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";

/**
 * Executive dashboard and reports (specification §08–09). Figures are
 * computed from the records the reader may see, for the filters chosen;
 * drill-down links open only records their access allows.
 */
export default async function Reports({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireGrcCap("/grc/reports", "reports.view");
  const today = new Date().toISOString().slice(0, 10);
  const f = parseFilter(sp, today);
  const settings = await getSettings();
  const [input, snapshots, schedules, people] = await Promise.all([
    loadKpiInput(access, today, settings.appetite, settings.categoryAppetite),
    listSnapshots(),
    level(access, "reports.approve") !== "none" ? listSchedules() : Promise.resolve([]),
    listPeople(),
  ]);
  const figures = computeFigures(input, f);
  const filterText = describeFilter(f, { category: (c) => CATEGORY_LABEL[c] ?? c, status: (s) => STATUS_LABEL[s as RiskStatus] ?? s });
  await grcLog("view", "reports", null, null, `Dashboard — ${filterText}`);

  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const depts = [...new Set([...settings.departments, ...input.risks.map((r) => r.department)])].filter((d) => can(access, "reports.view", d, null)).sort();
  const q = filterQuery(f);
  const query = Object.fromEntries(new URLSearchParams(q));
  const registerQuery = new URLSearchParams({
    status: f.status || "active",
    ...(f.dept ? { dept: f.dept } : {}),
    ...(f.category ? { category: f.category } : {}),
    ...(f.severity ? { rating: f.severity } : {}),
  }).toString();
  const canExport = level(access, "reports.export") !== "none";
  const approveLevel = level(access, "reports.approve");
  const approveDepts = depts.filter((d) => can(access, "reports.approve", d, null));
  const scopeText = (d: string[] | null) => (d ? d.join(", ") : "Whole organisation");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
          <p className="text-sm text-muted-foreground">Figures for the records you may see. Opening and exporting reports is recorded in the audit trail.</p>
        </div>
        <FiguresState state="live" />
      </div>

      <Card title="Filters">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className={label}>From<input type="date" name="from" defaultValue={f.from} className={field} /></label>
          <label className={label}>To<input type="date" name="to" defaultValue={f.to} className={field} /></label>
          <label className={label}>
            Department
            <select name="dept" defaultValue={f.dept ?? ""} className={field}>
              <option value="">All you may see</option>
              {depts.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label className={label}>
            Category
            <select name="category" defaultValue={f.category ?? ""} className={field}>
              <option value="">All</option>
              {CATEGORIES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className={label}>
            Severity
            <select name="severity" defaultValue={f.severity ?? ""} className={field}>
              <option value="">All</option>
              {Object.entries(RATING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className={label}>
            Risk status
            <select name="status" defaultValue={f.status ?? "active"} className={field}>
              <option value="active">Active (approved)</option>
              <option value="open">All open</option>
              {LIFECYCLE.filter((s) => s !== "active").map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </label>
          <button type="submit" className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Apply</button>
          <Link href="/grc/reports" className="py-2 text-sm text-muted-foreground hover:underline">Reset</Link>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">Current: {filterText}.</p>
      </Card>

      {canExport && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground">Export these figures:</span>
          <a href={`/grc/reports/export?format=xlsx&${q}`} className="font-medium underline">Excel</a>
          <a href={`/grc/reports/export?format=csv&${q}`} className="font-medium underline">CSV</a>
          <Link href={`/grc/reports/print?${q}`} className="font-medium underline">PDF (print)</Link>
        </div>
      )}

      <FiguresView f={figures} registerQuery={registerQuery} />

      <Card title="Period-end snapshots">
        <SnapshotForm query={query} defaultLabel={`${f.dept ?? "Enterprise"} — ${f.from} to ${f.to}`} />
        <ul className="mt-4 divide-y text-sm">
          {snapshots.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link href={`/grc/reports/snapshots/${s.id}`} className="font-medium hover:underline">{s.ref} · {s.label}</Link>
              <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {fmtDate(s.period_from)} – {fmtDate(s.period_to)} · {scopeText(s.departments)} · taken by {nameOf.get(s.created_by) ?? "—"} {fmtDateTime(s.created_at)}
                <FiguresState state={s.status} />
              </span>
            </li>
          ))}
          {snapshots.length === 0 && <li className="py-2 text-muted-foreground">No snapshot you may see yet.</li>}
        </ul>
      </Card>

      {approveLevel !== "none" && (
        <Card title="Scheduled delivery">
          <ul className="mb-4 space-y-4">
            {schedules.map((s) => (
              <li key={s.id} className="rounded-md border p-3">
                <p className="mb-2 text-xs text-muted-foreground">
                  {s.active ? "Active" : "Paused"} · {s.frequency === "weekly" ? "every Monday" : "on the 1st of each month"} · {scopeText(s.departments)} · last sent {fmtDate(s.last_sent_on)}
                </p>
                <ScheduleForm
                  people={people}
                  departments={approveDepts}
                  allOrg={approveLevel === "all"}
                  initial={{ id: s.id, name: s.name, frequency: s.frequency, dept: s.departments?.[0] ?? "", recipients: s.recipients, active: s.active }}
                />
              </li>
            ))}
          </ul>
          <h3 className="mb-2 text-sm font-semibold">New schedule</h3>
          <ScheduleForm people={people} departments={approveDepts} allOrg={approveLevel === "all"} />
        </Card>
      )}

      {level(access, "access.manage") === "all" && (
        <Card title="Risk appetite by category">
          <CategoryAppetiteForm categories={CATEGORIES.map(([k, v]) => [k, v])} values={settings.categoryAppetite} general={settings.appetite} />
        </Card>
      )}
    </div>
  );
}
