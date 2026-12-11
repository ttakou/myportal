"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SEVERITY_LABEL } from "@/lib/compliance/rules";
import { COMMITMENT_CATEGORY_LABEL, CONTRACT_STATUS_LABEL, CONTRACT_TYPE_LABEL } from "@/lib/compliance/psc";
import { commitmentStep, deleteCommitment, deleteSchedule, reportActuals, saveCommitment, saveContract, saveSchedule } from "../psc-actions";
import { Err, Fields, field, label, opts, PersonPick, useRun, type Person, type Spec } from "./stage2-forms";

type Opt = { id: string; label: string };
const choose = (xs: Opt[], empty: string) => Object.fromEntries([["", empty], ...xs.map((x) => [x.id, x.label])]);

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------
export function ContractForm({ id, initial, sources, canRestrict }: { id?: string; initial?: Record<string, string>; sources: Opt[]; canRestrict: boolean }) {
  const blank = { name: "", contract_type: "psc", contract_number: "", block: "", operator: "", parties: "", effective_date: "", expiry_date: "", source_id: "", status: "active", restricted: "false", summary: "" };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run, router } = useRun();
  const spec: Spec[] = [
    ["name", "Contract", "text", true],
    ["contract_type", "Type", CONTRACT_TYPE_LABEL],
    ["contract_number", "Number"],
    ["block", "Block / licence area"],
    ["operator", "Operator"],
    ["effective_date", "Effective on", "date"],
    ["expiry_date", "Expires on", "date"],
    ["status", "Status", CONTRACT_STATUS_LABEL],
    ["source_id", "Contract text in the legal register (for clause traceability)", choose(sources, "— not linked —")],
    ...(canRestrict ? ([["restricted", "Confidentiality", { false: "Normal (PSC readers)", true: "Restricted (partner information)" }]] as Spec[]) : []),
    ["parties", "Parties (State, NOC, partners and interests)", "area"],
    ["summary", "Key terms summary", "area"],
  ];
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields v={v} setV={setV} spec={spec} />
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveContract(v, id), (r) => "id" in r && r.id && r.id !== id && router.push(`/compliance/psc/${r.id}`))}>{id ? "Save" : "Register the contract"}</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Commitments
// ---------------------------------------------------------------------------
export function CommitmentForm({ contractId, id, initial, clauses, obligations, departments, people }: { contractId: string; id?: string; initial?: Record<string, string>; clauses: Opt[]; obligations: Opt[]; departments: string[]; people: Person[] }) {
  const blank = { title: "", category: "work_program", contract_year: "1", calendar_year: "", article: "", clause_id: "", department: departments[0] ?? "", owner_id: "", due_date: "", unit: "", committed_quantity: "", actual_quantity: "", currency: "USD", committed_value: "", actual_value: "", approval_required: "false", approval_ref: "", approved_on: "", obligation_id: "", description: "" };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["title", "Commitment", "text", true],
          ["category", "Category", COMMITMENT_CATEGORY_LABEL],
          ["contract_year", "Contract year", "number"],
          ["calendar_year", "Calendar year", "number"],
          ["due_date", "Due by", "date"],
          ["article", "Article"],
          ["clause_id", "Clause (traceability; required to submit)", choose(clauses, "— choose —")],
          ["department", "Department", opts(departments, "—")],
          ["obligation_id", "Recurring obligation it feeds", choose(obligations, "— none —")],
          ["unit", "Unit (wells, km², people…)"],
          ["committed_quantity", "Committed quantity", "number"],
          ["actual_quantity", "Actual quantity", "number"],
          ["currency", "Currency"],
          ["committed_value", "Committed value", "number"],
          ["actual_value", "Actual value", "number"],
          ["approval_required", "Government approval", { false: "Not required", true: "Required before closing" }],
          ["approval_ref", "Approval reference"],
          ["approved_on", "Approved on", "date"],
          ["description", "Details (what the clause requires)", "area"],
        ]}
      />
      <PersonPick v={v} setV={setV} k="owner_id" text="Owner" people={people} />
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveCommitment({ ...v, contract_id: contractId }, id), (r) => "id" in r && r.id && r.id !== id && router.push(`/compliance/psc/commitments/${r.id}`))}>{id ? "Save" : "Add the commitment"}</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function ActualsForm({ id, initial, unit, currency }: { id: string; initial: Record<string, string>; unit: string | null; currency: string | null }) {
  const [v, setV] = useState<Record<string, string>>(initial);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["actual_quantity", `Actual quantity${unit ? ` (${unit})` : ""}`, "number"],
          ["actual_value", `Actual value${currency ? ` (${currency})` : ""}`, "number"],
          ["approval_ref", "Government approval reference"],
          ["approved_on", "Approved on", "date"],
        ]}
      />
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" onClick={() => run(() => reportActuals(id, v))}>Save actuals</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

