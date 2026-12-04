"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import {
  addDeficiency,
  createControl,
  deleteDraftTest,
  linkRiskControl,
  retireControl,
  saveTest,
  signOffTest,
  unlinkRiskControl,
  updateControl,
  updateDeficiency,
  type ControlInput,
  type TestInput,
} from "../control-actions";
import { AUTOMATION_LABEL, FREQUENCY_LABEL, METHOD_LABEL, NATURE_LABEL, RESULT_LABEL, SEVERITY_LABEL, SOURCE_LABEL } from "@/lib/grc/controls";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
type Person = { id: string; name: string; department: string | null };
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

export function ControlForm({
  controlId,
  initial,
  people,
  departments,
  disabled,
}: {
  controlId?: string;
  initial: ControlInput;
  people: Person[];
  departments: string[];
  disabled?: boolean;
}) {
  const [v, setV] = useState<ControlInput>(initial);
  const [saved, setSaved] = useState(false);
  const { pending, error, run, router } = useAction();
  const set = (k: keyof ControlInput) => (e: { target: { value: string } }) => {
    setSaved(false);
    setV((x) => ({ ...x, [k]: e.target.value }));
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (controlId) run(() => updateControl(controlId, v), () => setSaved(true));
    else
      run(async () => {
        const res = await createControl(v);
        if (res.ok && res.id) router.push(`/grc/controls/${res.id}`);
        return res;
      });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={disabled || pending} className="grid gap-4 md:grid-cols-2">
        <label className={`${label} md:col-span-2`}>
          Control title *
          <input required minLength={3} value={v.title} onChange={set("title")} className={field} />
        </label>
        <label className={label}>
          Process *
          <input required value={v.process} onChange={set("process")} className={field} placeholder="e.g. Accounts payable" />
        </label>
        <label className={label}>
          Department *
          <select required value={v.department} onChange={set("department")} className={field}>
            <option value="">Choose…</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label className={`${label} md:col-span-2`}>
          Control objective *
          <input required value={v.objective} onChange={set("objective")} className={field} placeholder="What it makes sure of" />
        </label>
        <label className={`${label} md:col-span-2`}>
          How it works
          <textarea rows={2} value={v.description ?? ""} onChange={set("description")} className={field} />
        </label>
        <div className={label}>
          Control owner *
          <SearchSelect value={v.ownerId || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={personLabel} placeholder="Search a person…" disabled={disabled || pending} className={field} onChange={(id) => setV((x) => ({ ...x, ownerId: id ?? "" }))} />
        </div>
        <label className={label}>
          Frequency *
          <select required value={v.frequency} onChange={set("frequency")} className={field}>
            <option value="">Choose…</option>
            {Object.entries(FREQUENCY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={label}>
          Type *
          <select value={v.nature} onChange={set("nature")} className={field}>
            {Object.entries(NATURE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={label}>
          Manual or automated *
          <select value={v.automation} onChange={set("automation")} className={field}>
            {Object.entries(AUTOMATION_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.isKey} onChange={(e) => setV((x) => ({ ...x, isKey: e.target.checked }))} />
          Key control
        </label>
        <label className={`${label} md:col-span-2`}>
          Evidence expected
          <input value={v.evidenceExpected ?? ""} onChange={set("evidenceExpected")} className={field} placeholder="e.g. Signed review log, system report" />
        </label>
      </fieldset>
      {!disabled && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending}>{controlId ? "Save control" : "Create control"}</Button>
          {saved && <span className="text-sm text-green-800">Saved.</span>}
          {error && <span className="text-sm text-destructive">{error}</span>}
        </div>
      )}
    </form>
  );
}

export function RetireControlButton({ controlId }: { controlId: string }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => {
          const why = window.prompt("Retire this control — give the reason (recorded):");
          if (why?.trim()) run(() => retireControl(controlId, why));
        }}
      >
        Retire control
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

const emptyTest = (source: TestInput["source"]): TestInput => ({
  source,
  testDate: new Date().toISOString().slice(0, 10),
  method: "inspection",
  designResult: "effective",
  operatingResult: "effective",
  conclusion: "",
});

export function TestForm({ controlId, sources, initial, testId, onDone }: { controlId: string; sources: TestInput["source"][]; initial?: TestInput; testId?: string; onDone?: () => void }) {
  const [v, setV] = useState<TestInput>(initial ?? emptyTest(sources[0]));
  const { pending, error, run } = useAction();
  const set = (k: keyof TestInput) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const na = v.designResult === "not_applicable" || v.operatingResult === "not_applicable";
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="text-sm font-semibold">{testId ? "Edit draft test" : "Record a test"}</p>
      <div className="grid gap-3 md:grid-cols-4">
        <label className={label}>
          Kind of test
          <select value={v.source} onChange={set("source")} className={field} disabled={!!testId}>
            {sources.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
          </select>
        </label>
        <label className={label}>
          Test date
          <input type="date" value={v.testDate} onChange={set("testDate")} className={field} />
        </label>
        <label className={label}>
          Period from
          <input type="date" value={v.periodFrom ?? ""} onChange={set("periodFrom")} className={field} />
        </label>
        <label className={label}>
          Period to
          <input type="date" value={v.periodTo ?? ""} onChange={set("periodTo")} className={field} />
        </label>
        <label className={label}>
          Method
          <select value={v.method} onChange={set("method")} className={field}>
            {Object.entries(METHOD_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={label}>
          Population
          <input type="number" min={0} value={v.population ?? ""} onChange={set("population")} className={field} />
        </label>
        <label className={label}>
          Sample size
          <input type="number" min={0} value={v.sampleSize ?? ""} onChange={set("sampleSize")} className={field} />
        </label>
        <label className={label}>
          Exceptions found
          <input type="number" min={0} value={v.exceptions ?? ""} onChange={set("exceptions")} className={field} />
        </label>
        <label className={label}>
          Design effectiveness
          <select value={v.designResult} onChange={set("designResult")} className={field}>
            {Object.entries(RESULT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={label}>
          Operating effectiveness
          <select value={v.operatingResult} onChange={set("operatingResult")} className={field}>
            {Object.entries(RESULT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        {na && (
          <label className={`${label} md:col-span-2`}>
            Why not applicable *
            <input value={v.naJustification ?? ""} onChange={set("naJustification")} className={field} />
          </label>
        )}
        <label className={`${label} md:col-span-4`}>
          Conclusion *
          <textarea rows={2} value={v.conclusion} onChange={set("conclusion")} className={field} />
        </label>
        <label className={`${label} md:col-span-4`}>
          Evidence reviewed (where it is kept)
          <input value={v.evidenceNote ?? ""} onChange={set("evidenceNote")} className={field} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" disabled={pending} onClick={() => run(() => saveTest(controlId, v, testId), () => { if (!testId) setV(emptyTest(sources[0])); onDone?.(); })}>
          Save as draft
        </Button>
        <span className="text-xs text-muted-foreground">Someone other than you signs it off. A failed result then opens a deficiency.</span>
        {error && <span className="text-sm text-destructive">{error}</span>}
      </div>
    </div>
  );
}

export function TestRowActions({ controlId, testId, canSignOff, canDelete, signOffReason }: { controlId: string; testId: string; canSignOff: boolean; canDelete: boolean; signOffReason?: string }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Button
        type="button"
        size="sm"
        disabled={pending || !canSignOff}
        title={signOffReason}
        onClick={() => {
          if (window.confirm("Sign off this test? It is then locked. A failed result opens a deficiency and asks the linked risks' owners to reassess.")) run(() => signOffTest(controlId, testId));
        }}
      >
        Sign off
      </Button>
      {canDelete && (
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => window.confirm("Delete this draft test?") && run(() => deleteDraftTest(controlId, testId))}>
          Delete draft
        </Button>
      )}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

export function DeficiencyForm({ controlId, people, defaultOwner }: { controlId: string; people: Person[]; defaultOwner: string }) {
  const [v, setV] = useState({ title: "", description: "", severity: "moderate", ownerId: defaultOwner, dueDate: "" });
  const { pending, error, run } = useAction();
  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer text-sm font-semibold">Record a deficiency by hand</summary>
      <div className="mt-3 grid gap-3 md:grid-cols-4">
        <label className={`${label} md:col-span-2`}>
          What is wrong *
          <input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} className={field} />
        </label>
        <label className={label}>
          Severity
          <select value={v.severity} onChange={(e) => setV({ ...v, severity: e.target.value })} className={field}>
            {Object.entries(SEVERITY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={label}>
          Due date
          <input type="date" value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} className={field} />
        </label>
        <div className={`${label} md:col-span-2`}>
          Remediation owner
          <SearchSelect value={v.ownerId || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={personLabel} className={field} onChange={(id) => setV({ ...v, ownerId: id ?? "" })} />
        </div>
        <label className={`${label} md:col-span-2`}>
          Details
          <input value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} className={field} />
        </label>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button type="button" size="sm" disabled={pending} onClick={() => run(() => addDeficiency(controlId, v), () => setV({ title: "", description: "", severity: "moderate", ownerId: defaultOwner, dueDate: "" }))}>
          Add deficiency
        </Button>
        {error && <span className="text-sm text-destructive">{error}</span>}
      </div>
    </details>
  );
}

export function DeficiencyActions({ controlId, id, status, canClose }: { controlId: string; id: string; status: "open" | "remediating" | "closed"; canClose: boolean }) {
  const { pending, error, run } = useAction();
  if (status === "closed") return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {status === "open" && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => {
            const plan = window.prompt("Remediation under way — what is being done? (recorded)");
            if (plan?.trim()) run(() => updateDeficiency(controlId, id, { status: "remediating", remediation: plan }));
          }}
        >
          Remediation started
        </Button>
      )}
      {canClose && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => {
            const note = window.prompt("Close this deficiency — how was it resolved? (recorded)");
            if (note?.trim()) run(() => updateDeficiency(controlId, id, { status: "closed", closureNote: note }));
          }}
        >
          Close
        </Button>
      )}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

/** Link a risk and a control, from either side. */
export function Linker<T extends { id: string; label: string }>({
  options,
  placeholder,
  onLink,
}: {
  options: T[];
  placeholder: string;
  onLink: (id: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [pick, setPick] = useState<string | null>(null);
  const { pending, error, run } = useAction();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchSelect value={pick} options={options} getOptionValue={(o) => o.id} getOptionLabel={(o) => o.label} placeholder={placeholder} wrapperClassName="min-w-[16rem] flex-1" className={field} onChange={setPick} />
      <Button type="button" size="sm" variant="outline" disabled={pending || !pick} onClick={() => pick && run(() => onLink(pick), () => setPick(null))}>
        Link
      </Button>
      {error && <span className="text-sm text-destructive">{error}</span>}
    </div>
  );
}

export function LinkRiskToControl({ controlId, risks }: { controlId: string; risks: { id: string; label: string }[] }) {
  return <Linker options={risks} placeholder="Link a risk this control mitigates…" onLink={(riskId) => linkRiskControl(riskId, controlId)} />;
}

export function LinkControlToRisk({ riskId, controls }: { riskId: string; controls: { id: string; label: string }[] }) {
  return <Linker options={controls} placeholder="Link a control that mitigates this risk…" onLink={(controlId) => linkRiskControl(riskId, controlId)} />;
}

export function UnlinkButton({ linkId, riskId, controlId }: { linkId: string; riskId: string; controlId: string }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex items-center gap-1">
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => window.confirm("Remove this link? It is recorded.") && run(() => unlinkRiskControl(linkId, riskId, controlId))}>
        Unlink
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}
