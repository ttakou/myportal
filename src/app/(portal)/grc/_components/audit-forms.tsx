"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import {
  addReviewNote,
  answerReviewNote,
  approvePlan,
  closeFinding,
  createEngagement,
  createPlan,
  engagementStep,
  issueReport,
  releaseFinding,
  respondFinding,
  saveFinding,
  saveReportDraft,
  saveUniverse,
  saveWorkpaper,
  updateEngagement,
  updatePlanNotes,
  workpaperStep,
  type EngagementInput,
  type FindingInput,
  type UniverseInput,
} from "../audit-actions";
import { AGREEMENT_LABEL, FINDING_RATING_LABEL, WORKPAPER_KIND_LABEL, type EngagementStatus, type StepCheck } from "@/lib/grc/audit";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
type Person = { id: string; name: string; department: string | null };
const personLabel = (p: Person) => (p.department ? `${p.name} — ${p.department}` : p.name);

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setError(null);
    setDone(false);
    start(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Could not save.");
      else {
        setDone(true);
        after?.();
        router.refresh();
      }
    });
  };
  return { pending, error, done, run, router };
}

function Feedback({ error, done, okText = "Saved." }: { error: string | null; done: boolean; okText?: string }) {
  if (error) return <span className="text-sm text-destructive">{error}</span>;
  if (done) return <span className="text-sm text-green-800">{okText}</span>;
  return null;
}

// ---------------------------------------------------------------------------
// Universe
// ---------------------------------------------------------------------------

const FACTORS: [keyof UniverseInput, string][] = [
  ["inherentRisk", "Inherent risk"],
  ["controlConcern", "Control concern"],
  ["changeLevel", "Level of change"],
  ["financialSize", "Financial size"],
];

export function UniverseForm({ id, initial, departments, onDone }: { id?: string; initial: UniverseInput; departments: string[]; onDone?: () => void }) {
  const [v, setV] = useState<UniverseInput>(initial);
  const { pending, error, done, run } = useAction();
  const set = (k: keyof UniverseInput) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const score = FACTORS.reduce((n, [k]) => n + Number(v[k] ?? 3), 0);
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="grid gap-3 md:grid-cols-4">
        <label className={`${label} md:col-span-2`}>Auditable area *<input value={v.name} onChange={set("name")} className={field} /></label>
        <label className={label}>
          Department *
          <select value={v.department} onChange={set("department")} className={field}>
            <option value="">Choose…</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label className={label}>Audit every (months)<input type="number" min={6} max={72} value={v.frequencyMonths} onChange={set("frequencyMonths")} className={field} /></label>
        {FACTORS.map(([k, l]) => (
          <label key={k} className={label}>
            {l} (1–5)
            <select value={String(v[k] ?? 3)} onChange={set(k)} className={field}>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        ))}
        <label className={label}>Last audited<input type="date" value={v.lastAuditDate ?? ""} onChange={set("lastAuditDate")} className={field} /></label>
        <label className={`${label} md:col-span-3`}>Coverage note<input value={v.coverageNote ?? ""} onChange={set("coverageNote")} className={field} /></label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" disabled={pending} onClick={() => run(() => saveUniverse(v, id), onDone)}>{id ? "Save" : "Add to universe"}</Button>
        <span className="text-xs text-muted-foreground">Priority score {score} / 20</span>
        <Feedback error={error} done={done} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export function NewPlanForm({ defaultYear, approvedYears }: { defaultYear: number; approvedYears: number[] }) {
  const [year, setYear] = useState(String(defaultYear));
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const { pending, error, done, run } = useAction();
  const revising = approvedYears.includes(Number(year));
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="text-sm font-semibold">{revising ? "Revise an approved plan (new version)" : "New annual plan"}</p>
      <div className="grid gap-3 md:grid-cols-4">
        <label className={label}>Year<input type="number" min={2020} max={2100} value={year} onChange={(e) => setYear(e.target.value)} className={field} /></label>
        <label className={`${label} md:col-span-3`}>Notes<input value={notes} onChange={(e) => setNotes(e.target.value)} className={field} /></label>
        {revising && <label className={`${label} md:col-span-4`}>Reason for changing the approved plan *<input value={reason} onChange={(e) => setReason(e.target.value)} className={field} /></label>}
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" disabled={pending} onClick={() => run(() => createPlan(Number(year), notes, reason))}>{revising ? "Create new version" : "Create plan"}</Button>
        <Feedback error={error} done={done} okText="Created." />
      </div>
    </div>
  );
}

