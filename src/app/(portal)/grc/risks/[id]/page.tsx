import Link from "next/link";
import { notFound } from "next/navigation";
import { can, grcLog, level, requireGrc } from "@/lib/grc/access";
import { CATEGORIES, getRiskHistory, getRisk, getSettings, listPeople, type HistoryEntry } from "@/lib/grc/data";
import { aboveAppetite } from "@/lib/grc/scoring";
import { editable, riskActions } from "@/lib/grc/workflow";
import { RiskForm } from "../../_components/risk-form";
import { AssessmentForm } from "../../_components/assessment-form";
import { WorkflowPanel } from "../../_components/workflow-panel";
import { Card, fmtDate, fmtDateTime, Lifecycle, RatingBadge, ResultBadge } from "../../_components/bits";
import { controlsOfRisk, listControls } from "@/lib/grc/controls-data";
import { isFailed, overallResult } from "@/lib/grc/controls";
import { LinkControlToRisk, UnlinkButton } from "../../_components/control-forms";
import { listActions } from "@/lib/grc/actions-data";
import { ACTION_STATUS_LABEL, isOverdue } from "@/lib/grc/actions";

const HIDDEN = new Set(["id", "tenant_id", "risk_id", "updated_at", "created_at", "inherent_score", "residual_score", "target_score"]);

function describe(h: HistoryEntry): string {
  if (h.event === "workflow" || h.event === "view" || h.event === "export") return h.detail ?? h.event;
  const what = h.entity === "grc_risk_assessments" ? "assessment" : "risk";
  if (h.event === "create") return `Created the ${what}`;
  const keys = Object.keys(h.after ?? h.before ?? {}).filter((k) => !HIDDEN.has(k));
  if (!keys.length) return `Updated the ${what}`;
  return `${what === "assessment" ? "Assessment" : "Risk"}: ${keys
    .slice(0, 6)
    .map((k) => `${k.replace(/_/g, " ")} ${JSON.stringify(h.before?.[k] ?? null)} → ${JSON.stringify(h.after?.[k] ?? null)}`)
    .join("; ")}${keys.length > 6 ? "; …" : ""}`;
}

