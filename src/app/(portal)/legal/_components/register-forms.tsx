"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import {
  addArbitrator,
  addClaimEvent,
  addRecovery,
  arbitratorStatus,
  createClaim,
  createLetter,
  deleteLesson,
  escalateClaim,
  findRef,
  lessonStatus,
  recoveryStatus,
  saveLesson,
  updateClaim,
  updateLetter,
} from "../register-actions";
import {
  APPOINTED_BY_LABEL,
  ARBITRATOR_ROLE_LABEL,
  CHANNEL_LABEL,
  CLAIM_EVENT_LABEL,
  CLAIM_KIND_LABEL,
  OUTCOME_LABEL,
  RECOVERY_ACTION_LABEL,
} from "@/lib/legal/registers";
import { CONFIDENTIALITY_LABEL, MATTER_TYPE_LABEL, POSITION_LABEL, RISK_LABEL } from "@/lib/legal/workflow";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
type Res = { ok: boolean; error?: string };
type Person = { id: string; name: string };

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const run = <R extends Res>(fn: () => Promise<R>, after?: (r: R) => void) => {
    setMsg(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setMsg(r.error ?? "Could not save.");
      else {
        after?.(r);
        router.refresh();
      }
    });
  };
  return { pending, msg, run, router };
}
const Err = ({ e }: { e: string | null }) => (e ? <span role="alert" className="text-sm text-red-700">{e}</span> : null);

