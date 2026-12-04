"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { addDeadline, closeDeadline, rescheduleDeadline, verifyDeadline, type DeadlineInput } from "../actions";
import { DEADLINE_KIND_LABEL } from "@/lib/legal/calendar";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";

function useRun() {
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
  return { pending, error, run };
}
const Err = ({ e }: { e: string | null }) => (e ? <p role="alert" className="text-sm text-red-700">{e}</p> : null);

export function DeadlineForm({
  matterId,
  people,
  proceedings,
  defaultOwner,
  defaultReminders,
}: {
  matterId: string;
  people: { id: string; name: string }[];
  proceedings: { id: string; label: string }[];
  defaultOwner: string;
  defaultReminders: number[];
}) {
  const blank: DeadlineInput = {
    kind: "hearing",
    title: "",
    date: "",
    time: "09:00",
    allDay: false,
    location: "",
    source: "",
    required: true,
    ownerId: defaultOwner,
    proceedingId: "",
    reminderDays: defaultReminders.join(", "),
  };
  const [v, setV] = useState<DeadlineInput>(blank);
  const { pending, error, run } = useRun();
  const set = <K extends keyof DeadlineInput>(k: K, x: DeadlineInput[K]) => setV((o) => ({ ...o, [k]: x }));
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-4">
        <label className={label}>
          Kind
          <select value={v.kind} onChange={(e) => set("kind", e.target.value)} className={field}>
            {Object.entries(DEADLINE_KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={`${label} md:col-span-3`}>Description<input value={v.title} onChange={(e) => set("title", e.target.value)} maxLength={300} className={field} placeholder="e.g. First hearing on the merits" /></label>
        <label className={label}>Date<input type="date" value={v.date} onChange={(e) => set("date", e.target.value)} className={field} /></label>
        <label className={label}>Time (Douala)<input type="time" value={v.time ?? ""} disabled={v.allDay} onChange={(e) => set("time", e.target.value)} className={field} /></label>
        <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={v.allDay} onChange={(e) => set("allDay", e.target.checked)} /> All day / end of day</label>
        <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={v.required} onChange={(e) => set("required", e.target.checked)} /> Required (escalated if missed)</label>
        <label className={`${label} md:col-span-2`}>Source document (where the date comes from)<input value={v.source} onChange={(e) => set("source", e.target.value)} className={field} placeholder="e.g. Summons served 1 Dec 2026" /></label>
        <label className={label}>Place / room<input value={v.location ?? ""} onChange={(e) => set("location", e.target.value)} className={field} /></label>
        <label className={label}>
          Proceeding
          <select value={v.proceedingId ?? ""} onChange={(e) => set("proceedingId", e.target.value)} className={field}>
            <option value="">—</option>
            {proceedings.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label className={`${label} md:col-span-2`}>
          Responsible
          <SearchSelect value={v.ownerId || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Search…" className={field} onChange={(id) => set("ownerId", id ?? "")} />
        </label>
        <label className={`${label} md:col-span-2`}>Reminders (days before)<input value={v.reminderDays} onChange={(e) => set("reminderDays", e.target.value)} className={field} /></label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => addDeadline(matterId, v), () => setV(blank))}>Add date</Button>
        <Err e={error} />
      </div>
      <p className="text-xs text-muted-foreground">A new date shows as <strong>unverified</strong> until someone other than you checks it against the source document.</p>
    </fieldset>
  );
}

export function DeadlineActions({
  id,
  matterId,
  canVerify,
  verifyWhy,
  canCancelRequired,
  required,
}: {
  id: string;
  matterId: string;
  canVerify: boolean;
  verifyWhy?: string;
  canCancelRequired: boolean;
  required: boolean;
}) {
  const [mode, setMode] = useState<"none" | "move">("none");
  const [m, setM] = useState({ date: "", time: "09:00", allDay: false, reason: "", source: "" });
  const { pending, error, run } = useRun();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {canVerify ? (
          <Button type="button" size="sm" disabled={pending} onClick={() => run(() => verifyDeadline(id, matterId))}>Verify against source</Button>
        ) : (
          verifyWhy && <span className="text-xs text-muted-foreground">{verifyWhy}</span>
        )}
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setMode(mode === "move" ? "none" : "move")}>{mode === "move" ? "Close" : "Reschedule"}</Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { const n = window.prompt("Done — outcome / note (optional):"); if (n !== null) run(() => closeDeadline(id, matterId, "completed", n)); }}>Done</Button>
        {(!required || canCancelRequired) && (
          <button type="button" disabled={pending} className="text-xs text-muted-foreground underline" onClick={() => { const n = window.prompt(required ? "Cancel this REQUIRED date — reason (recorded under your authority):" : "Why cancel this date?"); if (n) run(() => closeDeadline(id, matterId, "cancelled", n)); }}>
            Cancel
          </button>
        )}
      </div>
      {mode === "move" && (
        <fieldset disabled={pending} className="grid gap-2 rounded-md border bg-muted/30 p-2 md:grid-cols-5">
          <label className={label}>New date<input type="date" value={m.date} onChange={(e) => setM({ ...m, date: e.target.value })} className={field} /></label>
          <label className={label}>Time<input type="time" value={m.time} disabled={m.allDay} onChange={(e) => setM({ ...m, time: e.target.value })} className={field} /></label>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={m.allDay} onChange={(e) => setM({ ...m, allDay: e.target.checked })} /> All day</label>
          <label className={`${label} md:col-span-2`}>Reason<input value={m.reason} onChange={(e) => setM({ ...m, reason: e.target.value })} className={field} placeholder="e.g. Adjourned at the court's request" /></label>
          <label className={`${label} md:col-span-4`}>Source of the new date<input value={m.source} onChange={(e) => setM({ ...m, source: e.target.value })} className={field} placeholder="e.g. Court notice of 5 Dec 2026" /></label>
          <div className="flex items-end">
            <Button type="button" size="sm" onClick={() => run(() => rescheduleDeadline(id, matterId, m), () => setMode("none"))}>Save new date</Button>
          </div>
          <p className="text-xs text-muted-foreground md:col-span-5">The previous date is kept, reminders follow the new date, and the new date must be verified again.</p>
        </fieldset>
      )}
      <Err e={error} />
    </div>
  );
}
