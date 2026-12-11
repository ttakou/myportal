"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SEVERITY_LABEL } from "@/lib/compliance/rules";
import { ASSIGNMENT_CATEGORY_LABEL, checkLcRows, LC_CATEGORY_LABEL, LC_TEMPLATE, parseCsv, type LcImportCheck } from "@/lib/compliance/governance";
import {
  addChangeAction,
  addImpact,
  addLcMeasurement,
  assignmentStep,
  changeActionStep,
  changeStep,
  deleteAssignment,
  deleteLcTarget,
  importLcMeasurements,
  lcIndicatorStep,
  removeImpact,
  reviewImpact,
  reviewLcMeasurement,
  saveAssignment,
  saveChange,
  saveLcIndicator,
  saveLcTarget,
  withdrawLcMeasurement,
} from "../governance-actions";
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
// Directives
// ---------------------------------------------------------------------------
export function AssignmentForm({ sourceId, departments, people }: { sourceId: string; departments: string[]; people: Person[] }) {
  const blank = { requirement: "", category: "implementation", department: departments[0] ?? "", due_date: "", owner_id: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields v={v} setV={setV} spec={[["requirement", "Requirement for the department", "area"], ["category", "Kind", ASSIGNMENT_CATEGORY_LABEL], ["department", "Department", opts(departments)], ["due_date", "Due by", "date"]]} />
      <PersonPick v={v} setV={setV} k="owner_id" text="Owner" people={people} />
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveAssignment(sourceId, v), () => setV(blank))}>Assign</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function AssignmentSteps({ sourceId, id, status, isOwner, canManage, canVerify }: { sourceId: string; id: string; status: string; isOwner: boolean; canManage: boolean; canVerify: boolean }) {
  const { pending, msg, run, ask } = useAsk();
  const open = ["assigned", "in_progress"].includes(status);
  return (
    <span className="flex flex-wrap items-center gap-1">
      {open && (isOwner || canManage) && status === "assigned" && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => assignmentStep(sourceId, id, "start", ""))}>Start</Button>}
      {open && (isOwner || canManage) && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => assignmentStep(sourceId, id, "submit", ""))}>Submit</Button>}
      {status === "submitted" && canVerify && (
        <>
          <Button type="button" size="sm" disabled={pending} onClick={() => run(() => assignmentStep(sourceId, id, "verify", ""))}>Verify</Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("What is missing?", (n) => assignmentStep(sourceId, id, "return", n))}>Return</Button>
        </>
      )}
      {canManage && !["verified", "not_applicable"].includes(status) && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why does it not apply to this department?", (n) => assignmentStep(sourceId, id, "not_applicable", n))}>Not applicable</Button>}
      {canManage && status === "not_applicable" && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why is it reopened?", (n) => assignmentStep(sourceId, id, "reopen", n))}>Reopen</Button>}
      {canManage && status === "assigned" && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => confirm("Remove this assignment?") && run(() => deleteAssignment(sourceId, id))}>Remove</Button>}
      <Err e={msg} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Local content
// ---------------------------------------------------------------------------
export function LcIndicatorForm({ id, initial, departments, clauses, people }: { id?: string; initial?: Record<string, string>; departments: string[]; clauses: Opt[]; people: Person[] }) {
  const blank = { code: "", name: "", category: "employment", unit: "%", direction: "at_least", department: departments[0] ?? "", clause_id: "", data_source: "", definition: "", eligibility: "", owner_id: "" };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["code", "Code (used in imports)"],
          ["name", "Indicator"],
          ["category", "Category", LC_CATEGORY_LABEL],
          ["unit", "Unit (%, people, XAF, hours)"],
          ["direction", "Target means", { at_least: "At least the target", at_most: "At most the target" }],
          ["department", "Department", opts(departments)],
          ["clause_id", "Source clause (PSC / law)", choose(clauses, "— none —")],
          ["data_source", "Approved data source (HR, SUN, procurement…)"],
          ["definition", "Calculation definition", "area"],
          ["eligibility", "Eligibility definition (who / what counts as local)", "area"],
        ]}
      />
      <PersonPick v={v} setV={setV} k="owner_id" text="Owner (reports the figures)" people={people} />
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveLcIndicator(v, id), (r) => "id" in r && r.id && r.id !== id && router.push(`/compliance/local-content/${r.id}`))}>{id ? "Save" : "Define the indicator"}</Button>
        <Err e={msg} />
      </div>
      {id && <p className="text-xs text-muted-foreground">Changing what is measured (code, unit, direction, definitions, clause, source) sends a validated indicator back for validation.</p>}
    </fieldset>
  );
}

