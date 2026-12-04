import Link from "next/link";
import { notFound } from "next/navigation";
import { grcLog, level, requireGrcCap } from "@/lib/grc/access";
import { getEngagement, getEngagementHistory, listPlans, listUniverse } from "@/lib/grc/audit-data";
import { getSettings, listPeople, listRisks, type HistoryEntry } from "@/lib/grc/data";
import { listControls } from "@/lib/grc/controls-data";
import { createClient } from "@/lib/supabase/server";
import {
  AGREEMENT_LABEL,
  ENGAGEMENT_FLOW,
  ENGAGEMENT_LABEL,
  engagementEditable,
  engagementSteps,
  FINDING_FIELD_LABEL,
  FINDING_RATING_LABEL,
  FINDING_STATUS_LABEL,
  missingFindingFields,
  WORKPAPER_KIND_LABEL,
  WORKPAPER_STATUS_LABEL,
} from "@/lib/grc/audit";
import { cn } from "@/lib/utils";
import { Card, fmtDate, fmtDateTime } from "../../_components/bits";
import {
  EngagementForm,
  EngagementStepPanel,
  FindingActions,
  FindingEditor,
  ReportEditor,
  ReviewNoteActions,
  WorkpaperActions,
  WorkpaperEditor,
} from "../../_components/audit-forms";
import { RestrictedBanner } from "../_tabs";

const ENTITY: Record<string, string> = { grc_engagements: "Engagement", grc_workpapers: "Working paper", grc_review_notes: "Review note", grc_findings: "Finding", grc_audit_reports: "Report" };
const HIDDEN = new Set(["id", "tenant_id", "engagement_id", "updated_at", "created_at", "content", "snapshot"]);
function describe(h: HistoryEntry): string {
  if (h.event === "workflow" || h.event === "view") return h.detail ?? h.event;
  const what = ENTITY[h.entity] ?? h.entity;
  const ref = (h.after?.ref ?? h.before?.ref) as string | undefined;
  if (h.event === "create") return `${what}${ref ? ` ${ref}` : ""} created`;
  if (h.event === "delete") return `${what} removed`;
  const keys = Object.keys(h.after ?? {}).filter((k) => !HIDDEN.has(k));
  return `${what}: ${keys.slice(0, 5).map((k) => `${k.replace(/_/g, " ")} → ${JSON.stringify(h.after?.[k] ?? null).slice(0, 60)}`).join("; ")}${Object.keys(h.after ?? {}).includes("content") ? " (content edited)" : ""}`;
}

