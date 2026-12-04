"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  completeObligation,
  convertToLitigation,
  decide,
  deleteDraft,
  saveFirm,
  saveRecord,
  settlementStatus,
  updateDecision,
  updateEngagement,
  type RecordKind,
} from "../finance-actions";
import { FINALITY_LABEL } from "@/lib/legal/finance";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";

export interface FieldSpec {
  name: string;
  label: string;
  type?: "text" | "number" | "date" | "select" | "textarea" | "checkbox";
  options?: Record<string, string>;
  /** Show only when another field has one of these values. */
  when?: { field: string; in: string[] };
  wide?: boolean;
  placeholder?: string;
}

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setMsg(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setMsg(r.error ?? "Could not save.");
      else {
        after?.();
        router.refresh();
      }
    });
  };
  return { pending, msg, run };
}
const Err = ({ e }: { e: string | null }) => (e ? <span role="alert" className="text-sm text-red-700">{e}</span> : null);

/** A form for one kind of financial / dispute record. Foreign currency reveals the exchange-rate fields (FIN-04). */
export function RecordForm({
  kind,
  matterId,
  fields,
  initial,
  submit,
  baseCurrency,
  fxFields = true,
  onSaved,
}: {
  kind: RecordKind;
  matterId: string;
  fields: FieldSpec[];
  initial: Record<string, string>;
  submit: string;
  baseCurrency: string;
  fxFields?: boolean;
  onSaved?: () => void;
}) {
  const [v, setV] = useState<Record<string, string>>(initial);
  const { pending, msg, run } = useRun();
  const foreign = fxFields && !!v.currency && v.currency.toUpperCase() !== baseCurrency;
  const all: FieldSpec[] = foreign
    ? [
        ...fields,
        { name: "fx_rate", label: `Rate: 1 ${v.currency.toUpperCase()} = ? ${baseCurrency}`, type: "number" },
        { name: "fx_date", label: "Rate date", type: "date" },
        { name: "fx_source", label: "Rate source", placeholder: "e.g. BEAC daily rate" },
      ]
    : fields;
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-4">
        {all
          .filter((f) => !f.when || f.when.in.includes(v[f.when.field] ?? ""))
          .map((f) => (
            <label key={f.name} className={`${label} ${f.wide || f.type === "textarea" ? "md:col-span-4" : ""} ${f.type === "checkbox" ? "flex-row items-center gap-2 pt-5" : ""}`}>
              {f.type === "checkbox" ? (
                <>
                  <input type="checkbox" checked={v[f.name] === "true"} onChange={(e) => setV({ ...v, [f.name]: String(e.target.checked) })} />
                  {f.label}
                </>
              ) : (
                <>
                  {f.label}
                  {f.type === "select" ? (
                    <select value={v[f.name] ?? ""} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} className={field}>
                      {Object.entries(f.options ?? {}).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  ) : f.type === "textarea" ? (
                    <textarea rows={2} value={v[f.name] ?? ""} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} className={field} placeholder={f.placeholder} />
                  ) : (
                    <input
                      type={f.type === "date" ? "date" : "text"}
                      inputMode={f.type === "number" ? "decimal" : undefined}
                      value={v[f.name] ?? ""}
                      onChange={(e) => setV({ ...v, [f.name]: e.target.value })}
                      className={field}
                      placeholder={f.placeholder}
                    />
                  )}
                </>
              )}
            </label>
          ))}
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" onClick={() => run(() => saveRecord(kind, matterId, v), () => { setV(initial); onSaved?.(); })}>{submit}</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

/** Opens a form only when asked, to keep the case page readable. */
export function Expand({ label: text, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return open ? (
    <div className="mt-3 rounded-md border p-3">
      {children}
      <button type="button" className="mt-2 text-xs underline" onClick={() => setOpen(false)}>Close</button>
    </div>
  ) : (
    <button type="button" className="mt-3 text-sm font-medium underline" onClick={() => setOpen(true)}>{text}</button>
  );
}

export function DecideButtons({
  kind,
  id,
  matterId,
  approveText = "Approve",
  reject = false,
  noteRequiredToApprove = false,
}: {
  kind: "exposure" | "provision" | "settlement" | "cost" | "obligation";
  id: string;
  matterId: string;
  approveText?: string;
  reject?: boolean;
  noteRequiredToApprove?: boolean;
}) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        disabled={pending}
        onClick={() => {
          const n = noteRequiredToApprove ? window.prompt("Approval note (recorded):") : "";
          if (n === null) return;
          run(() => decide(kind, id, matterId, "approved", n));
        }}
      >
        {approveText}
      </Button>
      {reject && (
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { const n = window.prompt("Reason for rejecting (recorded):"); if (n) run(() => decide(kind, id, matterId, "rejected", n)); }}>
          Reject
        </Button>
      )}
      <Err e={msg} />
    </span>
  );
}

export function RemoveDraft({ kind, id, matterId }: { kind: "exposure" | "provision" | "cost"; id: string; matterId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" disabled={pending} className="text-xs text-muted-foreground underline" onClick={() => confirm("Remove this entry?") && run(() => deleteDraft(kind, id, matterId))}>Remove</button>
      <Err e={msg} />
    </span>
  );
}