export function PlanActions({ planId, draft, notes, canApprove }: { planId: string; draft: boolean; notes: string; canApprove: boolean }) {
  const [n, setN] = useState(notes);
  const { pending, error, done, run } = useAction();
  if (!draft) return null;
  return (
    <div className="mt-2 space-y-2">
      <label className={label}>Plan notes<textarea rows={2} value={n} onChange={(e) => setN(e.target.value)} className={field} /></label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => updatePlanNotes(planId, n))}>Save notes</Button>
        {canApprove && (
          <Button type="button" size="sm" disabled={pending} onClick={() => window.confirm("Approve this plan? It is then locked; later changes create a new version.") && run(() => approvePlan(planId))}>
            Approve plan
          </Button>
        )}
        <Feedback error={error} done={done} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Engagement
// ---------------------------------------------------------------------------

export function EngagementForm({
  id,
  initial,
  people,
  departments,
  plans,
  universe,
  disabled,
  needsReason,
}: {
  id?: string;
  initial: EngagementInput;
  people: Person[];
  departments: string[];
  plans: { id: string; label: string }[];
  universe: { id: string; label: string }[];
  disabled?: boolean;
  needsReason?: boolean;
}) {
  const [v, setV] = useState<EngagementInput>(initial);
  const [reason, setReason] = useState("");
  const { pending, error, done, run, router } = useAction();
  const set = (k: keyof EngagementInput) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const pick = (k: "leadId" | "reviewerId" | "auditeeId", ph: string) => (
    <SearchSelect value={(v[k] as string) || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={personLabel} placeholder={ph} disabled={disabled || pending} className={field} onChange={(x) => setV((y) => ({ ...y, [k]: x ?? "" }))} />
  );
  return (
    <div className="space-y-4">
      <fieldset disabled={disabled || pending} className="grid gap-4 md:grid-cols-2">
        <label className={`${label} md:col-span-2`}>Title *<input value={v.title} onChange={set("title")} className={field} /></label>
        <label className={label}>
          Audited department *
          <select value={v.department} onChange={set("department")} className={field}>
            <option value="">Choose…</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label className={label}>
          Annual plan
          <select value={v.planId ?? ""} onChange={set("planId")} className={field}>
            <option value="">Not in a plan</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label className={label}>
          Audit-universe area
          <select value={v.universeId ?? ""} onChange={set("universeId")} className={field}>
            <option value="">—</option>
            {universe.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
          </select>
        </label>
        <div className={label}>Auditee contact{pick("auditeeId", "Search a person…")}</div>
        <label className={`${label} md:col-span-2`}>Objective *<textarea rows={2} value={v.objective} onChange={set("objective")} className={field} /></label>
        <label className={`${label} md:col-span-2`}>Scope<textarea rows={3} value={v.scope ?? ""} onChange={set("scope")} className={field} /></label>
        <div className={label}>Lead auditor *{pick("leadId", "Search…")}</div>
        <div className={label}>Reviewer (not the lead){pick("reviewerId", "Search…")}</div>
        <label className={label}>Planned start<input type="date" value={v.plannedStart ?? ""} onChange={set("plannedStart")} className={field} /></label>
        <label className={label}>Planned end<input type="date" value={v.plannedEnd ?? ""} onChange={set("plannedEnd")} className={field} /></label>
        {needsReason && <label className={`${label} md:col-span-2`}>Reason, if the objective or scope changes<input value={reason} onChange={(e) => setReason(e.target.value)} className={field} /></label>}
      </fieldset>
      {!disabled && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            disabled={pending}
            onClick={() =>
              id
                ? run(() => updateEngagement(id, v, reason))
                : run(async () => {
                    const res = await createEngagement(v);
                    if (res.ok && res.id) router.push(`/grc/audit/${res.id}`);
                    return res;
                  })
            }
          >
            {id ? "Save" : "Create engagement"}
          </Button>
          <Feedback error={error} done={done} />
        </div>
      )}
    </div>
  );
}

export function EngagementStepPanel({ id, steps }: { id: string; steps: StepCheck[] }) {
  const [note, setNote] = useState("");
  const { pending, error, run } = useAction();
  if (!steps.length) return <p className="text-sm text-muted-foreground">No further step.</p>;
  return (
    <div className="space-y-2">
      <label className={label}>Comment (recorded; required to cancel)<input value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
      <div className="flex flex-wrap gap-2">
        {steps.filter((s) => s.to !== "final_issued").map((s) => (
          <Button
            key={s.to}
            type="button"
            size="sm"
            variant={s.to === "cancelled" ? "outline" : "default"}
            disabled={!s.allowed || pending}
            title={s.reason}
            onClick={() => window.confirm(`${s.label}? This is recorded.`) && run(() => engagementStep(id, s.to as EngagementStatus, note), () => setNote(""))}
          >
            {s.label}
          </Button>
        ))}
      </div>
      <ul className="text-xs text-muted-foreground">{steps.filter((s) => !s.allowed).map((s) => <li key={s.to}>{s.label}: {s.reason}</li>)}</ul>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Working papers
// ---------------------------------------------------------------------------

export function WorkpaperEditor({ engagementId, id, initial, onDone }: { engagementId: string; id?: string; initial?: { title: string; kind: string; content: string; evidenceNote?: string }; onDone?: () => void }) {
  const [v, setV] = useState(initial ?? { title: "", kind: "working_paper", content: "", evidenceNote: "" });
  const { pending, error, done, run } = useAction();
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="grid gap-3 md:grid-cols-3">
        <label className={`${label} md:col-span-2`}>Title<input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} className={field} /></label>
        <label className={label}>
          Kind
          <select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })} className={field}>
            {Object.entries(WORKPAPER_KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={`${label} md:col-span-3`}>Content (program steps, checklist, sample, testing performed)<textarea rows={6} value={v.content} onChange={(e) => setV({ ...v, content: e.target.value })} className={`${field} font-mono`} /></label>
        <label className={`${label} md:col-span-3`}>Evidence reference (where it is kept)<input value={v.evidenceNote ?? ""} onChange={(e) => setV({ ...v, evidenceNote: e.target.value })} className={field} /></label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" disabled={pending} onClick={() => run(() => saveWorkpaper(engagementId, v, id), () => { if (!id) setV({ title: "", kind: "working_paper", content: "", evidenceNote: "" }); onDone?.(); })}>
          {id ? "Save paper" : "Add working paper"}
        </Button>
        <Feedback error={error} done={done} />
      </div>
    </div>
  );
}