export default async function EngagementWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireGrcCap(`/grc/audit/${id}`, "audit.view");
  const x = await getEngagement(id);
  if (!x) notFound();
  const { engagement: e, papers, findings, reports } = x;
  await grcLog("view", "grc_engagements", e.id, e.ref, "Opened the engagement workspace");
  const supabase = createClient();
  const [people, settings, plans, universe, history, risks, controls, { data: prior }] = await Promise.all([
    listPeople(),
    getSettings(),
    listPlans(),
    listUniverse(),
    getEngagementHistory(e.id),
    listRisks(),
    listControls(),
    supabase.from("grc_findings").select("id, ref, title, engagement:grc_engagements(ref)").neq("engagement_id", e.id).neq("status", "draft").limit(500),
  ]);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const canEdit = level(access, "audit.edit") !== "none";
  const canApprove = level(access, "audit.approve") !== "none";
  const editable = engagementEditable(e.status) && canEdit;
  const steps = engagementSteps({
    status: e.status,
    actorId: access.userId,
    leadId: e.lead_id,
    can: { edit: canEdit, approve: canApprove },
    papersOpen: papers.filter((p) => p.status !== "signed_off").length,
    notesOpen: papers.reduce((n, p) => n + p.notes.filter((r) => !r.resolved_at).length, 0),
    findingsDraft: findings.filter((f) => f.status === "draft").length,
    findingsAwaitingResponse: findings.filter((f) => f.status === "released").length,
    findingsOpen: findings.filter((f) => f.status !== "closed").length,
    hasFinalReport: reports.some((r) => r.status === "final"),
  });
  const at = ENGAGEMENT_FLOW.indexOf(e.status);
  const finalReport = reports.find((r) => r.status === "final");
  const draftReport = reports.find((r) => r.status === "draft");
  const releaseStage = ["draft_report", "mgmt_response"].includes(e.status);
  const issueWhy =
    e.status !== "mgmt_response"
      ? "The report is issued at the Management response stage."
      : !canApprove
        ? "Needs audit approval authority."
        : e.lead_id === access.userId
          ? "The lead auditor cannot issue their own report."
          : findings.some((f) => f.status === "draft" || f.status === "released")
            ? "Every finding needs management's response first."
            : !draftReport?.summary.trim()
              ? "Write and save the summary first."
              : undefined;
  const riskOpts = risks.map((r) => ({ id: r.id, label: `${r.ref} · ${r.title}` }));
  const controlOpts = controls.map((c) => ({ id: c.id, label: `${c.ref} · ${c.title}` }));
  const priorOpts = ((prior ?? []) as Record<string, any>[]).map((f) => {
    const en = Array.isArray(f.engagement) ? f.engagement[0] : f.engagement;
    return { id: String(f.id), label: `${en?.ref ?? ""} ${f.ref} · ${f.title}` };
  });
  const departments = [...new Set([...settings.departments, e.department])];

  return (
    <div className="space-y-4">
      <RestrictedBanner />
      <Link href="/grc/audit" className="text-sm text-muted-foreground hover:underline">← Audit workspace</Link>
      <header className="rounded-lg border bg-card p-4">
        <p className="text-xs text-muted-foreground">{e.ref} · {e.department}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{e.title}</h1>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>Lead: <strong className="text-foreground">{nameOf.get(e.lead_id) ?? "—"}</strong></span>
          <span>Reviewer: <strong className="text-foreground">{e.reviewer_id ? nameOf.get(e.reviewer_id) ?? "—" : "not set"}</strong></span>
          <span>Planned {fmtDate(e.planned_start)} – {fmtDate(e.planned_end)}</span>
          <span>Last update: {fmtDateTime(e.updated_at)}</span>
        </p>
        {e.status_note && <p className="mt-2 text-sm">Note: {e.status_note}</p>}
      </header>
      <ol aria-label="Engagement lifecycle" className="flex flex-wrap gap-1.5 text-xs">
        {ENGAGEMENT_FLOW.map((s, i) => (
          <li key={s} aria-current={s === e.status ? "step" : undefined} className={cn("rounded-full border px-2.5 py-1", s === e.status ? "border-primary bg-primary/10 font-semibold" : i < at ? "bg-muted" : "text-muted-foreground")}>
            {i < at ? "✓ " : ""}{ENGAGEMENT_LABEL[s]}{s === e.status ? " (current)" : ""}
          </li>
        ))}
        {e.status === "cancelled" && <li className="rounded-full border border-destructive px-2.5 py-1 font-semibold text-destructive">Cancelled</li>}
      </ol>

      <Card title="Next step"><EngagementStepPanel id={e.id} steps={steps} /></Card>

      <Card title={`Working papers · ${papers.filter((p) => p.status === "signed_off").length} of ${papers.length} signed off`}>
        <ul className="space-y-3">
          {papers.map((p) => (
            <li key={p.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{p.ref} · {p.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {WORKPAPER_KIND_LABEL[p.kind] ?? p.kind} · {WORKPAPER_STATUS_LABEL[p.status]} · prepared by {nameOf.get(p.prepared_by) ?? "—"}
                    {p.signed_off_by ? ` · signed off by ${nameOf.get(p.signed_off_by) ?? "—"} ${fmtDate(p.signed_off_at)}` : ""}
                  </p>
                </div>
              </div>
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-muted-foreground">Content{p.evidence_note ? ` · evidence: ${p.evidence_note}` : ""}</summary>
                {editable && p.status !== "signed_off" ? (
                  <div className="mt-2"><WorkpaperEditor engagementId={e.id} id={p.id} initial={{ title: p.title, kind: p.kind, content: p.content, evidenceNote: p.evidence_note ?? "" }} /></div>
                ) : (
                  <pre className="mt-2 whitespace-pre-wrap rounded bg-muted p-2 text-xs">{p.content || "—"}</pre>
                )}
              </details>
              {p.notes.length > 0 && (
                <ul className="mt-2 space-y-1.5 border-l-2 pl-3 text-sm">
                  {p.notes.map((n) => (
                    <li key={n.id}>
                      <span className={n.resolved_at ? "text-muted-foreground line-through" : ""}>{n.note}</span>
                      <span className="text-xs text-muted-foreground"> — {nameOf.get(n.author_id) ?? "—"}{n.resolved_at ? `, resolved ${fmtDate(n.resolved_at)}` : ", open"}</span>
                      {n.response && <span className="block text-xs">Response: {n.response}</span>}
                      {(canEdit || canApprove) && <ReviewNoteActions engagementId={e.id} noteId={n.id} resolved={!!n.resolved_at} canResolve={n.author_id === access.userId || canApprove} />}
                    </li>
                  ))}
                </ul>
              )}
              {(canEdit || canApprove) && engagementEditable(e.status) && (
                <div className="mt-2">
                  <WorkpaperActions
                    engagementId={e.id}
                    id={p.id}
                    status={p.status}
                    canNote={p.status !== "signed_off"}
                    canSignOff={p.prepared_by !== access.userId && !p.notes.some((n) => !n.resolved_at)}
                    signOffWhy={p.prepared_by === access.userId ? "You prepared this paper; someone else signs it off." : p.notes.some((n) => !n.resolved_at) ? "Resolve its review notes first." : undefined}
                  />
                </div>
              )}
            </li>
          ))}
          {papers.length === 0 && <li className="text-sm text-muted-foreground">No working papers yet.</li>}
        </ul>
        {editable && <div className="mt-3"><WorkpaperEditor engagementId={e.id} /></div>}
      </Card>

      <Card title={`Findings · ${findings.length}`}>
        <ul className="space-y-3">
          {findings.map((f) => {
            const missing = missingFindingFields(f);
            return (
              <li key={f.id} className="rounded-md border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{f.ref} · {f.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {f.rating ? FINDING_RATING_LABEL[f.rating] : "Not rated"} · {FINDING_STATUS_LABEL[f.status]} · {f.department}
                      {f.repeat_of ? " · repeat finding" : ""}
                    </p>
                  </div>
                  {canEdit && (
                    <FindingActions
                      engagementId={e.id}
                      id={f.id}
                      status={f.status}
                      canRelease={releaseStage && missing.length === 0}
                      releaseWhy={!releaseStage ? "Released at the Draft report stage." : missing.length ? `Complete: ${missing.map((m) => FINDING_FIELD_LABEL[m]).join(", ")}` : undefined}
                      canClose={f.response_by !== access.userId}
                    />
                  )}
                </div>
                {f.status === "draft" && editable ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-muted-foreground">Edit{missing.length ? ` — still needs: ${missing.map((m) => FINDING_FIELD_LABEL[m]).join(", ")}` : " — complete"}</summary>
                    <div className="mt-2">
                      <FindingEditor
                        engagementId={e.id}
                        id={f.id}
                        departments={departments}
                        risks={riskOpts}
                        controls={controlOpts}
                        priorFindings={priorOpts}
                        initial={{
                          title: f.title, department: f.department, criteria: f.criteria ?? "", condition: f.condition ?? "", cause: f.cause ?? "", effect: f.effect ?? "",
                          rating: f.rating ?? "", recommendation: f.recommendation ?? "", evidenceNote: f.evidence_note ?? "", riskId: f.risk_id ?? "", controlId: f.control_id ?? "", repeatOf: f.repeat_of ?? "",
                        }}
                      />
                    </div>
                  </details>
                ) : (
                  <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm md:grid-cols-[9rem_1fr]">
                    {(["criteria", "condition", "cause", "effect", "recommendation", "evidence_note"] as const).map((k) => (
                      <div key={k} className="contents"><dt className="text-muted-foreground">{FINDING_FIELD_LABEL[k]}</dt><dd>{f[k] ?? "—"}</dd></div>
                    ))}
                    {f.response_agreement && (
                      <div className="contents"><dt className="text-muted-foreground">Management</dt><dd><strong>{AGREEMENT_LABEL[f.response_agreement]}</strong> — {f.response} <span className="text-xs text-muted-foreground">({nameOf.get(f.response_by ?? "") ?? "—"}, {fmtDate(f.response_at)})</span></dd></div>
                    )}
                    {f.closure_note && <div className="contents"><dt className="text-muted-foreground">Closed</dt><dd>{f.closure_note} ({fmtDate(f.closed_at)})</dd></div>}
                    {f.status !== "draft" && f.status !== "closed" && level(access, "actions.edit") !== "none" && (
                      <div className="contents"><dt /><dd><Link href={`/grc/actions/new?finding=${f.id}`} className="text-sm font-medium underline">+ Action for this finding</Link></dd></div>
                    )}
                  </dl>
                )}
              </li>
            );
          })}
          {findings.length === 0 && <li className="text-sm text-muted-foreground">No findings yet.</li>}
        </ul>
        {editable && (
          <div className="mt-3">
            <FindingEditor engagementId={e.id} departments={departments} risks={riskOpts} controls={controlOpts} priorFindings={priorOpts} initial={{ title: "", department: e.department }} />
          </div>
        )}
      </Card>

      <Card title="Report">
        {finalReport ? (
          <p className="text-sm">
            Final report v{finalReport.version} issued {fmtDateTime(finalReport.issued_at!)} by {nameOf.get(finalReport.issued_by ?? "") ?? "—"} — locked.{" "}
            <Link href={`/grc/audit/report/${finalReport.id}`} className="font-medium underline">Open the report</Link>
          </p>
        ) : ["draft_report", "mgmt_response"].includes(e.status) && (canEdit || canApprove) ? (
          <ReportEditor
            engagementId={e.id}
            initial={{ summary: draftReport?.summary ?? "", opinion: draftReport?.opinion ?? "", distribution: (draftReport?.distribution ?? []).join("\n") }}
            canIssue={!issueWhy}
            issueWhy={issueWhy}
          />
        ) : (
          <p className="text-sm text-muted-foreground">The report is drafted once the review is complete.</p>
        )}
      </Card>

      <Card title="Scope and team">
        <EngagementForm
          id={e.id}
          disabled={!editable}
          needsReason={e.status !== "planned"}
          people={people}
          departments={departments}
          plans={plans.filter((p) => p.status !== "superseded" || p.id === e.plan_id).map((p) => ({ id: p.id, label: `${p.year} v${p.version} (${p.status})` }))}
          universe={universe.map((u) => ({ id: u.id, label: `${u.ref} · ${u.name}` }))}
          initial={{
            title: e.title, department: e.department, objective: e.objective, scope: e.scope ?? "", leadId: e.lead_id, reviewerId: e.reviewer_id ?? "", teamIds: e.team_ids,
            auditeeId: e.auditee_id ?? "", plannedStart: e.planned_start ?? "", plannedEnd: e.planned_end ?? "", planId: e.plan_id ?? "", universeId: e.universe_id ?? "",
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