export function LcIndicatorSteps({ id, status, canValidate, canRetire }: { id: string; status: string; canValidate: boolean; canRetire: boolean }) {
  const { pending, msg, run, ask } = useAsk();
  return (
    <span className="flex flex-wrap items-center gap-2">
      {status === "draft" && canValidate && <Button type="button" size="sm" disabled={pending} onClick={() => run(() => lcIndicatorStep(id, "validate", ""))}>Validate the definition</Button>}
      {status !== "retired" && canRetire && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why is the indicator retired?", (n) => lcIndicatorStep(id, "retire", n))}>Retire</Button>}
      <Err e={msg} />
    </span>
  );
}

export function LcTargetForm({ indicatorId }: { indicatorId: string }) {
  const blank = { period_label: "", target: "", period_start: "", period_end: "", note: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields v={v} setV={setV} spec={[["period_label", "Period (e.g. 2026)"], ["target", "Target", "number"], ["period_start", "From", "date"], ["period_end", "To", "date"], ["note", "Basis (approved plan, clause)", "text", true]]} />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => saveLcTarget(indicatorId, v), () => setV(blank))}>Set target</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function DeleteTarget({ indicatorId, id }: { indicatorId: string; id: string }) {
  const { pending, msg, run } = useRun();
  return <span className="inline-flex items-center gap-1"><Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => confirm("Remove this target?") && run(() => deleteLcTarget(indicatorId, id))}>×</Button><Err e={msg} /></span>;
}

export function LcMeasurementForm({ indicatorId }: { indicatorId: string }) {
  const blank = { period_label: "", actual: "", numerator: "", denominator: "", source_ref: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields v={v} setV={setV} spec={[["period_label", "Period"], ["actual", "Actual (or leave blank)", "number"], ["numerator", "Numerator", "number"], ["denominator", "Denominator", "number"], ["source_ref", "Source extract reference", "text", true]]} />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" onClick={() => run(() => addLcMeasurement(indicatorId, v), () => setV(blank))}>Report figure</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function MeasurementSteps({ indicatorId, id, canReview, canWithdraw }: { indicatorId: string; id: string; canReview: boolean; canWithdraw: boolean }) {
  const { pending, msg, run, ask } = useAsk();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {canReview && <Button type="button" size="sm" disabled={pending} onClick={() => run(() => reviewLcMeasurement(indicatorId, id, true, ""))}>Approve</Button>}
      {canReview && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why is the figure rejected?", (n) => reviewLcMeasurement(indicatorId, id, false, n))}>Reject</Button>}
      {canWithdraw && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => withdrawLcMeasurement(indicatorId, id))}>Withdraw</Button>}
      <Err e={msg} />
    </span>
  );
}

