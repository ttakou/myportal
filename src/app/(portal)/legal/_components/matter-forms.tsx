"use client";

import Link from "next/link";
import { INSTITUTIONS, OUTCOME_LABEL } from "@/lib/legal/registers";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import {
  addChronology,
  addLink,
  addParty,
  addProceeding,
  addTask,
  closeMatter,
  createMatter,
  finishTask,
  grantMatter,
  markReviewed,
  moveStage,
  removeRow,
  reopenMatter,
  revokeMatter,
  setProceedingStatus,
  updateMatter,
  type MatterInput,
  type ProceedingInput,
} from "../actions";
import {
  CHRONO_KIND_LABEL,
  CLOSURE_ITEMS,
  CONFIDENTIALITY_LABEL,
  LINK_LABEL,
  MANUAL_CHRONO_KINDS,
  MATTER_TYPE_LABEL,
  OPEN_STAGES,
  OUR_ROLE_LABEL,
  PARTY_KIND_LABEL,
  PARTY_ROLE_LABEL,
  POSITION_LABEL,
  PROCEEDING_KIND_LABEL,
  PROCEEDING_STATUS_LABEL,
  RISK_LABEL,
  STAGE_LABEL,
  closureCheck,
  type Stage,
} from "@/lib/legal/workflow";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
type Person = { id: string; name: string };

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = <R extends { ok: boolean; error?: string }>(fn: () => Promise<R>, after?: (r: R) => void) => {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Could not save.");
      else {
        after?.(res);
        router.refresh();
      }
    });
  };
  return { pending, error, setError, run, router };
}

