"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ACK_KIND_LABEL, ETHICS_KIND_LABEL, RATING_LABEL } from "@/lib/compliance/completion";
import {
  acknowledge,
  ackCampaignStep,
  asmCampaignStep,
  asmTemplateStep,
  delegate,
  deleteAsmQuestion,
  disposeFile,
  ethicsStep,
  holdFile,
  importRegister,
  issueCalendarLink,
  linkGrc,
  responseStep,
  reviewAnswer,
  revokeCalendarLink,
  revokeDelegation,
  saveAckCampaign,
  saveAdvancedSettings,
  saveAnswer,
  saveAsmCampaign,
  saveAsmQuestion,
  saveAsmTemplate,
  saveCorrespondence,
  setRespondent,
  snapshotStep,
  submitDeclaration,
  takeSnapshot,
  withdrawDeclaration,
  type RegisterImportLine,
} from "../completion-actions";
import { Err, Fields, field, label, opts, PersonPick, useRun, type Person, type Spec } from "./stage2-forms";

type Opt = { id: string; label: string };
const choose = (xs: Opt[], empty: string) => Object.fromEntries([["", empty], ...xs.map((x) => [x.id, x.label])]);
function useAsk() {
  const r = useRun();
  const ask = (q: string, fn: (n: string) => Promise<{ ok: boolean; error?: string }>) => {
    const n = prompt(q);
    if (n) r.run(() => fn(n));
  };
  return { ...r, ask };
}

// ---------------------------------------------------------------------------
// Ethics — self-service
// ---------------------------------------------------------------------------
export function DeclarationForm({ id, initial }: { id?: string; initial?: Record<string, string> }) {
  const blank = { kind: "conflict_of_interest", title: "", counterparty: "", occurred_on: "", period_label: "", value_amount: "", value_currency: "XAF", details: "" };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const [done, setDone] = useState(false);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["kind", "Type", ETHICS_KIND_LABEL],
          ["title", "Short title"],
          ["counterparty", "Other party (company, person)"],
          ["occurred_on", "Date", "date"],
          ["value_amount", "Estimated value", "number"],
          ["value_currency", "Currency"],
          ["period_label", "Period (for an ongoing situation)"],
          ["details", "What happened / what the interest is", "area"],
        ]}
      />
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => submitDeclaration(v, id), () => { if (!id) { setV(blank); setDone(true); } })}>{id ? "Save correction" : "Submit declaration"}</Button>
        <Err e={msg} />
        {done && <span className="text-sm text-green-800">Submitted. Only you and the ethics reviewers can see it.</span>}
      </div>
    </fieldset>
  );
}

export function WithdrawDeclaration({ id }: { id: string }) {
  const { pending, msg, ask } = useAsk();
  return <span className="inline-flex items-center gap-2"><Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why do you withdraw it?", (n) => withdrawDeclaration(id, n))}>Withdraw</Button><Err e={msg} /></span>;
}

