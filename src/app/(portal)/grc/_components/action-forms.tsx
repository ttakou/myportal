"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { actionStep, addProgress, createAction, decideExtension, requestExtension, type ActionInput } from "../corrective-actions";
import { ACTION_STEP_LABEL, type ActionStepCheck } from "@/lib/grc/actions";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
type Person = { id: string; name: string; department: string | null };
type Opt = { id: string; label: string; department?: string };
const personLabel = (p: Person) => (p.department ? `${p.name} — ${p.department}` : p.name);

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Could not save.");
      else {
        after?.();
        router.refresh();
      }
    });
  };
  return { pending, error, run, router };
}

export function ActionForm({
  initial,
  people,
  departments,
  risks,
  findings,
  deficiencies,
}: {
  initial: ActionInput;
  people: Person[];
  departments: string[];
  risks: Opt[];
  findings: Opt[];
  deficiencies: Opt[];
}) {
  const [v, setV] = useState<ActionInput>(initial);
  const { pending, error, run, router } = useAction();
  const set = (k: keyof ActionInput) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const pickSource = (k: "riskId" | "findingId" | "deficiencyId", list: Opt[]) => (e: { target: { value: string } }) => {
    const o = list.find((x) => x.id === e.target.value);
    setV((x) => ({ ...x, riskId: "", findingId: "", deficiencyId: "", [k]: e.target.value, department: o?.department || x.department }));
  };
  const person = (k: "ownerId" | "verifierId") => (
    <SearchSelect value={v[k] || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={personLabel} placeholder="Search a person…" className={field} onChange={(id) => setV((x) => ({ ...x, [k]: id ?? "" }))} />
  );
  return (
    <div className="space-y-4">
      <fieldset disabled={pending} className="grid gap-4 md:grid-cols-2">
        <p className="text-xs text-muted-foreground md:col-span-2">Link the action to one source.</p>
        <label className={label}>
          Risk
          <select value={v.riskId ?? ""} onChange={pickSource("riskId", risks)} className={field}>
            <option value="">—</option>
            {risks.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>
        <label className={label}>
          Audit finding (released)
          <select value={v.findingId ?? ""} onChange={pickSource("findingId", findings)} className={field}>
            <option value="">—</option>
            {findings.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>
        <label className={label}>
          Control deficiency
          <select value={v.deficiencyId ?? ""} onChange={pickSource("deficiencyId", deficiencies)} className={field}>
            <option value="">—</option>
            {deficiencies.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </label>
        <label className={label}>
          Department *
          <select value={v.department} onChange={set("department")} className={field}>
            <option value="">Choose…</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label className={`${label} md:col-span-2`}>Action *<input value={v.title} onChange={set("title")} className={field} /></label>
        <label className={`${label} md:col-span-2`}>Details<textarea rows={2} value={v.description ?? ""} onChange={set("description")} className={field} /></label>
        <div className={label}>Owner (does the work) *{person("ownerId")}</div>
        <div className={label}>Verifier (checks the evidence; not the owner) *{person("verifierId")}</div>
        <label className={label}>Due date *<input type="date" value={v.dueDate} onChange={set("dueDate")} className={field} /></label>
        <label className={label}>Evidence expected *<input value={v.expectedEvidence} onChange={set("expectedEvidence")} className={field} placeholder="e.g. Signed review log for Q1" /></label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const res = await createAction(v);
              if (res.ok && res.id) router.push(`/grc/actions/${res.id}`);
              return res;
            })
          }
        >
          Create action
        </Button>
        {error && <span className="text-sm text-destructive">{error}</span>}
      </div>
    </div>
  );
}

export function ActionStepPanel({ id, checks }: { id: string; checks: ActionStepCheck[] }) {
  const [note, setNote] = useState("");
  const [evidence, setEvidence] = useState("");
  const { pending, error, run } = useAction();
  if (!checks.length) return null;
  const submitting = checks.some((c) => c.step === "submit" && c.allowed);
  return (
    <div className="space-y-2">
      <label className={label}>{submitting ? "What was done (recorded)" : "Comment (recorded; required to return or reopen)"}<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
      {submitting && <label className={label}>Where the evidence is kept<input value={evidence} onChange={(e) => setEvidence(e.target.value)} className={field} /></label>}
      <div className="flex flex-wrap gap-2">
        {checks.map((c) => (
          <Button
            key={c.step}
            type="button"
            size="sm"
            variant={c.step === "return" || c.step === "reopen" ? "outline" : "default"}
            disabled={!c.allowed || pending}
            title={c.reason}
            onClick={() => window.confirm(`${ACTION_STEP_LABEL[c.step]}? This is recorded.`) && run(() => actionStep(id, c.step, note, evidence), () => { setNote(""); setEvidence(""); })}
          >
            {ACTION_STEP_LABEL[c.step]}
          </Button>
        ))}
      </div>
      <ul className="text-xs text-muted-foreground">{checks.filter((c) => !c.allowed).map((c) => <li key={c.step}>{ACTION_STEP_LABEL[c.step]}: {c.reason}</li>)}</ul>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export function ProgressForm({ id, current }: { id: string; current: number }) {
  const [note, setNote] = useState("");
  const [pct, setPct] = useState(String(Math.min(current, 99)));
  const { pending, error, run } = useAction();
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className={`${label} min-w-[16rem] flex-1`}>Progress note<input value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
      <label className={label}>Done (%)<input type="number" min={0} max={99} value={pct} onChange={(e) => setPct(e.target.value)} className={`${field} w-24`} /></label>
      <Button type="button" size="sm" variant="outline" disabled={pending || !note.trim()} onClick={() => run(() => addProgress(id, note, Number(pct)), () => setNote(""))}>Record progress</Button>
      {error && <span className="w-full text-sm text-destructive">{error}</span>}
    </div>
  );
}

export function ExtensionRequest({ id, currentDue }: { id: string; currentDue: string }) {
  const [due, setDue] = useState("");
  const [reason, setReason] = useState("");
  const { pending, error, run } = useAction();
  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer text-sm font-medium">Request an extension</summary>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className={label}>New due date (after {currentDue})<input type="date" min={currentDue} value={due} onChange={(e) => setDue(e.target.value)} className={field} /></label>
        <label className={`${label} min-w-[16rem] flex-1`}>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} className={field} /></label>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => requestExtension(id, due, reason), () => { setDue(""); setReason(""); })}>Send request</Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Someone else approves it. The original due date stays on record, and lateness before the approval is not erased.</p>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </details>
  );
}

export function ExtensionDecision({ actionId, extensionId }: { actionId: string; extensionId: string }) {
  const [note, setNote] = useState("");
  const { pending, error, run } = useAction();
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Decision note (required to reject)" className={`${field} min-w-[16rem] flex-1`} />
      <Button type="button" size="sm" disabled={pending} onClick={() => run(() => decideExtension(actionId, extensionId, true, note))}>Approve</Button>
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => decideExtension(actionId, extensionId, false, note))}>Reject</Button>
      {error && <span className="w-full text-sm text-destructive">{error}</span>}
    </div>
  );
}