export function LcImport({ validatedCodes }: { validatedCodes: string[] }) {
  const [report, setReport] = useState<LcImportCheck[] | null>(null);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [name, setName] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const { pending, msg, run } = useRun();
  const read = async (f: File) => {
    setDone(null);
    const parsed = parseCsv(await f.text());
    setRows(parsed);
    setName(f.name);
    setReport(checkLcRows(parsed, new Set(validatedCodes)));
  };
  const bad = report?.filter((r) => r.error) ?? [];
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} className="text-sm" />
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(LC_TEMPLATE)}`} download="local-content-template.csv" className="text-xs underline">Template</a>
      </div>
      {report && (
        <>
          <p className="text-xs">{report.length} line{report.length === 1 ? "" : "s"} · {bad.length} with an error{bad.length ? " — nothing will be imported until they are fixed" : ""}</p>
          {bad.length > 0 && <ul className="max-h-40 overflow-y-auto text-xs text-red-800">{bad.map((b) => <li key={b.line}>Line {b.line}: {b.error}</li>)}</ul>}
          {bad.length === 0 && report.length > 0 && (
            <Button type="button" size="sm" disabled={pending} onClick={() => run(() => importLcMeasurements(rows, name), (r) => { setDone(`${"created" in r ? r.created : 0} figure(s) imported, awaiting approval.`); setReport(null); })}>Import {report.length} figure{report.length === 1 ? "" : "s"}</Button>
          )}
        </>
      )}
      {done && <p className="text-xs text-green-800">{done}</p>}
      <Err e={msg} />
      <p className="text-xs text-muted-foreground">Columns: code, period, actual — or numerator and denominator — and source_ref. Imported figures still need approval by a validator other than the importer.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Regulatory change
// ---------------------------------------------------------------------------
export function ChangeForm({ id, initial, departments, sources, people, approvers, canNameApprover }: { id?: string; initial?: Record<string, string>; departments: string[]; sources: Opt[]; people: Person[]; approvers: Person[]; canNameApprover: boolean }) {
  const blank = { title: "", change_source: "", source_id: "", previous_source_id: "", published_on: "", effective_date: "", transition_end: "", impact: "", department: departments[0] ?? "", summary: "", gap: "", owner_id: "", approver_id: "" };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["title", "Change", "text", true],
          ["change_source", "Where it came from (gazette, HQ, regulator letter)"],
          ["department", "Lead department", opts(departments)],
          ["source_id", "New text in the legal register", choose(sources, "— not registered yet —")],
          ["previous_source_id", "Version it replaces", choose(sources, "— none —")],
          ["published_on", "Published on", "date"],
          ["effective_date", "Effective on", "date"],
          ["transition_end", "Transition ends", "date"],
          ["impact", "Impact", { "": "— not assessed —", ...SEVERITY_LABEL }],
          ["summary", "What changes", "area"],
          ["gap", "Gap against current practice", "area"],
        ]}
      />
      <div className="grid gap-2 md:grid-cols-2">
        <PersonPick v={v} setV={setV} k="owner_id" text="Coordinator" people={people} />
        {canNameApprover && <PersonPick v={v} setV={setV} k="approver_id" text="Approver (decides closure)" people={approvers} />}
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveChange(canNameApprover ? v : { ...v, approver_id: undefined }, id), (r) => "id" in r && r.id && r.id !== id && router.push(`/compliance/changes/${r.id}`))}>{id ? "Save" : "Register the change"}</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function ChangeSteps({ id, status, canManage, canApprove }: { id: string; status: string; canManage: boolean; canApprove: boolean }) {
  const { pending, msg, run, ask } = useAsk();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "assessing" && canManage && <Button type="button" size="sm" disabled={pending} onClick={() => run(() => changeStep(id, "applicable", ""))}>Applicable — start implementation</Button>}
      {status === "assessing" && canApprove && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("Basis for declaring it not applicable", (n) => changeStep(id, "not_applicable", n))}>Not applicable</Button>}
      {status === "implementing" && canApprove && <Button type="button" size="sm" disabled={pending} onClick={() => ask("Readiness statement for closure", (n) => changeStep(id, "close", n))}>Close — ready</Button>}
      <Err e={msg} />
    </div>
  );
}

export function ImpactAdd({ changeId, obligations }: { changeId: string; obligations: Opt[] }) {
  const [o, setO] = useState("");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={`${label} min-w-[16rem] flex-1`}>Affected obligation<select value={o} onChange={(e) => setO(e.target.value)} className={field}><option value="">— choose —</option>{obligations.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
      <Button type="button" size="sm" variant="outline" disabled={!o} onClick={() => run(() => addImpact(changeId, o), () => setO(""))}>Link</Button>
      <Err e={msg} />
    </fieldset>
  );
}

export function ImpactSteps({ changeId, id, review }: { changeId: string; id: string; review: string }) {
  const { pending, msg, run, ask } = useAsk();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {review === "pending" && (
        <>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => reviewImpact(changeId, id, "updated", ""))}>Obligation updated</Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why is no change needed?", (n) => reviewImpact(changeId, id, "no_change", n))}>No change</Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => reviewImpact(changeId, id, "retired", ""))}>Retired</Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => removeImpact(changeId, id))}>Unlink</Button>
        </>
      )}
      {review !== "pending" && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => reviewImpact(changeId, id, "pending", ""))}>Reopen review</Button>}
      <Err e={msg} />
    </span>
  );
}

export function ChangeActionForm({ changeId, people }: { changeId: string; people: Person[] }) {
  const blank = { title: "", due_date: "", owner_id: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields v={v} setV={setV} spec={[["title", "Implementation action", "text", true], ["due_date", "Due by", "date"]]} />
      <PersonPick v={v} setV={setV} k="owner_id" text="Owner" people={people} />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" onClick={() => run(() => addChangeAction(changeId, v), () => setV(blank))}>Add action</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function ChangeActionSteps({ changeId, id, status, isOwner, canManage }: { changeId: string; id: string; status: string; isOwner: boolean; canManage: boolean }) {
  const { pending, msg, ask, run } = useAsk();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {status === "open" && (isOwner || canManage) && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("What was done?", (n) => changeActionStep(changeId, id, "done", n))}>Done</Button>}
      {status === "done" && canManage && !isOwner && (
        <>
          <Button type="button" size="sm" disabled={pending} onClick={() => run(() => changeActionStep(changeId, id, "verify", ""))}>Verify</Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("What is missing?", (n) => changeActionStep(changeId, id, "reopen", n))}>Reopen</Button>
        </>
      )}
      {canManage && ["open", "done"].includes(status) && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("Why is it cancelled?", (n) => changeActionStep(changeId, id, "cancel", n))}>Cancel</Button>}
      <Err e={msg} />
    </span>
  );
}