export function AcknowledgeButton({ id, training }: { id: string; training: boolean }) {
  const [d, setD] = useState("");
  const [ok, setOk] = useState(false);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      {training && <label className={label}>Training completed on<input type="date" value={d} onChange={(e) => setD(e.target.value)} className={field} /></label>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> I have read and understood this, and I will comply</label>
      <Button type="button" size="sm" disabled={!ok} onClick={() => run(() => acknowledge(id, d))}>Acknowledge</Button>
      <Err e={msg} />
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Ethics — review
// ---------------------------------------------------------------------------
export function EthicsReview({ id, status, canAssign, canDecide, reviewers }: { id: string; status: string; canAssign: boolean; canDecide: boolean; reviewers: Person[] }) {
  const [v, setV] = useState<Record<string, string>>({ reviewer_id: "", note: "", mitigation: "", review_date: "" });
  const { pending, msg, run } = useRun();
  const open = ["submitted", "under_review"].includes(status);
  return (
    <fieldset disabled={pending} className="space-y-3">
      {open && canAssign && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[16rem] flex-1"><PersonPick v={v} setV={setV} k="reviewer_id" text="Assign a reviewer (ethics reviewers only)" people={reviewers} /></div>
          <Button type="button" size="sm" variant="outline" onClick={() => run(() => ethicsStep(id, "assign", v))}>Assign</Button>
        </div>
      )}
      {(open || status === "mitigated") && canDecide && (
        <>
          <Fields v={v} setV={setV} spec={[["note", "Decision note (kept with the declaration, not in the general audit trail)", "area"], ["mitigation", "Mitigation (for an approval with conditions)", "area"], ["review_date", "Next review date", "date"]]} />
          <div className="flex flex-wrap gap-2">
            {open && <Button type="button" size="sm" onClick={() => run(() => ethicsStep(id, "approve", v))}>Approve</Button>}
            {open && <Button type="button" size="sm" variant="outline" onClick={() => run(() => ethicsStep(id, "mitigate", v))}>Approve with mitigation</Button>}
            {open && <Button type="button" size="sm" variant="ghost" onClick={() => run(() => ethicsStep(id, "reject", v))}>Not accepted</Button>}
            {status === "mitigated" && <Button type="button" size="sm" variant="outline" onClick={() => run(() => ethicsStep(id, "rereview", v))}>Record periodic review</Button>}
          </div>
          {status === "mitigated" && <p className="text-xs text-muted-foreground">Leave the next review date empty to close the follow-up.</p>}
        </>
      )}
      <Err e={msg} />
    </fieldset>
  );
}

export function AckCampaignForm({ departments }: { departments: string[] }) {
  const blank = { title: "", kind: "code_of_conduct", statement: "", due_date: "", departments: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields v={v} setV={setV} spec={[["title", "Campaign"], ["kind", "Type", ACK_KIND_LABEL], ["due_date", "Due by", "date"], ["statement", "Statement people acknowledge", "area"]]} />
      <label className={label}>Departments (one per line; empty = all active staff)<textarea rows={3} value={v.departments} onChange={(e) => setV({ ...v, departments: e.target.value })} className={field} placeholder={departments.slice(0, 3).join("\n")} /></label>
      <div className="flex items-center gap-3"><Button type="button" onClick={() => run(() => saveAckCampaign(v), () => setV(blank))}>Create (draft)</Button><Err e={msg} /></div>
    </fieldset>
  );
}

export function AckCampaignSteps({ id, status }: { id: string; status: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      {status === "draft" && <Button type="button" size="sm" disabled={pending} onClick={() => confirm("Launch: every person in scope is asked to acknowledge. Continue?") && run(() => ackCampaignStep(id, "launch"))}>Launch</Button>}
      {status === "open" && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => ackCampaignStep(id, "close"))}>Close</Button>}
      <Err e={msg} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Assessments
// ---------------------------------------------------------------------------
export function AsmTemplateForm() {
  const [v, setV] = useState<Record<string, string>>({ title: "", description: "" });
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields v={v} setV={setV} spec={[["title", "Template", "text", true], ["description", "Purpose and scope", "area"]]} />
      <div className="flex items-center gap-3"><Button type="button" onClick={() => run(() => saveAsmTemplate(v), (r) => "id" in r && r.id && router.push(`/compliance/assessments/templates/${r.id}`))}>Create template</Button><Err e={msg} /></div>
    </fieldset>
  );
}

export function AsmQuestionForm({ templateId, next, obligations }: { templateId: string; next: number; obligations: Opt[] }) {
  const blank = { ordinal: String(next), question: "", guidance: "", evidence_required: "false", control_ref: "", obligation_id: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["question", "Question", "text", true],
          ["ordinal", "Order", "number"],
          ["evidence_required", "Evidence", { false: "Not required", true: "Required (unless not applicable)" }],
          ["control_ref", "MyGRC control reference"],
          ["obligation_id", "Related obligation", choose(obligations, "— none —")],
          ["guidance", "Guidance for the department", "area"],
        ]}
      />
      <div className="flex items-center gap-3"><Button type="button" size="sm" onClick={() => run(() => saveAsmQuestion(templateId, v), () => setV({ ...blank, ordinal: String(Number(v.ordinal) + 1) }))}>Add question</Button><Err e={msg} /></div>
    </fieldset>
  );
}

