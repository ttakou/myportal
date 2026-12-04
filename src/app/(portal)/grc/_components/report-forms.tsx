"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { approveSnapshot, deleteSchedule, deleteSnapshot, saveCategoryAppetite, saveSchedule, takeSnapshot, type ScheduleInput } from "../report-actions";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
type Person = { id: string; name: string; department: string | null };

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: (r: any) => void) => {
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
  return { pending, error, run, router };
}

const Err = ({ e }: { e: string | null }) => (e ? <p role="alert" className="text-sm text-red-700">{e}</p> : null);

export function SnapshotForm({ query, defaultLabel }: { query: Record<string, string>; defaultLabel: string }) {
  const [name, setName] = useState(defaultLabel);
  const { pending, error, run, router } = useRun();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className={`${label} min-w-[14rem] flex-1`}>
          Snapshot name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} className={field} />
        </label>
        <Button type="button" disabled={pending} onClick={() => run(() => takeSnapshot(name, query), (r) => r.id && router.push(`/grc/reports/snapshots/${r.id}`))}>
          {pending ? "Saving…" : "Take period-end snapshot"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Freezes the figures above, with these filters. It stays a draft until someone else approves it; approved figures can no longer change.</p>
      <Err e={error} />
    </div>
  );
}

export function SnapshotDecision({ id, canApprove, canDelete, approveReason }: { id: string; canApprove: boolean; canDelete: boolean; approveReason?: string }) {
  const [note, setNote] = useState("");
  const { pending, error, run, router } = useRun();
  return (
    <div className="space-y-2 print:hidden">
      {canApprove ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className={`${label} min-w-[14rem] flex-1`}>
            Approval note (optional)
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className={field} />
          </label>
          <Button type="button" disabled={pending} onClick={() => run(() => approveSnapshot(id, note))}>Approve figures</Button>
        </div>
      ) : (
        approveReason && <p className="text-xs text-muted-foreground">{approveReason}</p>
      )}
      {canDelete && (
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => confirm("Delete this draft snapshot?") && run(() => deleteSnapshot(id), () => router.push("/grc/reports"))}>
          Delete draft
        </Button>
      )}
      <Err e={error} />
    </div>
  );
}

export function ScheduleForm({ people, departments, initial, allOrg }: { people: Person[]; departments: string[]; initial?: ScheduleInput; allOrg: boolean }) {
  const blank: ScheduleInput = { name: "", frequency: "monthly", dept: allOrg ? "" : departments[0] ?? "", recipients: [], active: true };
  const [v, setV] = useState<ScheduleInput>(initial ?? blank);
  const { pending, error, run } = useRun();
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  return (
    <fieldset disabled={pending} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-3">
        <label className={label}>
          Name
          <input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} maxLength={120} className={field} placeholder="Monthly executive pack" />
        </label>
        <label className={label}>
          Frequency
          <select value={v.frequency} onChange={(e) => setV({ ...v, frequency: e.target.value as ScheduleInput["frequency"] })} className={field}>
            <option value="weekly">Weekly (Mondays)</option>
            <option value="monthly">Monthly (1st of the month)</option>
          </select>
        </label>
        <label className={label}>
          Scope
          <select value={v.dept} onChange={(e) => setV({ ...v, dept: e.target.value })} className={field}>
            {allOrg && <option value="">Whole organisation</option>}
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
      </div>
      <div className={label}>
        Recipients
        <SearchSelect
          value={null}
          options={people.filter((p) => !v.recipients.includes(p.id))}
          getOptionValue={(p) => p.id}
          getOptionLabel={(p) => (p.department ? `${p.name} — ${p.department}` : p.name)}
          placeholder="Add a person…"
          className={field}
          onChange={(id) => id && setV({ ...v, recipients: [...v.recipients, id] })}
        />
        <ul className="flex flex-wrap gap-1.5">
          {v.recipients.map((id) => (
            <li key={id} className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-foreground">
              {nameOf.get(id) ?? "Unknown"}
              <button type="button" aria-label={`Remove ${nameOf.get(id) ?? "recipient"}`} className="text-muted-foreground hover:text-foreground" onClick={() => setV({ ...v, recipients: v.recipients.filter((x) => x !== id) })}>×</button>
            </li>
          ))}
        </ul>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Active
      </label>
      <p className="text-xs text-muted-foreground">Sends the latest approved snapshot of this scope as a portal notification. Each recipient&apos;s access is checked again at send time; anyone no longer entitled is skipped and the skip is recorded.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => run(() => saveSchedule(v), () => !initial && setV(blank))}>{initial ? "Save" : "Add schedule"}</Button>
        {initial?.id && (
          <Button type="button" variant="outline" onClick={() => confirm("Remove this schedule?") && run(() => deleteSchedule(initial.id!))}>Remove</Button>
        )}
      </div>
      <Err e={error} />
    </fieldset>
  );
}

export function CategoryAppetiteForm({ categories, values, general }: { categories: [string, string][]; values: Record<string, number>; general: number }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(categories.map(([k]) => [k, values[k] != null ? String(values[k]) : ""])));
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {categories.map(([k, name]) => (
          <label key={k} className={label}>
            {name}
            <input type="number" min={1} max={25} inputMode="numeric" value={v[k]} placeholder={`${general} (general)`} onChange={(e) => { setSaved(false); setV({ ...v, [k]: e.target.value }); }} className={field} />
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">A risk is above appetite when its approved residual score reaches this value. Leave empty to use the general appetite ({general}).</p>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveCategoryAppetite(v), () => setSaved(true))}>Save appetite</Button>
        {saved && <span className="text-sm text-green-800">Saved.</span>}
      </div>
      <Err e={error} />
    </fieldset>
  );
}
