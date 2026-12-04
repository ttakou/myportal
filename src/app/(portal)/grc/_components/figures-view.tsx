import Link from "next/link";
import { KPI_DEFINITION, pct, type Figures, type Ratio } from "@/lib/grc/kpis";
import { Card, fmtDate, Heatmap } from "./bits";

/**
 * The dashboard body, shared by the live view, snapshots and the printable
 * report. Every figure shows its numerator and denominator; a zero
 * denominator reads N/A, and an area outside the reader's access reads
 * "Not available" rather than a misleading zero.
 */

function Tile({ label, value, note, help, tone }: { label: string; value: string | number; note: string; help: string; tone?: string }) {
  return (
    <div className="rounded-lg border bg-card p-4 print:break-inside-avoid">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-3xl font-semibold tabular-nums ${tone ?? ""}`}>{value}</p>
      <p className="mt-1 text-xs">{note}</p>
      <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{help}</p>
    </div>
  );
}

const ratioNote = (r: Ratio | null, unit: string) => (r ? (r.den === 0 ? `nothing ${unit} in the period` : `${r.num} of ${r.den}`) : "outside your access");

export function FiguresView({ f, registerQuery }: { f: Figures; /** Register filters for drill-down from the heatmap (live view only). */ registerQuery?: string }) {
  const points = f.heatmap.flatMap((c) => Array.from({ length: c.count }, () => ({ likelihood: c.l, impact: c.i })));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          label="Above appetite"
          value={f.above_appetite.count}
          note={`${f.above_appetite.exceptions} accepted exception${f.above_appetite.exceptions === 1 ? "" : "s"} shown apart`}
          help={KPI_DEFINITION.above_appetite}
          tone={f.above_appetite.count ? "text-orange-800" : ""}
        />
        <Tile label="Risk review compliance" value={pct(f.review_compliance)} note={ratioNote(f.review_compliance, "due")} help={KPI_DEFINITION.review_compliance} />
        <Tile
          label="Audit plan completion"
          value={f.audit_plan_completion ? pct(f.audit_plan_completion) : "Not available"}
          note={ratioNote(f.audit_plan_completion, "due")}
          help={KPI_DEFINITION.audit_plan_completion}
        />
        <Tile
          label="Overdue actions"
          value={f.overdue_actions ? f.overdue_actions.count : "Not available"}
          note={f.overdue_actions ? `as of ${fmtDate(f.as_of)}` : "outside your access"}
          help={KPI_DEFINITION.overdue_actions}
          tone={f.overdue_actions?.count ? "text-red-800" : ""}
        />
        <Tile label="On-time closure" value={f.on_time_closure ? pct(f.on_time_closure) : "Not available"} note={ratioNote(f.on_time_closure, "closed")} help={KPI_DEFINITION.on_time_closure} />
        <Tile
          label="Control effectiveness"
          value={f.control_effectiveness ? pct(f.control_effectiveness) : "Not available"}
          note={f.control_effectiveness ? `${ratioNote(f.control_effectiveness, "tested")} · ${f.control_effectiveness.not_tested} not tested` : "outside your access"}
          help={KPI_DEFINITION.control_effectiveness}
        />
        <Tile label="Repeat findings" value={f.repeat_findings ? pct(f.repeat_findings) : "Not available"} note={ratioNote(f.repeat_findings, "released")} help={KPI_DEFINITION.repeat_findings} />
        <Tile label="Compliance timeliness" value="N/A" note="compliance module not live yet" help={KPI_DEFINITION.compliance_timeliness} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Residual risk heatmap" className="print:break-inside-avoid">
          {f.risks_counted ? <Heatmap points={points} query={registerQuery} /> : <p className="text-sm text-muted-foreground">No risk with an approved assessment matches these filters.</p>}
          <p className="mt-2 text-xs text-muted-foreground">
            {f.risks_counted} risk{f.risks_counted === 1 ? "" : "s"} with an approved assessment.
            {f.pending_drafts > 0 && ` ${f.pending_drafts} assessment${f.pending_drafts === 1 ? "" : "s"} awaiting approval ${f.pending_drafts === 1 ? "is" : "are"} not counted (draft figures).`}
          </p>
        </Card>
        <Card title={`Above appetite · ${f.above_appetite.items.length}`} className="print:break-inside-avoid">
          {f.above_appetite.items.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1.5 font-medium">Risk</th>
                    <th scope="col" className="py-1.5 font-medium">Department</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Score / appetite</th>
                    <th scope="col" className="py-1.5 font-medium">Exception</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {f.above_appetite.items.map((x) => (
                    <tr key={x.id}>
                      <td className="py-1.5"><Link href={`/grc/risks/${x.id}`} className="hover:underline">{x.ref} · {x.title}</Link></td>
                      <td className="py-1.5">{x.department}</td>
                      <td className="py-1.5 text-right tabular-nums">{x.score} / {x.tolerance}</td>
                      <td className="py-1.5 text-xs">{x.accepted ? "Accepted with authority" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">None.</p>
          )}
        </Card>
      </div>

      {f.overdue_actions && (
        <Card title={`Overdue actions · ${f.overdue_actions.count}`} className="print:break-inside-avoid">
          {f.overdue_actions.items.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1.5 font-medium">Action</th>
                    <th scope="col" className="py-1.5 font-medium">Department · owner</th>
                    <th scope="col" className="py-1.5 font-medium">Original due</th>
                    <th scope="col" className="py-1.5 font-medium">Current approved due</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Days late</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {f.overdue_actions.items.map((x) => (
                    <tr key={x.id}>
                      <td className="py-1.5"><Link href={`/grc/actions/${x.id}`} className="hover:underline">{x.ref} · {x.title}</Link></td>
                      <td className="py-1.5">{x.department} · {x.owner}</td>
                      <td className="py-1.5">{fmtDate(x.original_due)}</td>
                      <td className="py-1.5">{fmtDate(x.current_due)}</td>
                      <td className="py-1.5 text-right font-semibold tabular-nums text-red-800">{x.days_late}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No overdue action.</p>
          )}
        </Card>
      )}

      {f.actions_by_department && (
        <Card title="Action status by department" className="print:break-inside-avoid">
          {f.actions_by_department.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1.5 font-medium">Department</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Open</th>
                    <th scope="col" className="py-1.5 text-right font-medium">In progress</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Awaiting verification</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Overdue</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Closed in period</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {f.actions_by_department.map((d) => (
                    <tr key={d.department}>
                      <td className="py-1.5">{d.department}</td>
                      <td className="py-1.5 text-right tabular-nums">{d.open}</td>
                      <td className="py-1.5 text-right tabular-nums">{d.in_progress}</td>
                      <td className="py-1.5 text-right tabular-nums">{d.submitted}</td>
                      <td className={`py-1.5 text-right tabular-nums ${d.overdue ? "font-semibold text-red-800" : ""}`}>{d.overdue}</td>
                      <td className="py-1.5 text-right tabular-nums">{d.closed_in_period}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No actions yet.</p>
          )}
        </Card>
      )}
    </div>
  );
}

/** Live / draft / approved, in words and colour, on screen and on paper. */
export function FiguresState({ state }: { state: "live" | "draft" | "approved" }) {
  const map = {
    live: ["Live figures — not approved", "border-sky-300 bg-sky-50 text-sky-900"],
    draft: ["DRAFT snapshot — awaiting approval", "border-amber-300 bg-amber-50 text-amber-900"],
    approved: ["Approved period-end figures", "border-green-300 bg-green-50 text-green-900"],
  } as const;
  const [text, tone] = map[state];
  return <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{text}</span>;
}