/** The commitment workflow; the database refuses any step the reader may not take. */
export function CommitmentSteps({ id, status, isActor, canManage, canVerify }: { id: string; status: string; isActor: boolean; canManage: boolean; canVerify: boolean }) {
  const { pending, msg, run } = useRun();
  const [note, setNote] = useState("");
  const open = ["planned", "in_progress"].includes(status);
  const ask = (q: string, step: string) => {
    const n = prompt(q);
    if (n) run(() => commitmentStep(id, step, n));
  };
  return (
    <div className="space-y-2">
      {open && (isActor || canManage) && (
        <fieldset disabled={pending} className="space-y-2">
          <label className={label}>Note for the verifier<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
          <div className="flex flex-wrap gap-2">
            {status === "planned" && <Button type="button" size="sm" variant="outline" onClick={() => run(() => commitmentStep(id, "start", ""))}>Start</Button>}
            <Button type="button" size="sm" onClick={() => run(() => commitmentStep(id, "submit_achieved", note))}>Submit as achieved</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => run(() => commitmentStep(id, "submit_partial", note))}>Submit as partially achieved</Button>
          </div>
        </fieldset>
      )}
      {status === "pending_verification" && canVerify && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={pending} onClick={() => run(() => commitmentStep(id, "verify", note))}>Verify</Button>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("What is missing or wrong?", "send_back")}>Send back</Button>
        </div>
      )}
      {canManage && !["achieved", "partially_achieved", "not_achieved", "waived"].includes(status) && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why was the commitment not achieved?", "not_achieved")}>Record as not achieved</Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Basis of the waiver (the approval reference must be on the commitment)", "waive")}>Waived by the State</Button>
        </div>
      )}
      <Err e={msg} />
    </div>
  );
}

export function DeleteCommitment({ id, contractId }: { id: string; contractId: string }) {
  const { pending, msg, run, router } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => confirm("Remove this planned commitment?") && run(() => deleteCommitment(id, contractId), () => router.push(`/compliance/psc/${contractId}`))}>Remove</Button>
      <Err e={msg} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Report schedules
// ---------------------------------------------------------------------------
export function ScheduleForm({ people, departments, categories, entities, assets }: { people: Person[]; departments: string[]; categories: string[]; entities: string[]; assets: string[] }) {
  const blank = { name: "", frequency: "monthly", department: "", category: "", entity: "", asset: "", severity: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const [to, setTo] = useState<string[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({ p: "" });
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["name", "Report name", "text", true],
          ["frequency", "Sent", { weekly: "Weekly (Monday)", monthly: "Monthly (1st)", quarterly: "Quarterly (1 Jan/Apr/Jul/Oct)" }],
          ["department", "Department", opts(departments, "All")],
          ["category", "Category", opts(categories, "All")],
          ["severity", "Severity", { "": "All", ...SEVERITY_LABEL }],
          ["entity", "Entity", opts(entities, "All")],
          ["asset", "Asset / site", opts(assets, "All")],
        ]}
      />
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[16rem] flex-1">
          <PersonPick v={pick} setV={(x) => { setPick(x); if (x.p && !to.includes(x.p)) setTo([...to, x.p]); }} k="p" text="Add a recipient (MyCompliance dashboard readers only)" people={people} />
        </div>
      </div>
      <ul className="flex flex-wrap gap-2 text-xs">
        {to.map((id) => (
          <li key={id} className="rounded-full border px-2 py-0.5">
            {people.find((p) => p.id === id)?.name ?? id} <button type="button" aria-label="Remove recipient" onClick={() => setTo(to.filter((x) => x !== id))}>×</button>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveSchedule({ ...v, recipients: to.join(",") }), () => { setV(blank); setTo([]); })}>Schedule</Button>
        <Err e={msg} />
      </div>
      <p className="text-xs text-muted-foreground">Recipients get a notice with a link to the filtered dashboard, never the figures themselves; each sees only what their own access allows, and anyone who has lost dashboard access is skipped.</p>
    </fieldset>
  );
}

export function ScheduleActions({ id, active, values }: { id: string; active: boolean; values: Record<string, string> }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => saveSchedule({ ...values, active: String(!active) }, id))}>{active ? "Pause" : "Resume"}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => confirm("Delete this schedule?") && run(() => deleteSchedule(id))}>Delete</Button>
      <Err e={msg} />
    </span>
  );
}