export function DeleteQuestion({ templateId, id }: { templateId: string; id: string }) {
  const { pending, msg, run } = useRun();
  return <span className="inline-flex items-center gap-1"><Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => deleteAsmQuestion(templateId, id))}>Remove</Button><Err e={msg} /></span>;
}

export function TemplateSteps({ id, status }: { id: string; status: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      {status === "draft" && <Button type="button" size="sm" disabled={pending} onClick={() => confirm("Activate: the questions are then fixed. Continue?") && run(() => asmTemplateStep(id, "activate"))}>Activate</Button>}
      {status !== "retired" && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => asmTemplateStep(id, "retire"))}>Retire</Button>}
      <Err e={msg} />
    </span>
  );
}

export function AsmCampaignForm({ templates, departments, reviewers, engagements }: { templates: Opt[]; departments: string[]; reviewers: Person[]; engagements: Opt[] }) {
  const blank = { template_id: templates[0]?.id ?? "", title: "", period_label: "", opens_on: "", due_date: "", grc_engagement_id: "", reviewer_id: "", departments: departments.join("\n") };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["template_id", "Template", choose(templates, "— choose —")],
          ["title", "Campaign"],
          ["period_label", "Period (e.g. 2026)"],
          ["opens_on", "Opens on", "date"],
          ["due_date", "Self-assessments due", "date"],
          ["grc_engagement_id", "Linked MyGRC audit (independent review)", choose(engagements, "— none —")],
        ]}
      />
      <label className={label}>Departments in scope (one per line)<textarea rows={4} value={v.departments} onChange={(e) => setV({ ...v, departments: e.target.value })} className={field} /></label>
      <PersonPick v={v} setV={setV} k="reviewer_id" text="Second-line reviewer (optional; reviewers with the right can also review)" people={reviewers} />
      <div className="flex items-center gap-3"><Button type="button" onClick={() => run(() => saveAsmCampaign(v), (r) => "id" in r && r.id && router.push(`/compliance/assessments/campaigns/${r.id}`))}>Plan the campaign</Button><Err e={msg} /></div>
    </fieldset>
  );
}

export function CampaignSteps({ id, status }: { id: string; status: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      {status === "planned" && <Button type="button" size="sm" disabled={pending} onClick={() => confirm("Launch: each department receives its self-assessment. Continue?") && run(() => asmCampaignStep(id, "launch"))}>Launch</Button>}
      {status === "open" && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => asmCampaignStep(id, "close"))}>Close campaign</Button>}
      <Err e={msg} />
    </span>
  );
}

export function AnswerEditor({ responseId, answerId, initial }: { responseId: string; answerId: string; initial: { rating: string; comment: string } }) {
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-3">
        {Object.entries(RATING_LABEL).map(([k, l]) => (
          <label key={k} className="flex items-center gap-1 text-sm"><input type="radio" name={`r-${answerId}`} checked={v.rating === k} onChange={() => { setV({ ...v, rating: k }); setSaved(false); }} /> {l}</label>
        ))}
      </div>
      <textarea rows={2} value={v.comment} onChange={(e) => { setV({ ...v, comment: e.target.value }); setSaved(false); }} placeholder="Comment / where the evidence is" className={field} />
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => saveAnswer(responseId, answerId, v), () => setSaved(true))}>Save answer</Button>
        {saved && <span className="text-xs text-green-800">Saved</span>}
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function AnswerReview({ responseId, answerId, review }: { responseId: string; answerId: string; review: string }) {
  const { pending, msg, run, ask } = useAsk();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Button type="button" size="sm" variant={review === "confirmed" ? "default" : "outline"} disabled={pending} onClick={() => run(() => reviewAnswer(responseId, answerId, "confirmed", ""))}>Confirm</Button>
      <Button type="button" size="sm" variant={review === "gap" ? "default" : "ghost"} disabled={pending} onClick={() => ask("Describe the gap (it becomes a follow-up non-compliance)", (n) => reviewAnswer(responseId, answerId, "gap", n))}>Gap</Button>
      <Err e={msg} />
    </span>
  );
}

