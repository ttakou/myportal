import { notFound } from "next/navigation";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getLcIndicator, getSettings, listClauseOptions, listContainerFiles, listMembers } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { LC_CATEGORY_LABEL, LC_RESULT_LABEL, LC_RESULT_TONE, LC_STATUS_LABEL, lcResult, MEASUREMENT_STATUS_LABEL } from "@/lib/compliance/governance";
import { Card, fmtDate, fmtDateTime } from "../../_components/ui";
import { CmpFileList } from "../../_components/file-list";
import { FileAttach } from "../../_components/stage2-forms";
import { DeleteTarget, LcIndicatorForm, LcIndicatorSteps, LcMeasurementForm, LcTargetForm, MeasurementSteps } from "../../_components/governance-forms";

const fmt = (n: number | null) => (n == null ? "—" : new Intl.NumberFormat("en-GB", { maximumFractionDigits: 4 }).format(n));

/** One local content indicator: definition, validation, targets by period, figures and their approval. */
export default async function LcWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmpCap(`/compliance/local-content/${id}`, "lc.view");
  const i = await getLcIndicator(id);
  if (!i) {
    await cmpLog("access_denied", "cmp_lc_indicators", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/local-content/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_lc_indicators", i.id, i.ref, "Opened the indicator");
  const supabase = createClient();
  const [{ data: manageable }, { data: reporter }, files, settings] = await Promise.all([
    supabase.rpc("cmp_lc_manageable", { p_id: i.id }),
    supabase.rpc("cmp_lc_reporter", { p_id: i.id }),
    listContainerFiles("lc_indicator", i.id),
    getSettings(),
  ]);
  const canManage = !!manageable;
  const canReport = !!reporter && i.status === "validated";
  const canValidate = level(access, "lc.validate") !== "none";
  const [clauses, members] = await Promise.all([canManage ? listClauseOptions() : Promise.resolve([]), canManage ? listMembers() : Promise.resolve([])]);
  const periods = [...new Set([...i.targets.map((t) => t.period_label), ...i.measurements.map((m) => m.period_label)])].sort().reverse();
  const values = { code: i.code, name: i.name, category: i.category, unit: i.unit, direction: i.direction, department: i.department, clause_id: i.clause_id ?? "", data_source: i.data_source ?? "", definition: i.definition, eligibility: i.eligibility ?? "", owner_id: i.owner_id ?? "" };

  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div>
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{i.ref}</span> · {i.code} · {LC_CATEGORY_LABEL[i.category]} · {i.department}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{i.name}</h1>
            <p className="mt-1 text-sm text-slate-300">Unit {i.unit} · target means {i.direction === "at_most" ? "at most" : "at least"} · source clause {i.clause_ref ?? "not linked"} · data {i.data_source ?? "—"}</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-sm">
            <span className="rounded-full bg-white px-2 py-0.5 text-xs text-slate-900">{LC_STATUS_LABEL[i.status]}</span>
            {i.validated_at && <span className="text-xs text-slate-300">validated by {i.validated_by_name}, {fmtDate(i.validated_at)}</span>}
          </div>
        </div>
        <dl className="grid gap-3 p-4 text-sm md:grid-cols-2">
          <div><dt className="text-xs text-muted-foreground">Calculation definition</dt><dd className="whitespace-pre-wrap">{i.definition}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Eligibility definition</dt><dd className="whitespace-pre-wrap">{i.eligibility ?? "—"}</dd></div>
        </dl>
        <div className="border-t p-3"><LcIndicatorSteps id={i.id} status={i.status} canValidate={canValidate && i.created_by !== access.userId} canRetire={canManage} /></div>
      </header>

      <Card title="By period">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1.5 font-medium">Period</th><th scope="col" className="py-1.5 font-medium">Target</th><th scope="col" className="py-1.5 font-medium">Figure</th><th scope="col" className="py-1.5 font-medium">Status</th><th scope="col" className="py-1.5 font-medium">Result</th><th scope="col" className="py-1.5 font-medium" /></tr></thead>
            <tbody className="divide-y">
              {periods.map((p) => {
                const t = i.targets.find((x) => x.period_label === p) ?? null;
                const ms = i.measurements.filter((x) => x.period_label === p);
                const cur = ms.find((x) => x.status !== "rejected") ?? null;
                const r = lcResult(i.direction, t?.target ?? null, cur);
                return (
                  <tr key={p} className="align-top">
                    <td className="py-2 font-medium">{p}</td>
                    <td className="py-2 text-xs">{t ? <>{fmt(t.target)} {i.unit} {canManage && !ms.some((x) => x.status === "approved") && <DeleteTarget indicatorId={i.id} id={t.id} />}{t.note && <span className="block text-muted-foreground">{t.note}</span>}</> : "—"}</td>
                    <td className="py-2 text-xs">
                      {cur ? <>{fmt(cur.actual)} {i.unit}{cur.numerator != null && cur.denominator != null && <span className="block text-muted-foreground">{fmt(cur.numerator)} / {fmt(cur.denominator)}</span>}<span className="block text-muted-foreground">{cur.source_ref ?? ""}{cur.imported ? " · imported" : ""} · {cur.submitted_by_name}, {fmtDateTime(cur.submitted_at)}</span></> : "—"}
                      {ms.filter((x) => x.status === "rejected").map((x) => <span key={x.id} className="block text-muted-foreground line-through">{fmt(x.actual)} rejected: {x.review_note}</span>)}
                    </td>
                    <td className="py-2 text-xs">{cur ? MEASUREMENT_STATUS_LABEL[cur.status] : "—"}{cur?.reviewed_by_name && <span className="block text-muted-foreground">{cur.reviewed_by_name}</span>}</td>
                    <td className={`py-2 text-xs ${LC_RESULT_TONE[r]}`}>{LC_RESULT_LABEL[r]}</td>
                    <td className="py-2 text-right">{cur?.status === "submitted" && <MeasurementSteps indicatorId={i.id} id={cur.id} canReview={canValidate && cur.submitted_by !== access.userId} canWithdraw={cur.submitted_by === access.userId || canManage} />}</td>
                  </tr>
                );
              })}
              {periods.length === 0 && <tr><td colSpan={6} className="py-3 text-muted-foreground">No target or figure yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {canReport && <Card title="Report a figure"><LcMeasurementForm indicatorId={i.id} /></Card>}
          {i.status === "draft" && <p className="text-sm text-amber-800">Figures can be reported once the definition is validated.</p>}
          {canManage && i.status !== "retired" && <Card title="Set a target"><LcTargetForm indicatorId={i.id} /></Card>}
          {canManage && i.status !== "retired" && (
            <Card title="Definition">
              <LcIndicatorForm id={i.id} initial={values} departments={[i.department, ...settings.departments.filter((d) => d !== i.department)]} clauses={clauses} people={members.map((m) => ({ id: m.id, name: m.name }))} />
            </Card>
          )}
        </div>
        <Card title={`Supporting extracts · ${files.length}`}>
          <CmpFileList files={files} />
          {!!reporter && <div className="mt-3"><FileAttach container="lc_indicator" id={i.id} back={`/compliance/local-content/${i.id}`} text="Attach an approved extract" /></div>}
        </Card>
      </div>
    </div>
  );
}