const Err = ({ e }: { e: string | null }) => (e ? <p role="alert" className="text-sm text-red-700">{e}</p> : null);
const Select = ({ value, onChange, options, empty }: { value: string; onChange: (v: string) => void; options: Record<string, string> | string[]; empty?: string }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} className={field}>
    {empty !== undefined && <option value="">{empty}</option>}
    {Array.isArray(options)
      ? options.map((o) => <option key={o} value={o}>{o}</option>)
      : Object.entries(options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
  </select>
);

// ---------------------------------------------------------------------------
// Matter details
// ---------------------------------------------------------------------------

export function MatterForm({
  matterId,
  initial,
  officers,
  categories,
  departments,
  courts,
  disabled,
  canReassign,
  canRestrict = true,
}: {
  matterId?: string;
  initial: MatterInput;
  officers: Person[];
  categories: string[];
  departments: string[];
  courts: string[];
  disabled?: boolean;
  canReassign: boolean;
  /** Only the case's creator or a MyLegal owner may mark it restricted or lift the restriction. */
  canRestrict?: boolean;
}) {
  const [v, setV] = useState<MatterInput>(initial);
  const [dups, setDups] = useState<{ id: string; ref: string; title: string }[] | null>(null);
  const { pending, error, run, router } = useRun();
  const set = (k: keyof MatterInput) => (x: string) => setV((o) => ({ ...o, [k]: x }));
  const save = (confirm = false) =>
    matterId
      ? run(() => updateMatter(matterId, v))
      : run(
          async () => {
            const r = await createMatter(v, confirm);
            if (!r.ok && r.duplicates) setDups(r.duplicates);
            return r.duplicates ? { ok: false, error: "Possible duplicate — check below." } : r;
          },
          (r) => r.id && router.push(`/legal/matters/${r.id}`),
        );
  return (
    <fieldset disabled={disabled || pending} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <label className={`${label} md:col-span-2`}>
          Case title
          <input value={v.title} onChange={(e) => set("title")(e.target.value)} maxLength={300} className={field} placeholder="e.g. Contractor X v. Company — unpaid invoices" />
        </label>
        <label className={label}>Type<Select value={v.matterType} onChange={set("matterType")} options={MATTER_TYPE_LABEL} /></label>
        <label className={label}>Category<Select value={v.category} onChange={set("category")} options={[...new Set([...categories, ...(v.category ? [v.category] : [])])]} empty="Choose…" /></label>
        <label className={label}>Company&apos;s position<Select value={v.position} onChange={set("position")} options={POSITION_LABEL} /></label>
        <label className={label}>Department concerned<Select value={v.department ?? ""} onChange={set("department")} options={departments} empty="—" /></label>
        <label className={label}>
          Court / forum
          <input list="legal-courts" value={v.court ?? ""} onChange={(e) => set("court")(e.target.value)} className={field} />
          <datalist id="legal-courts">{courts.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <label className={label}>Jurisdiction<input value={v.jurisdiction ?? ""} onChange={(e) => set("jurisdiction")(e.target.value)} className={field} placeholder="e.g. Cameroon — Littoral" /></label>
        <label className={label}>External / court reference<input value={v.externalRef ?? ""} onChange={(e) => set("externalRef")(e.target.value)} className={field} placeholder="e.g. RG 1234/2026" /></label>
        <label className={label}>Intake date<input type="date" value={v.intakeDate ?? ""} onChange={(e) => set("intakeDate")(e.target.value)} className={field} disabled={!!matterId} /></label>
        <label className={label}>
          Legal officer
          <SearchSelect
            value={v.officerId || null}
            options={officers}
            getOptionValue={(p) => p.id}
            getOptionLabel={(p) => p.name}
            placeholder="Search…"
            className={field}
            disabled={!!matterId && !canReassign}
            onChange={(id) => setV((o) => ({ ...o, officerId: id ?? "" }))}
          />
        </label>
        <label className={label}>Risk rating<Select value={v.riskRating} onChange={set("riskRating")} options={RISK_LABEL} /></label>
        <label className={label}>
          Confidentiality
          <Select
            value={v.confidentiality}
            onChange={set("confidentiality")}
            options={canRestrict || initial.confidentiality === "restricted" ? (canRestrict ? CONFIDENTIALITY_LABEL : { restricted: CONFIDENTIALITY_LABEL.restricted }) : Object.fromEntries(Object.entries(CONFIDENTIALITY_LABEL).filter(([k]) => k !== "restricted"))}
          />
          {v.confidentiality === "restricted" && <span className="font-normal">Only the creator, the officer, the people named on the case and MyLegal owners can open it.</span>}
        </label>
        {!matterId && (
          <>
            <label className={label}>Main counterparty (optional)<input value={v.partyName ?? ""} onChange={(e) => set("partyName")(e.target.value)} className={field} /></label>
            <label className={label}>Their role<Select value={v.partyRole ?? "claimant"} onChange={set("partyRole")} options={PARTY_ROLE_LABEL} /></label>
          </>
        )}
        <label className={`${label} md:col-span-2`}>
          Summary (facts and claim — not strategy; record strategy as a privileged note)
          <textarea rows={4} value={v.summary ?? ""} onChange={(e) => set("summary")(e.target.value)} className={field} />
        </label>
      </div>
      {dups && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="font-semibold">Possible duplicate</p>
          <ul className="mt-1 list-disc pl-5">
            {dups.map((d) => <li key={d.id}><Link href={`/legal/matters/${d.id}`} className="underline" target="_blank">{d.ref} · {d.title}</Link></li>)}
          </ul>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => { setDups(null); save(true); }}>It is a different matter — register it</Button>
        </div>
      )}
      {!disabled && (
        <div className="flex items-center gap-3">
          <Button type="button" onClick={() => save(false)}>{matterId ? "Save details" : "Register matter"}</Button>
          <Err e={error} />
        </div>
      )}
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

export function StageForm({ matterId, stage, path }: { matterId: string; stage: Stage; path?: { stage: string; label: string }[] }) {
  const steps = path?.length ? path : OPEN_STAGES.map((s) => ({ stage: s, label: STAGE_LABEL[s] }));
  const at = steps.findIndex((p) => p.stage === stage);
  const [to, setTo] = useState<string>((steps[Math.min(at + 1, steps.length - 1)] ?? steps[0]).stage);
  const [reason, setReason] = useState("");
  const { pending, error, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={label}>Move to<Select value={to} onChange={setTo} options={Object.fromEntries(steps.filter((s) => s.stage !== stage).map((s) => [s.stage, s.label]))} /></label>
      <label className={`${label} min-w-[14rem] flex-1`}>Reason (recorded)<input value={reason} onChange={(e) => setReason(e.target.value)} className={field} /></label>
      <Button type="button" onClick={() => run(() => moveStage(matterId, to, reason), () => setReason(""))}>Move stage</Button>
      <div className="basis-full"><Err e={error} /></div>
    </fieldset>
  );
}

export function ReviewButton({ matterId }: { matterId: string }) {
  const { pending, error, run } = useRun();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { const n = window.prompt("Assessment reviewed today — note (optional):"); if (n !== null) run(() => markReviewed(matterId, n)); }}>
        Mark assessment reviewed
      </Button>
      <Err e={error} />
    </span>
  );
}