export function ResponseSteps({ id, status, canSubmit, canReview, canCertify }: { id: string; status: string; canSubmit: boolean; canReview: boolean; canCertify: boolean }) {
  const { pending, msg, run, ask } = useAsk();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {["open", "returned"].includes(status) && canSubmit && <Button type="button" size="sm" disabled={pending} onClick={() => run(() => responseStep(id, "submit", ""))}>Submit self-assessment</Button>}
      {status === "submitted" && canReview && (
        <>
          <Button type="button" size="sm" disabled={pending} onClick={() => run(() => responseStep(id, "complete_review", ""))}>Complete review</Button>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("What must the department complete?", (n) => responseStep(id, "return", n))}>Return</Button>
        </>
      )}
      {status === "reviewed" && canCertify && <Button type="button" size="sm" disabled={pending} onClick={() => confirm("Sign the management certification for this department?") && run(() => responseStep(id, "certify", ""))}>Sign management certification</Button>}
      <Err e={msg} />
    </div>
  );
}

export function RespondentPick({ responseId, current, people }: { responseId: string; current: string | null; people: Person[] }) {
  const [v, setV] = useState<Record<string, string>>({ p: current ?? "" });
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <div className="min-w-[14rem] flex-1"><PersonPick v={v} setV={setV} k="p" text="Respondent" people={people} /></div>
      <Button type="button" size="sm" variant="outline" onClick={() => run(() => setRespondent(responseId, v.p || null))}>Set</Button>
      <Err e={msg} />
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Correspondence
// ---------------------------------------------------------------------------
export function CorrespondenceForm({ id, initial, replyTo, departments, people, sources, obligations, permits, canRestrict }: {
  id?: string; initial?: Record<string, string>; replyTo?: { id: string; authority: string; subject: string; department: string };
  departments: string[]; people: Person[]; sources: Opt[]; obligations: Opt[]; permits: Opt[]; canRestrict: boolean;
}) {
  const blank = {
    direction: replyTo ? "outgoing" : "incoming", authority: replyTo?.authority ?? "", subject: replyTo ? `Re: ${replyTo.subject}` : "", letter_ref: "", letter_date: "", department: replyTo?.department ?? departments[0] ?? "",
    response_required: "false", response_due: "", responded_on: "", status: "open", source_id: "", obligation_id: "", permit_id: "", restricted: "false", summary: "", owner_id: "",
  };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run, router } = useRun();
  const spec: Spec[] = [
    ["direction", "Direction", { incoming: "Incoming (from the authority)", outgoing: "Outgoing (to the authority)" }],
    ["authority", "Authority"],
    ["subject", "Subject", "text", true],
    ["letter_ref", "Letter reference"],
    ["letter_date", "Letter date", "date"],
    ["department", "Department", opts(departments)],
    ["response_required", "Reply", { false: "No reply required", true: "Reply required" }],
    ["response_due", "Reply due by", "date"],
    ...(id ? ([["responded_on", "Replied on", "date"], ["status", "Status", { open: "Open", answered: "Answered", closed: "Closed" }]] as Spec[]) : []),
    ["source_id", "Legal source", choose(sources, "— none —")],
    ["obligation_id", "Obligation", choose(obligations, "— none —")],
    ["permit_id", "Permit", choose(permits, "— none —")],
    ...(canRestrict ? ([["restricted", "Confidentiality", { false: "Normal", true: "Restricted (Legal / compliance approvers)" }]] as Spec[]) : []),
    ["summary", "Summary", "area"],
  ];
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields v={v} setV={setV} spec={spec} />
      <PersonPick v={v} setV={setV} k="owner_id" text="Owner (follows up the reply)" people={people} />
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveCorrespondence({ ...v, reply_to_id: replyTo?.id }, id), (r) => "id" in r && r.id && r.id !== id && router.push(`/compliance/correspondence/${r.id}`))}>{id ? "Save" : replyTo ? "Log the reply" : "Log the letter"}</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Records, delegation, report versions, calendar, settings, MyGRC, import
// ---------------------------------------------------------------------------
export function HoldControls({ id, held, disposable }: { id: string; held: boolean; disposable: boolean }) {
  const { pending, msg, run, ask } = useAsk();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {!held && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("Reason for the legal hold (matter, request reference)", (n) => holdFile(id, true, n))}>Place on hold</Button>}
      {held && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why is the hold released?", (n) => holdFile(id, false, n))}>Release hold</Button>}
      {disposable && !held && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => confirm("Dispose of this file permanently? Its record stays in the trail.") && run(() => disposeFile(id))}>Dispose</Button>}
      <Err e={msg} />
    </span>
  );
}