export function WorkpaperActions({ engagementId, id, status, canSignOff, signOffWhy, canNote }: { engagementId: string; id: string; status: string; canSignOff: boolean; signOffWhy?: string; canNote: boolean }) {
  const [note, setNote] = useState("");
  const { pending, error, run } = useAction();
  if (status === "signed_off") return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {status === "draft" && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => workpaperStep(engagementId, id, "in_review"))}>Send to review</Button>}
        <Button type="button" size="sm" disabled={pending || !canSignOff} title={signOffWhy} onClick={() => window.confirm("Sign off this paper? It is then locked.") && run(() => workpaperStep(engagementId, id, "signed_off"))}>Sign off</Button>
      </div>
      {canNote && (
        <div className="flex flex-wrap items-center gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a review note…" className={`${field} flex-1`} />
          <Button type="button" size="sm" variant="outline" disabled={pending || !note.trim()} onClick={() => run(() => addReviewNote(engagementId, id, note), () => setNote(""))}>Add note</Button>
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export function ReviewNoteActions({ engagementId, noteId, resolved, canResolve }: { engagementId: string; noteId: string; resolved: boolean; canResolve: boolean }) {
  const [resp, setResp] = useState("");
  const { pending, error, run } = useAction();
  if (resolved) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      <input value={resp} onChange={(e) => setResp(e.target.value)} placeholder="Response…" className={`${field} flex-1 py-1`} />
      <Button type="button" size="sm" variant="outline" disabled={pending || !resp.trim()} onClick={() => run(() => answerReviewNote(engagementId, noteId, { response: resp }), () => setResp(""))}>Answer</Button>
      {canResolve && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => answerReviewNote(engagementId, noteId, { response: resp, resolve: true }))}>Resolve</Button>}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

export function FindingEditor({
  engagementId,
  id,
  initial,
  departments,
  risks,
  controls,
  priorFindings,
  onDone,
}: {
  engagementId: string;
  id?: string;
  initial: FindingInput;
  departments: string[];
  risks: { id: string; label: string }[];
  controls: { id: string; label: string }[];
  priorFindings: { id: string; label: string }[];
  onDone?: () => void;
}) {
  const [v, setV] = useState<FindingInput>(initial);
  const { pending, error, done, run } = useAction();
  const set = (k: keyof FindingInput) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const area = (k: keyof FindingInput, l: string) => (
    <label className={`${label} md:col-span-2`}>{l}<textarea rows={2} value={(v[k] as string) ?? ""} onChange={set(k)} className={field} /></label>
  );
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="grid gap-3 md:grid-cols-4">
        <label className={`${label} md:col-span-2`}>Finding title *<input value={v.title} onChange={set("title")} className={field} /></label>
        <label className={label}>
          Rating
          <select value={v.rating ?? ""} onChange={set("rating")} className={field}>
            <option value="">Not rated</option>
            {Object.entries(FINDING_RATING_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={label}>
          Department
          <select value={v.department} onChange={set("department")} className={field}>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        {area("criteria", "Criteria (what should be)")}
        {area("condition", "Condition (what is)")}
        {area("cause", "Cause")}
        {area("effect", "Effect")}
        {area("recommendation", "Recommendation")}
        <label className={`${label} md:col-span-2`}>Evidence (working paper / where kept)<input value={v.evidenceNote ?? ""} onChange={set("evidenceNote")} className={field} /></label>
        <label className={label}>
          Linked risk
          <select value={v.riskId ?? ""} onChange={set("riskId")} className={field}>
            <option value="">—</option>
            {risks.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>
        <label className={label}>
          Linked control
          <select value={v.controlId ?? ""} onChange={set("controlId")} className={field}>
            <option value="">—</option>
            {controls.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label className={`${label} md:col-span-2`}>
          Repeat of an earlier finding
          <select value={v.repeatOf ?? ""} onChange={set("repeatOf")} className={field}>
            <option value="">Not a repeat</option>
            {priorFindings.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" disabled={pending} onClick={() => run(() => saveFinding(engagementId, v, id), onDone)}>{id ? "Save finding" : "Add finding"}</Button>
        <Feedback error={error} done={done} />
      </div>
    </div>
  );
}

export function FindingActions({ engagementId, id, status, canRelease, releaseWhy, canClose }: { engagementId: string; id: string; status: string; canRelease: boolean; releaseWhy?: string; canClose: boolean }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {status === "draft" && (
        <Button type="button" size="sm" disabled={pending || !canRelease} title={releaseWhy} onClick={() => window.confirm("Release this finding to management? It can no longer be edited.") && run(() => releaseFinding(engagementId, id))}>
          Release to management
        </Button>
      )}
      {status === "responded" && canClose && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => {
            const note = window.prompt("Close this finding — how was the follow-up verified? (recorded)");
            if (note?.trim()) run(() => closeFinding(engagementId, id, note));
          }}
        >
          Close finding
        </Button>
      )}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

export function RespondForm({ findingId }: { findingId: string }) {
  const [agreement, setAgreement] = useState("agree");
  const [response, setResponse] = useState("");
  const { pending, error, done, run } = useAction();
  return (
    <div className="mt-2 space-y-2 rounded-md bg-muted/40 p-3">
      <div className="flex flex-wrap gap-4 text-sm">
        {Object.entries(AGREEMENT_LABEL).map(([k, l]) => (
          <label key={k} className="flex items-center gap-1.5"><input type="radio" name={`ag-${findingId}`} checked={agreement === k} onChange={() => setAgreement(k)} />{l}</label>
        ))}
      </div>
      <textarea rows={3} value={response} onChange={(e) => setResponse(e.target.value)} placeholder="Management response: the action you will take and by when — or, if you disagree, why." className={field} />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" disabled={pending} onClick={() => window.confirm("Submit this response? It is recorded and cannot be changed.") && run(() => respondFinding(findingId, { agreement, response }))}>Submit response</Button>
        <Feedback error={error} done={done} okText="Response submitted." />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export function ReportEditor({ engagementId, initial, canIssue, issueWhy }: { engagementId: string; initial: { summary: string; opinion: string; distribution: string }; canIssue: boolean; issueWhy?: string }) {
  const [v, setV] = useState(initial);
  const { pending, error, done, run } = useAction();
  return (
    <div className="space-y-3">
      <label className={label}>Executive summary *<textarea rows={6} value={v.summary} onChange={(e) => setV({ ...v, summary: e.target.value })} className={field} /></label>
      <label className={label}>Overall opinion<input value={v.opinion} onChange={(e) => setV({ ...v, opinion: e.target.value })} className={field} /></label>
      <label className={label}>Distribution (names or roles, one per line)<textarea rows={3} value={v.distribution} onChange={(e) => setV({ ...v, distribution: e.target.value })} className={field} /></label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(() => saveReportDraft(engagementId, v))}>Save draft report</Button>
        <Button
          type="button"
          size="sm"
          disabled={pending || !canIssue}
          title={issueWhy}
          onClick={() => window.confirm("Issue the final report? Findings and responses are frozen into it; it can never change.") && run(() => issueReport(engagementId))}
        >
          Issue final report
        </Button>
        <Feedback error={error} done={done} />
      </div>
      {!canIssue && issueWhy && <p className="text-xs text-muted-foreground">Issue: {issueWhy}</p>}
    </div>
  );
}