export default async function RiskRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireGrc(`/grc/risks/${id}`);
  const risk = await getRisk(id);
  if (!risk) notFound();
  await grcLog("view", "grc_risks", risk.id, risk.ref, "Opened the risk record");
  const seeControls = level(access, "controls.view") !== "none";
  const seeActions = level(access, "actions.view") !== "none";
  const actionsForRisk = seeActions ? await listActions({ riskId: risk.id }) : [];
  const todayIso = new Date().toISOString().slice(0, 10);
  const [people, settings, history, linkedControls, allControls] = await Promise.all([
    listPeople(),
    getSettings(),
    getRiskHistory(risk.id),
    seeControls ? controlsOfRisk(risk.id) : Promise.resolve([]),
    seeControls && can(access, "risks.edit", risk.department, risk.owner_id) ? listControls() : Promise.resolve([]),
  ]);
  const lastResult = (c: (typeof linkedControls)[number]) => (c.latest.overall ? overallResult(c.latest.overall.design_result, c.latest.overall.operating_result) : null);
  const failing = linkedControls.filter((c) => {
    const r = lastResult(c);
    return (r && isFailed(r)) || c.deficiencies.some((d) => d.status !== "closed");
  });
  // Linking a control is allowed whatever the risk's stage; it is recorded like every change.
  const canLink = can(access, "risks.edit", risk.department, risk.owner_id);
  const linkedIds = new Set(linkedControls.map((c) => c.id));
  const linkable = allControls.filter((c) => c.status === "active" && !linkedIds.has(c.id)).map((c) => ({ id: c.id, label: `${c.ref} · ${c.title} (${c.department})` }));

  const canEdit = can(access, "risks.edit", risk.department, risk.owner_id) && editable(risk.status);
  const working = risk.draft ?? risk.current;
  const checks = riskActions({
    status: risk.status,
    actorId: access.userId,
    submittedBy: risk.submitted_by,
    approvedBy: risk.approved_by,
    draftAssessedBy: risk.draft?.assessed_by ?? null,
    hasDraftAssessment: !!risk.draft,
    treatment: risk.treatment,
    treatmentDue: risk.treatment_due,
    residualScore: working?.residual_score ?? null,
    appetite: settings.appetite,
    can: {
      edit: can(access, "risks.edit", risk.department, risk.owner_id),
      approve: can(access, "risks.approve", risk.department, risk.owner_id),
      review: level(access, "risks.review") === "all",
      accept: level(access, "risks.accept") !== "none",
    },
  });
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const departments = [...new Set([...settings.departments, risk.department])];
  const above = aboveAppetite(working?.residual_score, settings.appetite);

  return (
    <div className="space-y-4">
      <Link href="/grc/risks" className="text-sm text-muted-foreground hover:underline">← Risk register</Link>
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-card p-4">
        <div>
          <p className="text-xs text-muted-foreground">{risk.ref} · {risk.department}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{risk.title}</h1>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span>Owner: <strong className="text-foreground">{risk.owner_name}</strong></span>
            <span>Last update: {fmtDateTime(risk.updated_at)}</span>
            <span>Next review: {fmtDate(risk.next_review)}</span>
            {risk.approved_by && <span>Approved by {nameOf.get(risk.approved_by) ?? "—"}</span>}
            {risk.reviewed_by && <span>Reviewed by {nameOf.get(risk.reviewed_by) ?? "—"}</span>}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 text-right text-sm">
          <span className="text-xs text-muted-foreground">Residual{risk.current ? ` (v${risk.current.version} approved)` : " (draft)"}</span>
          <RatingBadge score={working?.residual_score} className="text-sm" />
          {above && <span className="text-xs font-medium text-orange-800">At or above appetite ({settings.appetite})</span>}
        </div>
      </header>
      <Lifecycle status={risk.status} />
      {risk.closure_reason && <p className="rounded-md bg-muted p-3 text-sm">Closed: {risk.closure_reason}</p>}

      {failing.length > 0 && risk.status === "active" && (
        <p role="status" className="rounded-md border border-orange-300 bg-orange-50 p-3 text-sm text-orange-950">
          <strong>Reassessment recommended.</strong> {failing.map((c) => c.ref).join(", ")} failed testing or has an open deficiency. The approved score above is unchanged until the risk is reassessed.
        </p>
      )}

      <Card title="Next step">
        <WorkflowPanel riskId={risk.id} checks={checks} />
      </Card>

      {seeControls && (
        <Card title={`Controls · ${linkedControls.length}`}>
          <ul className="mb-3 divide-y text-sm">
            {linkedControls.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  <Link href={`/grc/controls/${c.id}`} className="font-medium hover:underline">{c.ref} · {c.title}</Link>
                  {c.is_key && <span className="ml-1.5 rounded border px-1 text-[10px] font-semibold">KEY</span>}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <ResultBadge result={lastResult(c)} />
                  {c.deficiencies.some((d) => d.status !== "closed") && <span className="font-semibold text-red-900">open deficiency</span>}
                  {canLink && <UnlinkButton linkId={c.link_id} riskId={risk.id} controlId={c.id} />}
                </span>
              </li>
            ))}
            {linkedControls.length === 0 && <li className="py-1.5 text-muted-foreground">No control linked yet.</li>}
          </ul>
          {canLink && linkable.length > 0 && <LinkControlToRisk riskId={risk.id} controls={linkable} />}
        </Card>
      )}

      {seeActions && (
        <Card title={`Actions · ${actionsForRisk.filter((x) => x.status !== "closed").length} open`}>
          <ul className="mb-2 divide-y text-sm">
            {actionsForRisk.map((x) => (
              <li key={x.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <Link href={`/grc/actions/${x.id}`} className="hover:underline">{x.ref} · {x.title}</Link>
                <span className="text-xs text-muted-foreground">
                  {ACTION_STATUS_LABEL[x.status]} · due {fmtDate(x.current_due)}
                  {isOverdue(x, todayIso) && <strong className="ml-1 text-red-900">overdue</strong>}
                </span>
              </li>
            ))}
            {actionsForRisk.length === 0 && <li className="py-1.5 text-muted-foreground">No action yet.</li>}
          </ul>
          {level(access, "actions.edit") !== "none" && (
            <Link href={`/grc/actions/new?risk=${risk.id}`} className="text-sm font-medium underline">+ New action for this risk</Link>
          )}
        </Card>
      )}

      <Card title="Assessment">
        <AssessmentForm
          riskId={risk.id}
          disabled={!canEdit}
          version={
            risk.draft
              ? `Draft v${risk.draft.version} by ${nameOf.get(risk.draft.assessed_by) ?? "—"} — becomes official when approved by someone else.`
              : risk.current
                ? `Approved v${risk.current.version}${canEdit ? " — saving starts a new draft version; the approved one is kept." : " — locked. Start a reassessment to change it."}`
                : "No assessment yet."
          }
          initial={{
            inherent: working ? [working.inherent_l, working.inherent_i] : [3, 3],
            residual: working ? [working.residual_l, working.residual_i] : [2, 3],
            target: working?.target_l && working.target_i ? [working.target_l, working.target_i] : null,
            impacts: (working?.impacts ?? {}) as Record<string, number | null>,
            rationale: risk.draft?.rationale ?? "",
          }}
        />
        {risk.assessments.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <p className="mb-1 text-xs font-semibold text-muted-foreground">Versions (approved ones are locked)</p>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 font-medium">Version</th>
                  <th scope="col" className="py-1 font-medium">Status</th>
                  <th scope="col" className="py-1 font-medium">Inherent</th>
                  <th scope="col" className="py-1 font-medium">Residual</th>
                  <th scope="col" className="py-1 font-medium">Target</th>
                  <th scope="col" className="py-1 font-medium">Assessed by</th>
                  <th scope="col" className="py-1 font-medium">Approved by</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {risk.assessments.map((a) => (
                  <tr key={a.id}>
                    <td className="py-1.5">v{a.version} · matrix {a.matrix_version}</td>
                    <td className="py-1.5 capitalize">{a.status}</td>
                    <td className="py-1.5"><RatingBadge score={a.inherent_score} /></td>
                    <td className="py-1.5"><RatingBadge score={a.residual_score} /></td>
                    <td className="py-1.5"><RatingBadge score={a.target_score} /></td>
                    <td className="py-1.5">{nameOf.get(a.assessed_by) ?? "—"}, {fmtDate(a.assessed_at)}</td>
                    <td className="py-1.5">{a.approved_by ? `${nameOf.get(a.approved_by) ?? "—"}, ${fmtDate(a.approved_at)}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Details">
        {!canEdit && <p className="mb-3 text-xs text-muted-foreground">Details can change only while drafting or reassessing, by someone allowed to edit this risk.</p>}
        <RiskForm
          riskId={risk.id}
          disabled={!canEdit}
          people={people}
          departments={departments}
          categories={CATEGORIES}
          initial={{
            title: risk.title,
            department: risk.department,
            category: risk.category,
            objective: risk.objective ?? "",
            cause: risk.cause,
            event: risk.event,
            consequence: risk.consequence,
            ownerId: risk.owner_id,
            treatment: risk.treatment ?? "",
            treatmentPlan: risk.treatment_plan ?? "",
            treatmentDue: risk.treatment_due ?? "",
          }}
        />
      </Card>

      <Card title="History">
        {history.length ? (
          <ol className="space-y-2 text-sm">
            {history.map((h, i) => (
              <li key={i} className="flex flex-wrap gap-x-3 border-b pb-2 last:border-0">
                <span className="w-40 shrink-0 text-xs text-muted-foreground">{fmtDateTime(h.at)}</span>
                <span className="w-40 shrink-0 font-medium">{h.actor}</span>
                <span className="min-w-0 flex-1 break-words text-muted-foreground">{describe(h)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">No history yet.</p>
        )}
      </Card>
    </div>
  );
}