const CLOSE_OUTCOMES = Object.fromEntries(Object.entries(OUTCOME_LABEL).filter(([k]) => k !== "not_recorded"));

export function CloseForm({ matterId, openTasks, pendingProceedings, canException }: { matterId: string; openTasks: number; pendingProceedings: number; canException: boolean }) {
  const [list, setList] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState("");
  const [outcome, setOutcome] = useState("");
  const { pending, error, run } = useRun();
  const check = closureCheck({ checklist: list, openTasks, pendingProceedings });
  return (
    <fieldset disabled={pending} className="space-y-3">
      <ul className="space-y-1.5 text-sm">
        <li className={openTasks ? "text-red-800" : "text-green-800"}>{openTasks ? `✗ ${openTasks} open task${openTasks === 1 ? "" : "s"}` : "✓ No open task"}</li>
        <li className={pendingProceedings ? "text-red-800" : "text-green-800"}>{pendingProceedings ? `✗ ${pendingProceedings} proceeding${pendingProceedings === 1 ? "" : "s"} still pending` : "✓ No pending proceeding"}</li>
        {CLOSURE_ITEMS.map((i) => (
          <li key={i.key}>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={!!list[i.key]} onChange={(e) => setList((x) => ({ ...x, [i.key]: e.target.checked }))} />
              {i.label}
            </label>
          </li>
        ))}
      </ul>
      <div className="grid gap-2 md:grid-cols-3">
        <label className={label}>Outcome of the case<Select value={outcome} onChange={setOutcome} options={CLOSE_OUTCOMES} empty="Choose…" /></label>
        <label className={`${label} md:col-span-2`}>Closure reason (recorded)<input value={reason} onChange={(e) => setReason(e.target.value)} className={field} /></label>
      </div>
      {!check.complete && (
        <p className="text-xs text-muted-foreground">
          {canException ? "Not everything is resolved: closing now is recorded as an approved exception under your authority." : "Closing is blocked until every item is resolved. A Legal Manager can close it as an approved exception."}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button type="button" variant={check.complete ? "default" : "outline"} disabled={!check.complete && !canException} onClick={() => run(() => closeMatter(matterId, list, reason, outcome))}>
          {check.complete ? "Close matter" : "Close as approved exception"}
        </Button>
        <Err e={error} />
      </div>
    </fieldset>
  );
}

export function ReopenForm({ matterId, path }: { matterId: string; path?: { stage: string; label: string }[] }) {
  const [stage, setStage] = useState(path?.length ? path[path.length - 1].stage : "proceedings");
  const [reason, setReason] = useState("");
  const { pending, error, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={label}>Reopen at<Select value={stage} onChange={setStage} options={Object.fromEntries((path?.length ? path : OPEN_STAGES.map((s) => ({ stage: s, label: STAGE_LABEL[s] }))).map((s) => [s.stage, s.label]))} /></label>
      <label className={`${label} min-w-[14rem] flex-1`}>Reason (recorded; the closure record is kept)<input value={reason} onChange={(e) => setReason(e.target.value)} className={field} /></label>
      <Button type="button" onClick={() => run(() => reopenMatter(matterId, stage, reason))}>Reopen</Button>
      <div className="basis-full"><Err e={error} /></div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Parties, proceedings, links
// ---------------------------------------------------------------------------

export function PartyForm({ matterId, known }: { matterId: string; known: string[] }) {
  const blank = { name: "", kind: "company", role: "claimant", note: "" };
  const [v, setV] = useState(blank);
  const { pending, error, run } = useRun();
  return (
    <fieldset disabled={pending} className="grid gap-2 md:grid-cols-[2fr_1fr_1fr_2fr_auto] md:items-end">
      <label className={label}>
        Party name
        <input list="legal-parties" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} className={field} />
        <datalist id="legal-parties">{known.map((n) => <option key={n} value={n} />)}</datalist>
      </label>
      <label className={label}>Kind<Select value={v.kind} onChange={(x) => setV({ ...v, kind: x })} options={PARTY_KIND_LABEL} /></label>
      <label className={label}>Role<Select value={v.role} onChange={(x) => setV({ ...v, role: x })} options={PARTY_ROLE_LABEL} /></label>
      <label className={label}>Note<input value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} className={field} /></label>
      <Button type="button" onClick={() => run(() => addParty(matterId, v), () => setV(blank))}>Add</Button>
      <div className="md:col-span-5"><Err e={error} /></div>
    </fieldset>
  );
}

export function RemoveButton({ table, id, matterId, what }: { table: "legal_matter_parties" | "legal_matter_links"; id: string; matterId: string; what: string }) {
  const { pending, error, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" disabled={pending} className="text-xs text-muted-foreground underline hover:text-foreground" onClick={() => confirm(`Remove ${what}?`) && run(() => removeRow(table, id, matterId))}>
        Remove
      </button>
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

export function ProceedingForm({ matterId, parents, courts }: { matterId: string; parents: { id: string; label: string }[]; courts: string[] }) {
  const blank: ProceedingInput = { parentId: "", kind: "first_instance", court: "", jurisdiction: "", caseNumber: "", filedDate: "", ourRole: "defendant", notes: "", tribunal: "", seat: "", institution: "", rules: "", language: "" };
  const [v, setV] = useState<ProceedingInput>(blank);
  const { pending, error, run } = useRun();
  const set = (k: keyof ProceedingInput) => (x: string) => setV((o) => ({ ...o, [k]: x }));
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-4">
        <label className={label}>Kind<Select value={v.kind} onChange={set("kind")} options={PROCEEDING_KIND_LABEL} /></label>
        <label className={label}>
          Court / tribunal
          <input list="legal-courts-p" value={v.court} onChange={(e) => set("court")(e.target.value)} className={field} />
          <datalist id="legal-courts-p">{courts.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <label className={label}>Case number<input value={v.caseNumber ?? ""} onChange={(e) => set("caseNumber")(e.target.value)} className={field} /></label>
        <label className={label}>Filed on<input type="date" value={v.filedDate ?? ""} onChange={(e) => set("filedDate")(e.target.value)} className={field} /></label>
        <label className={label}>Our role<Select value={v.ourRole ?? ""} onChange={set("ourRole")} options={OUR_ROLE_LABEL} /></label>
        <label className={label}>Jurisdiction<input value={v.jurisdiction ?? ""} onChange={(e) => set("jurisdiction")(e.target.value)} className={field} /></label>
        <label className={label}>Appeal / follow-up of<Select value={v.parentId ?? ""} onChange={set("parentId")} options={Object.fromEntries(parents.map((p) => [p.id, p.label]))} empty="— (new proceeding)" /></label>
        <label className={label}>Notes<input value={v.notes ?? ""} onChange={(e) => set("notes")(e.target.value)} className={field} /></label>
        {v.kind === "arbitration" && (
          <>
            <label className={`${label} md:col-span-2`}>Tribunal (arbitrators, institution)<input value={v.tribunal ?? ""} onChange={(e) => set("tribunal")(e.target.value)} className={field} placeholder="e.g. CCJA — sole arbitrator X" /></label>
            <label className={label}>Seat<input value={v.seat ?? ""} onChange={(e) => set("seat")(e.target.value)} className={field} placeholder="e.g. Abidjan" /></label>
            <label className={label}>
              Institution
              <input list="legal-institutions" value={v.institution ?? ""} onChange={(e) => set("institution")(e.target.value)} className={field} />
              <datalist id="legal-institutions">{INSTITUTIONS.map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label className={label}>Rules<input value={v.rules ?? ""} onChange={(e) => set("rules")(e.target.value)} className={field} placeholder="e.g. CCJA Arbitration Rules 2017" /></label>
            <label className={label}>Language<input value={v.language ?? ""} onChange={(e) => set("language")(e.target.value)} className={field} placeholder="e.g. French" /></label>
          </>
        )}
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => addProceeding(matterId, v), () => setV(blank))}>Add proceeding</Button>
        <Err e={error} />
      </div>
    </fieldset>
  );
}

export function ProceedingStatus({ id, matterId, status, disabled }: { id: string; matterId: string; status: string; disabled: boolean }) {
  const [v, setV] = useState(status);
  const { pending, error, run } = useRun();
  return (
    <span className="inline-flex flex-col gap-1">
      <select
        aria-label="Proceeding status"
        value={v}
        disabled={disabled || pending}
        onChange={(e) => { const s = e.target.value; setV(s); run(() => setProceedingStatus(id, matterId, s)); }}
        className="rounded border bg-background px-1.5 py-0.5 text-xs"
      >
        {Object.entries(PROCEEDING_STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

export function LinkForm({ matterId }: { matterId: string }) {
  const [ref, setRef] = useState("");
  const [rel, setRel] = useState("related");
  const { pending, error, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={label}>Relation<Select value={rel} onChange={setRel} options={LINK_LABEL} /></label>
      <label className={label}>Matter reference<input value={ref} onChange={(e) => setRef(e.target.value)} className={field} placeholder="LEG-2026-001" /></label>
      <Button type="button" variant="outline" onClick={() => run(() => addLink(matterId, ref, rel), () => setRef(""))}>Link</Button>
      <div className="basis-full"><Err e={error} /></div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Chronology and tasks
// ---------------------------------------------------------------------------

export function ChronologyForm({ matterId, proceedings }: { matterId: string; proceedings: { id: string; label: string }[] }) {
  const today = new Date().toISOString().slice(0, 10);
  const blank = { entryDate: today, kind: "event", title: "", body: "", privileged: false, proceedingId: "" };
  const [v, setV] = useState(blank);
  const { pending, error, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-4">
        <label className={label}>Date<input type="date" value={v.entryDate} onChange={(e) => setV({ ...v, entryDate: e.target.value })} className={field} /></label>
        <label className={label}>Kind<Select value={v.kind} onChange={(x) => setV({ ...v, kind: x })} options={Object.fromEntries(MANUAL_CHRONO_KINDS.map((k) => [k, CHRONO_KIND_LABEL[k]]))} /></label>
        <label className={`${label} md:col-span-2`}>Title<input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} maxLength={300} className={field} /></label>
        <label className={`${label} md:col-span-3`}>Details<textarea rows={2} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} className={field} /></label>
        <label className={label}>Proceeding<Select value={v.proceedingId} onChange={(x) => setV({ ...v, proceedingId: x })} options={Object.fromEntries(proceedings.map((p) => [p.id, p.label]))} empty="—" /></label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={v.privileged} onChange={(e) => setV({ ...v, privileged: e.target.checked })} />
        Privileged (legal strategy / advice) — hidden from read-only roles such as Executive, Finance and Internal Audit
      </label>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => addChronology(matterId, v), () => setV(blank))}>Add to chronology</Button>
        <Err e={error} />
      </div>
      <p className="text-xs text-muted-foreground">Entries cannot be edited or deleted; add a new entry to correct one.</p>
    </fieldset>
  );
}

export function TaskForm({ matterId, people }: { matterId: string; people: Person[] }) {
  const blank = { title: "", detail: "", assigneeId: "", dueDate: "" };
  const [v, setV] = useState(blank);
  const { pending, error, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-4">
        <label className={`${label} md:col-span-2`}>Task<input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} className={field} /></label>
        <label className={label}>
          Assigned to
          <SearchSelect value={v.assigneeId || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Search…" className={field} onChange={(id) => setV({ ...v, assigneeId: id ?? "" })} />
        </label>
        <label className={label}>Due<input type="date" value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} className={field} /></label>
        <label className={`${label} md:col-span-4`}>Details<input value={v.detail} onChange={(e) => setV({ ...v, detail: e.target.value })} className={field} /></label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" onClick={() => run(() => addTask(matterId, v), () => setV(blank))}>Add task</Button>
        <Err e={error} />
      </div>
      <p className="text-xs text-muted-foreground">Only people who already have access to this matter can be assigned.</p>
    </fieldset>
  );
}

export function TaskFinish({ id, matterId, canCancel }: { id: string; matterId: string; canCancel: boolean }) {
  const { pending, error, run } = useRun();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { const n = window.prompt("Done — note / evidence (optional):"); if (n !== null) run(() => finishTask(id, matterId, "done", n)); }}>Done</Button>
      {canCancel && (
        <button type="button" disabled={pending} className="text-xs text-muted-foreground underline" onClick={() => { const n = window.prompt("Why cancel this task?"); if (n) run(() => finishTask(id, matterId, "cancelled", n)); }}>Cancel</button>
      )}
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Matter team
// ---------------------------------------------------------------------------

export function MemberForm({ matterId, people }: { matterId: string; people: Person[] }) {
  const blank = { profileId: "", permission: "view", validUntil: "", reason: "" };
  const [v, setV] = useState(blank);
  const { pending, error, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-4">
        <label className={label}>
          Person (on the MyLegal list)
          <SearchSelect value={v.profileId || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Search…" className={field} onChange={(id) => setV({ ...v, profileId: id ?? "" })} />
        </label>
        <label className={label}>Access<Select value={v.permission} onChange={(x) => setV({ ...v, permission: x })} options={{ view: "Read", edit: "Work on it" }} /></label>
        <label className={label}>Until (empty = no end)<input type="date" value={v.validUntil} onChange={(e) => setV({ ...v, validUntil: e.target.value })} className={field} /></label>
        <label className={label}>Reason (recorded)<input value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} className={field} /></label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" onClick={() => run(() => grantMatter(matterId, v), () => setV(blank))}>Grant access to this matter</Button>
        <Err e={error} />
      </div>
      <p className="text-xs text-muted-foreground">“Work on it” takes effect only for roles allowed to work on matters; for read-only roles it gives reading access.</p>
    </fieldset>
  );
}

export function RevokeMember({ id, matterId, name }: { id: string; matterId: string; name: string }) {
  const { pending, error, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" disabled={pending} className="text-xs text-muted-foreground underline hover:text-foreground" onClick={() => confirm(`Remove ${name}'s access to this matter?`) && run(() => revokeMatter(id, matterId))}>
        Remove
      </button>
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}