export function SettlementActions({ id, matterId, status }: { id: string; matterId: string; status: string }) {
  const { pending, msg, run } = useRun();
  const act = (s: "signed" | "withdrawn" | "expired", q: string) => {
    const n = window.prompt(q);
    if (n !== null) run(() => settlementStatus(id, matterId, s, n));
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      {status === "approved" && <button type="button" disabled={pending} className="underline" onClick={() => act("signed", "Signed — note (date, reference):")}>Mark signed</button>}
      {["proposed", "approved"].includes(status) && (
        <>
          <button type="button" disabled={pending} className="underline" onClick={() => act("withdrawn", "Withdrawn — note:")}>Withdrawn</button>
          <button type="button" disabled={pending} className="underline" onClick={() => act("expired", "Expired — note:")}>Expired</button>
        </>
      )}
      <Err e={msg} />
    </span>
  );
}

export function ObligationDone({ id, matterId }: { id: string; matterId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      <button type="button" disabled={pending} className="underline" onClick={() => { const n = window.prompt("Evidence of completion (payment reference, bailiff report…):"); if (n) run(() => completeObligation(id, matterId, "completed", n)); }}>Completed</button>
      <button type="button" disabled={pending} className="underline" onClick={() => { const n = window.prompt("Why is it waived?"); if (n) run(() => completeObligation(id, matterId, "waived", n)); }}>Waived</button>
      <Err e={msg} />
    </span>
  );
}

export function DecisionFinality({ id, matterId, finality, appeal }: { id: string; matterId: string; finality: string; appeal: string | null }) {
  const [f, setF] = useState(finality);
  const [a, setA] = useState(appeal ?? "");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="mt-1 flex flex-wrap items-end gap-2">
      <select value={f} onChange={(e) => setF(e.target.value)} className="rounded border bg-background px-1.5 py-1 text-xs">
        {Object.entries(FINALITY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <input value={a} onChange={(e) => setA(e.target.value)} placeholder="Appeal assessment" className="min-w-[12rem] flex-1 rounded border bg-background px-2 py-1 text-xs" />
      <button type="button" className="text-xs underline" onClick={() => run(() => updateDecision(id, matterId, { finality: f, appeal_assessment: a }))}>Save</button>
      <Err e={msg} />
    </fieldset>
  );
}

export function EngagementEdit({ e, matterId }: { e: { id: string; status: string; end_date: string | null; conflict_status: string; rating: number | null; evaluation: string | null }; matterId: string }) {
  const [v, setV] = useState({ status: e.status, end_date: e.end_date ?? "", conflict_status: e.conflict_status, rating: e.rating ? String(e.rating) : "", evaluation: e.evaluation ?? "" });
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="mt-1 flex flex-wrap items-end gap-2 text-xs">
      <select value={v.status} onChange={(x) => setV({ ...v, status: x.target.value })} className="rounded border bg-background px-1.5 py-1"><option value="active">Active</option><option value="ended">Ended</option></select>
      <input type="date" value={v.end_date} onChange={(x) => setV({ ...v, end_date: x.target.value })} className="rounded border bg-background px-1.5 py-1" aria-label="End date" />
      <select value={v.conflict_status} onChange={(x) => setV({ ...v, conflict_status: x.target.value })} className="rounded border bg-background px-1.5 py-1">
        <option value="pending">Conflict check pending</option><option value="cleared">Conflict cleared</option><option value="conflict">Conflict</option>
      </select>
      <select value={v.rating} onChange={(x) => setV({ ...v, rating: x.target.value })} className="rounded border bg-background px-1.5 py-1" aria-label="Rating">
        <option value="">Rating</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}/5</option>)}
      </select>
      <input value={v.evaluation} onChange={(x) => setV({ ...v, evaluation: x.target.value })} placeholder="Performance evaluation" className="min-w-[12rem] flex-1 rounded border bg-background px-2 py-1" />
      <button type="button" className="underline" onClick={() => run(() => updateEngagement(e.id, matterId, v))}>Save</button>
      <Err e={msg} />
    </fieldset>
  );
}

export function FirmForm({ initial, id }: { initial?: Record<string, string>; id?: string }) {
  const blank = { name: "", contacts: "", specializations: "", conflict_declared: "false", conflict_note: "", active: "true" };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-3">
        <label className={label}>Firm<input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} className={field} /></label>
        <label className={label}>Specializations<input value={v.specializations} onChange={(e) => setV({ ...v, specializations: e.target.value })} className={field} placeholder="Litigation, tax, labour…" /></label>
        <label className={label}>Contacts<input value={v.contacts} onChange={(e) => setV({ ...v, contacts: e.target.value })} className={field} placeholder="Partner, phone, e-mail" /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.conflict_declared === "true"} onChange={(e) => setV({ ...v, conflict_declared: String(e.target.checked) })} /> Conflict declared</label>
        <label className={label}>Conflict declaration<input value={v.conflict_note} onChange={(e) => setV({ ...v, conflict_note: e.target.value })} className={field} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active === "true"} onChange={(e) => setV({ ...v, active: String(e.target.checked) })} /> Active</label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => saveFirm(v, id), () => !id && setV(blank))}>{id ? "Save firm" : "Add firm"}</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function ConvertButton({ matterId }: { matterId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { const r = window.prompt("What started the litigation (e.g. summons served on …)?"); if (r) run(() => convertToLitigation(matterId, r)); }}>
        Convert to litigation
      </Button>
      <Err e={msg} />
    </span>
  );
}