export function DelegationForm({ roles, people }: { roles: { key: string; name: string; departments: string[] }[]; people: Person[] }) {
  const [v, setV] = useState<Record<string, string>>({ role_key: roles[0]?.key ?? "", departments: (roles[0]?.departments ?? []).join(", "), until: "", note: "", profile_id: "" });
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={(x) => setV(x.role_key !== v.role_key ? { ...x, departments: (roles.find((r) => r.key === x.role_key)?.departments ?? []).join(", ") } : x)}
        spec={[
          ["role_key", "Role to delegate", Object.fromEntries(roles.map((r) => [r.key, r.name]))],
          ["departments", "Departments (comma separated, from your own grant)"],
          ["until", "Until (90 days at most)", "date"],
          ["note", "Reason", "text", true],
        ]}
      />
      <PersonPick v={v} setV={setV} k="profile_id" text="Delegate" people={people} />
      <div className="flex items-center gap-3"><Button type="button" onClick={() => run(() => delegate(v))}>Delegate</Button><Err e={msg} /></div>
    </fieldset>
  );
}

export function RevokeDelegationButton({ id }: { id: string }) {
  const { pending, msg, run } = useRun();
  return <span className="inline-flex items-center gap-1"><Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => revokeDelegation(id))}>Revoke</Button><Err e={msg} /></span>;
}

export function SnapshotForm({ filters }: { filters: Record<string, string> }) {
  const [title, setTitle] = useState("");
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={`${label} min-w-[16rem] flex-1`}>Report version title<input value={title} onChange={(e) => setTitle(e.target.value)} className={field} placeholder="e.g. Q4 2026 compliance report" /></label>
      <Button type="button" size="sm" onClick={() => run(() => takeSnapshot({ ...filters, title }), (r) => "id" in r && r.id && router.push(`/compliance/reports/versions/${r.id}`))}>Take a version of these figures</Button>
      <Err e={msg} />
    </fieldset>
  );
}

export function SnapshotSteps({ id, status, canApprove }: { id: string; status: string; canApprove: boolean }) {
  const { pending, msg, run, ask } = useAsk();
  return (
    <span className="inline-flex items-center gap-2 print:hidden">
      {status === "draft" && canApprove && <Button type="button" size="sm" disabled={pending} onClick={() => run(() => snapshotStep(id, "approve", ""))}>Approve</Button>}
      {status !== "withdrawn" && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why is this version withdrawn?", (n) => snapshotStep(id, "withdraw", n))}>Withdraw</Button>}
      <Err e={msg} />
    </span>
  );
}

export function CalendarLink({ has, base }: { has: boolean; base: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const { pending, msg, run } = useRun();
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => issueCalendarLink(), (r) => "token" in r && r.token && setUrl(`${base}/api/compliance/calendar/${r.token}`))}>{has ? "Issue a new link (the old one stops working)" : "Create my calendar link"}</Button>
        {has && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => revokeCalendarLink(), () => setUrl(null))}>Stop sharing</Button>}
        <Err e={msg} />
      </div>
      {url && (
        <div className="rounded-md border bg-muted/40 p-2">
          <p className="text-xs text-muted-foreground">Copy this link now — it is shown once. In Outlook: Add calendar → Subscribe from web.</p>
          <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className={`${field} font-mono text-xs`} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">Your own open deadlines only, by reference (no content), and only while you hold MyCompliance access.</p>
    </div>
  );
}