type Spec = [key: string, text: string, type?: "text" | "date" | "area" | "number" | Record<string, string>, wide?: boolean];
function Fields({ v, setV, spec, cols = 3 }: { v: Record<string, string>; setV: (x: Record<string, string>) => void; spec: Spec[]; cols?: number }) {
  return (
    <div className={`grid gap-2 ${cols === 4 ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
      {spec.map(([k, l, type = "text", wide]) => (
        <label key={k} className={`${label} ${wide || type === "area" ? (cols === 4 ? "md:col-span-4" : "md:col-span-3") : ""}`}>
          {l}
          {typeof type === "object" ? (
            <select value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={field}>
              {Object.entries(type).map(([x, y]) => <option key={x} value={x}>{y}</option>)}
            </select>
          ) : type === "area" ? (
            <textarea rows={3} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={field} />
          ) : (
            <input type={type === "date" ? "date" : "text"} inputMode={type === "number" ? "decimal" : undefined} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={field} />
          )}
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pre-litigation claims
// ---------------------------------------------------------------------------
export function ClaimForm({ officers, departments, canAssign, me }: { officers: Person[]; departments: string[]; canAssign: boolean; me: string }) {
  const today = new Date().toISOString().slice(0, 10);
  const blank = { direction: "received", kind: "demand_letter", title: "", counterparty: "", received_on: today, response_due: "", currency: "XAF", amount_claimed: "", department: "", officer_id: me, risk_rating: "medium", confidentiality: "confidential", summary: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        cols={4}
        spec={[
          ["direction", "Direction", { received: "Received — against the company", sent: "Sent — by the company" }],
          ["kind", "Kind", CLAIM_KIND_LABEL],
          ["title", "Subject", "text"],
          ["counterparty", v.direction === "received" ? "From (claimant)" : "To (addressee)"],
          ["received_on", v.direction === "received" ? "Received on" : "Sent on", "date"],
          ["response_due", "Reply due by", "date"],
          ["amount_claimed", "Amount claimed", "number"],
          ["currency", "Currency"],
          ["risk_rating", "Risk", RISK_LABEL],
          ["confidentiality", "Confidentiality", CONFIDENTIALITY_LABEL],
          ["department", "Department concerned", Object.fromEntries([["", "—"], ...departments.map((d) => [d, d])])],
          ["summary", "What is claimed and why", "area"],
        ]}
      />
      {canAssign && (
        <div className="grid gap-2 md:grid-cols-4">
          <div className={label}>
            Handled by
            <SearchSelect value={v.officer_id} options={officers} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Search…" className={field} onChange={(x) => setV({ ...v, officer_id: x ?? me })} />
          </div>
        </div>
      )}
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => createClaim(v), (r) => r.id && router.push(`/legal/claims/${r.id}`))}>Register</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function ClaimStatusForm({ id, status, responseDue }: { id: string; status: string; responseDue: string | null }) {
  const [st, setSt] = useState(status);
  const [outcome, setOutcome] = useState("");
  const [due, setDue] = useState(responseDue ?? "");
  const { pending, msg, run } = useRun();
  const final = ["settled", "rejected", "closed", "withdrawn"].includes(st);
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-3">
        <label className={label}>
          Status
          <select value={st} onChange={(e) => setSt(e.target.value)} className={field}>
            <option value="open">Open</option>
            <option value="under_review">Under review</option>
            <option value="negotiating">Negotiating</option>
            <option value="responded">Responded</option>
            <option value="settled">Settled (finished)</option>
            <option value="rejected">Rejected / no further action (finished)</option>
            <option value="withdrawn">Withdrawn by the other side (finished)</option>
            <option value="closed">Closed (finished)</option>
          </select>
        </label>
        <label className={label}>Reply due by<input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={field} /></label>
        {final && <label className={label}>How it ended (recorded)<input value={outcome} onChange={(e) => setOutcome(e.target.value)} className={field} /></label>}
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => updateClaim(id, { status: st, outcome, response_due: due }))}>Save</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function ClaimEventForm({ id }: { id: string }) {
  const blank = { kind: "note", event_date: new Date().toISOString().slice(0, 10), body: "", amount: "", currency: "XAF" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  const money = v.kind === "offer_made" || v.kind === "offer_received";
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields
        v={v}
        setV={setV}
        cols={4}
        spec={[["kind", "What", CLAIM_EVENT_LABEL], ["event_date", "Date", "date"], ...(money ? ([["amount", "Amount offered", "number"], ["currency", "Currency"]] as Spec[]) : []), ["body", "Details", "area"]]}
      />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => addClaimEvent(id, v), () => setV(blank))}>Add to the log</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function EscalateForm({ id, categories, direction }: { id: string; categories: string[]; direction: string }) {
  const [v, setV] = useState<Record<string, string>>({ matter_type: "litigation", category: categories[0] ?? "", position: direction === "received" ? "defendant" : "claimant", reason: "" });
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields
        v={v}
        setV={setV}
        cols={4}
        spec={[
          ["matter_type", "Kind of case", MATTER_TYPE_LABEL],
          ["category", "Category", Object.fromEntries(categories.map((c) => [c, c]))],
          ["position", "Company is", POSITION_LABEL],
          ["reason", "Why it becomes a case (e.g. summons served on …)"],
        ]}
      />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" onClick={() => confirm("Open a case from this claim? The claim is kept and points to the new matter.") && run(() => escalateClaim(id, v), (r) => r.matterId && router.push(`/legal/matters/${r.matterId}`))}>
          Open a case
        </Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Correspondence register
// ---------------------------------------------------------------------------
export function LetterForm({
  people,
  me,
  link,
  replyTo,
}: {
  people: Person[];
  me: string;
  /** Prefilled case or claim (from a matter / claim page). */
  link?: { matterId?: string; claimId?: string; label: string };
  replyTo?: { id: string; ref: string; correspondent: string; direction: "incoming" | "outgoing"; subject: string };
}) {
  const today = new Date().toISOString().slice(0, 10);
  const blank = {
    direction: replyTo ? (replyTo.direction === "incoming" ? "outgoing" : "incoming") : "incoming",
    channel: "letter",
    correspondent: replyTo?.correspondent ?? "",
    subject: replyTo ? `Re: ${replyTo.subject}`.slice(0, 300) : "",
    letter_date: "",
    logged_on: today,
    their_ref: "",
    response_due: "",
    handled_by: me,
    ref: "",
    proof_of_delivery: "",
    delivered_on: "",
    confidentiality: "confidential",
    summary: "",
  };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run, router } = useRun();
  const [err, setErr] = useState<string | null>(null);
  const out = v.direction === "outgoing";
  const submit = () => {
    setErr(null);
    run(async () => {
      const extra: Record<string, string> = { reply_to_id: replyTo?.id ?? "", matter_id: link?.matterId ?? "", claim_id: link?.claimId ?? "" };
      if (!link && v.ref.trim()) {
        const f = await findRef(v.ref);
        if (!f.ok || !f.id) return { ok: false, error: f.error };
        extra[f.kind === "claim" ? "claim_id" : "matter_id"] = f.id;
      }
      return createLetter({ ...v, ...extra });
    }, (r) => (replyTo || link ? setV(blank) : r.id && router.push(`/legal/correspondence/${r.id}`)));
  };
  return (
    <fieldset disabled={pending} className="space-y-3">
      {replyTo && <p className="text-xs text-muted-foreground">Answers {replyTo.ref}: registering it marks {replyTo.ref} as answered.</p>}
      <Fields
        v={v}
        setV={setV}
        cols={4}
        spec={[
          ["direction", "Direction", { incoming: "Incoming (received)", outgoing: "Outgoing (sent)" }],
          ["channel", "Channel", CHANNEL_LABEL],
          ["correspondent", out ? "To" : "From"],
          ["subject", "Subject"],
          ["letter_date", "Date on the letter", "date"],
          ["logged_on", out ? "Sent on" : "Received on", "date"],
          ["their_ref", "Their reference"],
          ["response_due", out ? "Answer expected by" : "Reply due by", "date"],
          ...(out ? ([["proof_of_delivery", "Proof of delivery (tracking no., bailiff report, acknowledgment)"], ["delivered_on", "Delivered on", "date"]] as Spec[]) : []),
          ...(link ? [] : ([["ref", "Case or claim reference (optional, e.g. LEG-2026-004 or CLM-2026-002)"]] as Spec[])),
          ["confidentiality", "Confidentiality", CONFIDENTIALITY_LABEL],
          ["summary", "Summary", "area"],
        ]}
      />
      <div className="grid gap-2 md:grid-cols-4">
        <div className={label}>
          Handled by
          <SearchSelect value={v.handled_by} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Search…" className={field} onChange={(x) => setV({ ...v, handled_by: x ?? "" })} />
        </div>
        {link && <p className="self-end text-xs text-muted-foreground">Linked to {link.label}</p>}
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={submit}>{replyTo ? "Register the reply" : "Register"}</Button>
        <Err e={msg ?? err} />
      </div>
    </fieldset>
  );
}

export function LetterActions({ id, status, people, handledBy, direction }: { id: string; status: string; people: Person[]; handledBy: string | null; direction: string }) {
  const { pending, msg, run } = useRun();
  const [handler, setHandler] = useState(handledBy ?? "");
  const [ref, setRef] = useState("");
  const [pod, setPod] = useState("");
  const [delivered, setDelivered] = useState("");
  const waiting = status === "open" || status === "awaiting_reply";
  return (
    <fieldset disabled={pending} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {waiting && <Button type="button" size="sm" variant="outline" onClick={() => run(() => updateLetter(id, { status: "no_reply_needed" }))}>No reply needed</Button>}
        {waiting && <Button type="button" size="sm" variant="outline" onClick={() => run(() => updateLetter(id, { status: "answered" }))}>Mark answered (reply not in the register)</Button>}
        {status !== "closed" && <Button type="button" size="sm" variant="outline" onClick={() => run(() => updateLetter(id, { status: "closed" }))}>Close</Button>}
        {!waiting && <Button type="button" size="sm" variant="ghost" onClick={() => run(() => updateLetter(id, { status: "open" }))}>Reopen</Button>}
      </div>
      <div className="grid gap-2 md:grid-cols-4">
        <div className={label}>
          Handled by
          <SearchSelect value={handler} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Search…" className={field} onChange={(x) => setHandler(x ?? "")} />
        </div>
        <div className="flex items-end"><Button type="button" size="sm" variant="outline" onClick={() => run(() => updateLetter(id, { handled_by: handler }))}>Assign</Button></div>
        <label className={label}>Link to a case or claim (reference)<input value={ref} onChange={(e) => setRef(e.target.value)} className={field} placeholder="LEG-2026-004 / CLM-2026-002" /></label>
        <div className="flex items-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              run(async () => {
                const f = await findRef(ref);
                if (!f.ok || !f.id) return { ok: false, error: f.error };
                return updateLetter(id, f.kind === "claim" ? { claim_id: f.id } : { matter_id: f.id });
              }, () => setRef(""))
            }
          >
            Link
          </Button>
        </div>
      </div>
      {direction === "outgoing" && (
        <div className="grid gap-2 md:grid-cols-4">
          <label className={`${label} md:col-span-2`}>Proof of delivery<input value={pod} onChange={(e) => setPod(e.target.value)} className={field} /></label>
          <label className={label}>Delivered on<input type="date" value={delivered} onChange={(e) => setDelivered(e.target.value)} className={field} /></label>
          <div className="flex items-end"><Button type="button" size="sm" variant="outline" onClick={() => run(() => updateLetter(id, { proof_of_delivery: pod, delivered_on: delivered }))}>Record delivery</Button></div>
        </div>
      )}
      <Err e={msg} />
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Arbitrators
// ---------------------------------------------------------------------------
export function ArbitratorForm({ matterId, proceedings }: { matterId: string; proceedings: { id: string; label: string }[] }) {
  const blank = { name: "", role: "sole", appointed_by: "institution", proceeding_id: proceedings[0]?.id ?? "", nominated_on: "", nationality: "", contact: "", conflict_checked: "false", conflict_note: "", fee_arrangement: "", notes: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields
        v={v}
        setV={setV}
        cols={4}
        spec={[
          ["name", "Name"],
          ["role", "Role", ARBITRATOR_ROLE_LABEL],
          ["appointed_by", "Appointed / nominated by", APPOINTED_BY_LABEL],
          ["nominated_on", "Nominated on", "date"],
          ...(proceedings.length ? ([["proceeding_id", "Arbitration", Object.fromEntries([["", "—"], ...proceedings.map((p) => [p.id, p.label])])]] as Spec[]) : []),
          ["nationality", "Nationality"],
          ["contact", "Contact"],
          ["fee_arrangement", "Fees (e.g. institution scale, hourly)"],
          ["conflict_note", "Disclosures / conflicts noted"],
          ["notes", "Notes"],
        ]}
      />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.conflict_checked === "true"} onChange={(e) => setV({ ...v, conflict_checked: String(e.target.checked) })} /> Conflict check done</label>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => addArbitrator(matterId, v), () => setV(blank))}>Add to the tribunal</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function ArbitratorStatus({ id, matterId, status, conflictChecked }: { id: string; matterId: string; status: string; conflictChecked: boolean }) {
  const { pending, msg, run } = useRun();
  const act = (st: string, v: Record<string, string> = {}) => run(() => arbitratorStatus(id, matterId, st, v));
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      {status === "proposed" && <button type="button" disabled={pending} className="underline" onClick={() => { const d = prompt("Confirmed on (YYYY-MM-DD):", new Date().toISOString().slice(0, 10)); if (d) act("confirmed", { confirmed_on: d }); }}>Confirmed</button>}
      {["proposed", "confirmed"].includes(status) && <button type="button" disabled={pending} className="underline" onClick={() => { const n = prompt("Grounds of the challenge:"); if (n) act("challenged", { note: n }); }}>Challenge</button>}
      {["proposed", "confirmed", "challenged"].includes(status) && (
        <>
          <button type="button" disabled={pending} className="underline" onClick={() => confirm("Mark as replaced?") && act("replaced")}>Replaced</button>
          <button type="button" disabled={pending} className="underline" onClick={() => confirm("Mark as resigned?") && act("resigned")}>Resigned</button>
          <button type="button" disabled={pending} className="underline" onClick={() => confirm("Mark as removed?") && act("removed")}>Removed</button>
        </>
      )}
      {status === "challenged" && <button type="button" disabled={pending} className="underline" onClick={() => act("confirmed", { confirmed_on: new Date().toISOString().slice(0, 10) })}>Challenge rejected — confirmed</button>}
      {!conflictChecked && <button type="button" disabled={pending} className="underline" onClick={() => act(status, { conflict_checked: "true" })}>Conflict check done</button>}
      <Err e={msg} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Recovery (enforcement)
// ---------------------------------------------------------------------------
export function RecoveryForm({ matterId, decisions, currency }: { matterId: string; decisions: { id: string; label: string }[]; currency: string }) {
  const blank = { action: "bailiff_service", action_date: new Date().toISOString().slice(0, 10), status: "done", agent: "", decision_id: decisions[0]?.id ?? "", amount_recovered: "", cost_amount: "", currency, note: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields
        v={v}
        setV={setV}
        cols={4}
        spec={[
          ["action", "Step", RECOVERY_ACTION_LABEL],
          ["action_date", "Date", "date"],
          ["status", "Status", { done: "Done", planned: "Planned", failed: "Failed" }],
          ["agent", "Bailiff / agent"],
          ...(decisions.length ? ([["decision_id", "Enforcing", Object.fromEntries([["", "—"], ...decisions.map((d) => [d.id, d.label])])]] as Spec[]) : []),
          ...(v.status === "done" ? ([["amount_recovered", "Amount recovered", "number"]] as Spec[]) : []),
          ["cost_amount", "Cost of the step", "number"],
          ["currency", "Currency"],
          ["note", "Note", "area"],
        ]}
      />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => addRecovery(matterId, v), () => setV(blank))}>Record the step</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function RecoveryOutcome({ id, matterId, currency }: { id: string; matterId: string; currency: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      <button type="button" disabled={pending} className="underline" onClick={() => { const a = prompt(`Done — amount recovered in ${currency} (leave empty if none):`, ""); if (a !== null) run(() => recoveryStatus(id, matterId, "done", { amount_recovered: a, currency })); }}>Done</button>
      <button type="button" disabled={pending} className="underline" onClick={() => { const n = prompt("Why did it fail?"); if (n) run(() => recoveryStatus(id, matterId, "failed", { note: n })); }}>Failed</button>
      <button type="button" disabled={pending} className="text-muted-foreground underline" onClick={() => confirm("Cancel this planned step?") && run(() => recoveryStatus(id, matterId, "cancelled", {}))}>Cancel</button>
      <Err e={msg} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Lessons learned
// ---------------------------------------------------------------------------
export function LessonForm({ id, initial, from, categories }: { id?: string; initial?: Record<string, string>; from?: { matterId?: string; claimId?: string; label: string }; categories: string[] }) {
  const blank = { title: "", category: "", matter_type: "", outcome: "", context: "", lesson: "", recommendation: "", tags: "", ...(initial ?? {}) };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      {from && <p className="text-xs text-muted-foreground">From {from.label}. Write it so anyone with knowledge access may read it: no privileged detail, no personal data.</p>}
      <Fields
        v={v}
        setV={setV}
        cols={4}
        spec={[
          ["title", "Title", "text", true],
          ["category", "Category", Object.fromEntries([["", "—"], ...categories.map((c) => [c, c])])],
          ["matter_type", "Kind of case", Object.fromEntries([["", "—"], ...Object.entries(MATTER_TYPE_LABEL)])],
          ["outcome", "Outcome", Object.fromEntries([["", "—"], ...Object.entries(OUTCOME_LABEL).filter(([k]) => k !== "not_recorded")])],
          ["tags", "Tags (comma-separated)"],
          ["context", "What happened (context)", "area"],
          ["lesson", "Lesson learned", "area"],
          ["recommendation", "Recommendation for next time", "area"],
        ]}
      />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => saveLesson({ ...v, matter_id: from?.matterId, claim_id: from?.claimId }, id), () => !id && setV(blank))}>
          {id ? "Save" : "Save as draft"}
        </Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function LessonActions({ id, status, canManage, canDelete }: { id: string; status: string; canManage: boolean; canDelete: boolean }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      {canManage && status === "draft" && <button type="button" disabled={pending} className="font-medium underline" onClick={() => run(() => lessonStatus(id, "published"))}>Publish</button>}
      {canManage && status === "published" && <button type="button" disabled={pending} className="underline" onClick={() => confirm("Archive this lesson? It stays on record.") && run(() => lessonStatus(id, "archived"))}>Archive</button>}
      {canManage && status === "archived" && <button type="button" disabled={pending} className="underline" onClick={() => run(() => lessonStatus(id, "published"))}>Republish</button>}
      {canDelete && status === "draft" && <button type="button" disabled={pending} className="text-muted-foreground underline" onClick={() => confirm("Delete this draft?") && run(() => deleteLesson(id))}>Delete draft</button>}
      <Err e={msg} />
    </span>
  );
}