export function AdvancedSettingsForm({ initial, categories }: { initial: { categoryReminders: Record<string, number[]>; retentionYears: number; ethicsReviewDays: number }; categories: string[] }) {
  const [v, setV] = useState({
    categoryReminders: Object.entries(initial.categoryReminders).map(([k, d]) => `${k}: ${d.join(", ")}`).join("\n"),
    retentionYears: String(initial.retentionYears),
    ethicsReviewDays: String(initial.ethicsReviewDays),
  });
  const [ok, setOk] = useState(false);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <label className={label}>Reminder days by category (one per line, &quot;Category: 60, 30, 7, 1&quot;; others use the default list)<textarea rows={4} value={v.categoryReminders} onChange={(e) => setV({ ...v, categoryReminders: e.target.value })} className={field} placeholder={categories.slice(0, 2).map((c) => `${c}: 30, 7, 1`).join("\n")} /></label>
      <div className="grid gap-2 md:grid-cols-2">
        <label className={label}>Keep compliance files for (years)<input inputMode="numeric" value={v.retentionYears} onChange={(e) => setV({ ...v, retentionYears: e.target.value })} className={field} /></label>
        <label className={label}>Ethics decision target (days)<input inputMode="numeric" value={v.ethicsReviewDays} onChange={(e) => setV({ ...v, ethicsReviewDays: e.target.value })} className={field} /></label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveAdvancedSettings({ categoryReminders: v.categoryReminders, retentionYears: Number(v.retentionYears), ethicsReviewDays: Number(v.ethicsReviewDays) }), () => setOk(true))}>Save</Button>
        {ok && <span className="text-sm text-green-800">Saved</span>}
        <Err e={msg} />
      </div>
      <p className="text-xs text-muted-foreground">The retention period applies to files added from now on; files already stored keep the date set when they were added.</p>
    </fieldset>
  );
}

export function GrcLinker({ exceptionId, risk, action, risks, actions }: { exceptionId: string; risk: string | null; action: string | null; risks: Opt[]; actions: Opt[] }) {
  const [v, setV] = useState({ risk: risk ?? "", action: action ?? "" });
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <label className={label}>MyGRC risk<select value={v.risk} onChange={(e) => setV({ ...v, risk: e.target.value })} className={field}><option value="">— none —</option>{risks.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
      <label className={label}>Shared MyGRC corrective action<select value={v.action} onChange={(e) => setV({ ...v, action: e.target.value })} className={field}><option value="">— none —</option>{actions.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
      <div className="flex items-center gap-2"><Button type="button" size="sm" variant="outline" onClick={() => run(() => linkGrc(exceptionId, v.risk || null, v.action || null))}>Save links</Button><Err e={msg} /></div>
    </fieldset>
  );
}

export function RegisterImport({ domain, kinds }: { domain: string; kinds: string[] }) {
  const [text, setText] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [report, setReport] = useState<RegisterImportLine[] | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const { router } = useRun();
  const go = async () => {
    if (!text) return;
    setBusy(true);
    setMsg(null);
    const r = await importRegister(domain, text, name);
    setBusy(false);
    if (!r.ok) {
      setMsg(r.error ?? "Import failed.");
      setReport(r.report ?? null);
      return;
    }
    setReport(null);
    setDone(`${r.created ?? 0} created, ${r.updated ?? 0} updated.`);
    router.refresh();
  };
  const template = `ref,kind,title,department,counterparty,counterparty_ref,equipment_ref,asset,due_date,expiry_date,external_ref,external_as_of,mandatory\r\n,${kinds[0]},Example item,Operations,,,,,,2027-06-30,,,yes\r\n`;
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await f.text()); setName(f.name); setReport(null); setDone(null); } }} className="text-sm" />
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`} download={`${domain}-register-template.csv`} className="text-xs underline">Template</a>
        {text && <Button type="button" size="sm" disabled={busy} onClick={go}>{busy ? "Importing…" : `Import ${name}`}</Button>}
      </div>
      {report && <ul className="max-h-40 overflow-y-auto text-xs text-red-800">{report.filter((r) => r.error).map((r) => <li key={r.line}>Line {r.line}: {r.error}</li>)}</ul>}
      {done && <p className="text-xs text-green-800">{done}</p>}
      <Err e={msg} />
      <p className="text-xs text-muted-foreground">A line with a <code>ref</code> updates that item&apos;s status (valid until, due date, source reference and its date) — e.g. a certification status exported from Ultimo. A line without one creates a new item. Lines are checked before anything is written.</p>
    </div>
  );
}
