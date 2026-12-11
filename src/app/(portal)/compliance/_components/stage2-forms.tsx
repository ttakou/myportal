"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { createClient } from "@/lib/supabase/client";
import { ACCEPT, precheck } from "@/lib/legal/documents";
import { readCsv, readXlsx, templateCsv, type CheckedRow, type ImportRow } from "@/lib/compliance/import";
import { SEVERITY_LABEL } from "@/lib/compliance/rules";
import { PERMIT_TYPE_LABEL } from "@/lib/compliance/stage2";
import {
  actionStep,
  addCorrectiveAction,
  checkImport,
  createException,
  decideDueChange,
  exceptionStep,
  linkPermit,
  renewalStep,
  requestDueChange,
  runImport,
  savePermit,
  startRenewal,
  surrenderPermit,
  updateException,
} from "../stage2-actions";
import { finalizeFile, prepareFile } from "../file-actions";

export const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
export const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
export type Res = { ok: boolean; error?: string };
export type Person = { id: string; name: string };

export function useRun() {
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
export const Err = ({ e }: { e: string | null }) => (e ? <span role="alert" className="text-sm text-red-700">{e}</span> : null);

export type Spec = [key: string, text: string, type?: "text" | "date" | "area" | "number" | Record<string, string>, wide?: boolean];
export function Fields({ v, setV, spec }: { v: Record<string, string>; setV: (x: Record<string, string>) => void; spec: Spec[] }) {
  return (
    <div className="grid gap-2 md:grid-cols-4">
      {spec.map(([k, l, type = "text", wide]) => (
        <label key={k} className={`${label} ${wide || type === "area" ? "md:col-span-4" : ""}`}>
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
export const opts = (xs: string[], empty?: string) => Object.fromEntries([...(empty !== undefined ? [["", empty]] : []), ...xs.map((x) => [x, x])]);
export function PersonPick({ v, setV, k, text, people }: { v: Record<string, string>; setV: (x: Record<string, string>) => void; k: string; text: string; people: Person[] }) {
  return (
    <div className={label}>
      {text}
      <SearchSelect value={v[k] || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Search…" className={field} onChange={(x) => setV({ ...v, [k]: x ?? "" })} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Permits
// ---------------------------------------------------------------------------
export function PermitForm({ id, initial, renewedFrom, departments, entities, assets, people }: { id?: string; initial?: Record<string, string>; renewedFrom?: { id: string; values: Record<string, string> }; departments: string[]; entities: string[]; assets: string[]; people: Person[] }) {
  const blank = { title: "", permit_type: "permit", authority: "", permit_number: "", department: departments[0] ?? "", entity: "", asset: "", owner_id: "", deputy_id: "", required: "true", issue_date: "", expiry_date: "", renewal_lead_days: "90", fees_amount: "", fees_currency: "XAF", conditions: "" };
  const [v, setV] = useState<Record<string, string>>(initial ?? (renewedFrom ? { ...blank, ...renewedFrom.values, permit_number: "", issue_date: "", expiry_date: "" } : blank));
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["title", "Authorization", "text", true],
          ["permit_type", "Type", PERMIT_TYPE_LABEL],
          ["authority", "Issuing authority"],
          ["permit_number", "Number"],
          ["department", "Department", opts(departments)],
          ["issue_date", "Issued on", "date"],
          ["expiry_date", "Expires on", "date"],
          ["renewal_lead_days", "Start renewal (days before expiry)", "number"],
          ["required", "Required to operate", { true: "Required (expiry = non-compliance)", false: "Not required" }],
          ["entity", "Entity", opts(entities, "—")],
          ["asset", "Asset / site", opts(assets, "—")],
          ["fees_amount", "Fees", "number"],
          ["fees_currency", "Currency"],
          ["conditions", "Conditions attached (link each to an obligation)", "area"],
        ]}
      />
      <div className="grid gap-2 md:grid-cols-2">
        <PersonPick v={v} setV={setV} k="owner_id" text="Owner" people={people} />
        <PersonPick v={v} setV={setV} k="deputy_id" text="Deputy" people={people} />
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => savePermit({ ...v, renewed_from_id: renewedFrom?.id }, id), (r) => "id" in r && r.id && r.id !== id && router.push(`/compliance/permits/${r.id}`))}>
          {id ? "Save" : renewedFrom ? "Register the renewed permit" : "Register"}
        </Button>
        <Err e={msg} />
      </div>
      {renewedFrom && <p className="text-xs text-muted-foreground">The current permit is kept as history (superseded) and the renewal is marked granted.</p>}
    </fieldset>
  );
}

export function RenewalActions({ permitId, renewal, canStart }: { permitId: string; renewal: { id: string; status: string } | null; canStart: boolean }) {
  const { pending, msg, run } = useRun();
  const [d, setD] = useState("");
  const [ref, setRef] = useState("");
  return (
    <div className="space-y-2">
      {!renewal && canStart && <Button type="button" size="sm" disabled={pending} onClick={() => run(() => startRenewal(permitId))}>Start renewal now</Button>}
      {renewal?.status === "open" && (
        <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
          <label className={label}>Application filed on<input type="date" value={d} onChange={(e) => setD(e.target.value)} className={field} /></label>
          <label className={label}>Application reference<input value={ref} onChange={(e) => setRef(e.target.value)} className={field} /></label>
          <Button type="button" size="sm" variant="outline" onClick={() => run(() => renewalStep(permitId, renewal.id, "applied", { date: d, ref }))}>Mark applied</Button>
        </fieldset>
      )}
      {renewal && ["open", "applied"].includes(renewal.status) && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => { const n = prompt("Why was it refused?"); if (n) run(() => renewalStep(permitId, renewal.id, "refused", { note: n })); }}>Refused by the authority</Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => { const n = prompt("Why is the renewal cancelled?"); if (n) run(() => renewalStep(permitId, renewal.id, "cancelled", { note: n })); }}>Cancel renewal</Button>
        </div>
      )}
      <Err e={msg} />
    </div>
  );
}

export function SurrenderPermit({ id }: { id: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { const r = prompt("Why is this authorization surrendered / no longer needed?"); if (r) run(() => surrenderPermit(id, r)); }}>Surrender</Button>
      <Err e={msg} />
    </span>
  );
}

export function PermitLinker({ obligationId, current, permits }: { obligationId: string; current: string | null; permits: { id: string; label: string }[] }) {
  const [p, setP] = useState(current ?? "");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={`${label} min-w-[16rem] flex-1`}>
        Permit whose condition this obligation implements
        <select value={p} onChange={(e) => setP(e.target.value)} className={field}>
          <option value="">— none —</option>
          {permits.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
      </label>
      <Button type="button" size="sm" variant="outline" onClick={() => run(() => linkPermit(obligationId, p || null))}>Save link</Button>
      <Err e={msg} />
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Files on permits and non-compliance records
// ---------------------------------------------------------------------------
async function sha256Hex(file: File): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function FileAttach({ container, id, back, text = "Attach a document" }: { container: "permit" | "exception" | "commitment" | "contract" | "register" | "assignment" | "lc_indicator" | "change" | "correspondence" | "asm_response"; id: string; back: string; text?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = async (file: File) => {
    setError(null);
    const bad = precheck(file.name, file.size);
    if (bad) return setError(bad);
    try {
      setStep("Fingerprint…");
      const sha = await sha256Hex(file);
      setStep("Preparing…");
      const prep = await prepareFile(container, id, file.name, file.size);
      if (!prep.ok || !prep.path || !prep.token) throw new Error(prep.error ?? "Could not prepare the upload.");
      setStep("Uploading…");
      const { error: upErr } = await createClient().storage.from("compliance-docs").uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "application/octet-stream" });
      if (upErr) throw new Error("The upload failed. Try again.");
      setStep("Checking…");
      const res = await finalizeFile(container, id, prep.path, file.name, sha, back);
      if (!res.ok) throw new Error(res.error ?? "Could not record the file.");
      if (input.current) input.current.value = "";
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setStep(null);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-xs font-medium text-muted-foreground">{text}</span>
      <input ref={input} type="file" accept={ACCEPT} disabled={!!step} onChange={(e) => e.target.files?.[0] && go(e.target.files[0])} className="text-sm" />
      {step && <span className="text-xs text-muted-foreground">{step}</span>}
      {error && <span role="alert" className="text-sm text-red-700">{error}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Non-compliance
// ---------------------------------------------------------------------------
export function ExceptionForm({ context, people, departments }: { context?: { occurrenceId?: string; obligationId?: string; permitId?: string; registerItemId?: string; label: string; department?: string; severity?: string }; people: Person[]; departments: string[] }) {
  const blank = { title: "", description: "", severity: context?.severity ?? "medium", detected_on: new Date().toISOString().slice(0, 10), department: context?.department ?? departments[0] ?? "", owner_id: "", due_date: "", containment: "", potential_impact: "", exposure_amount: "", exposure_currency: "XAF" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      {context && <p className="text-xs text-muted-foreground">About {context.label}</p>}
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["title", "What went wrong", "text", true],
          ["severity", "Severity", SEVERITY_LABEL],
          ["detected_on", "Detected on", "date"],
          ...(!context?.department ? ([["department", "Department", opts(departments)]] as Spec[]) : []),
          ["due_date", "Remediation due by", "date"],
          ["exposure_amount", "Potential exposure (not a penalty)", "number"],
          ["exposure_currency", "Currency"],
          ["description", "Details", "area"],
          ["containment", "Immediate containment", "area"],
          ["potential_impact", "Potential impact", "area"],
        ]}
      />
      <div className="grid gap-2 md:grid-cols-2"><PersonPick v={v} setV={setV} k="owner_id" text="Owner of the remediation (defaults to the obligation owner)" people={people} /></div>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => createException({ ...v, occurrence_id: context?.occurrenceId, obligation_id: context?.obligationId, permit_id: context?.permitId, register_item_id: context?.registerItemId }), (r) => "id" in r && r.id && router.push(`/compliance/exceptions/${r.id}`))}>Record non-compliance</Button>
        <Err e={msg} />
      </div>
      <p className="text-xs text-muted-foreground">A critical non-compliance is escalated to executive management at once. The breach stays on record after remediation.</p>
    </fieldset>
  );
}

export function ExceptionAnalysis({ id, initial, people, locked }: { id: string; initial: Record<string, string>; people: Person[]; locked: boolean }) {
  const [v, setV] = useState<Record<string, string>>(initial);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending || locked} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["severity", "Severity", SEVERITY_LABEL],
          ["due_date", "Remediation due by", "date"],
          ["grc_ref", "Linked MyGRC risk (reference)"],
          ["legal_ref", "MyLegal referral (reference)"],
          ["exposure_amount", "Potential exposure", "number"],
          ["exposure_currency", "Currency"],
          ["penalty_amount", "Actual penalty imposed", "number"],
          ["penalty_currency", "Currency"],
          ["root_cause", "Root cause", "area"],
          ["actual_impact", "Actual impact", "area"],
          ["potential_impact", "Potential impact", "area"],
          ["containment", "Containment", "area"],
        ]}
      />
      <div className="grid gap-2 md:grid-cols-2"><PersonPick v={v} setV={setV} k="owner_id" text="Owner" people={people} /></div>
      {!locked && <div className="flex items-center gap-3"><Button type="button" size="sm" variant="outline" onClick={() => run(() => updateException(id, v))}>Save analysis</Button><Err e={msg} /></div>}
      <p className="text-xs text-muted-foreground">Exposure is an estimate of what could be lost; penalties are what the authority actually imposed. Accounting provisions stay in Finance.</p>
    </fieldset>
  );
}

export function ExceptionSteps({ id, status, canClose, isOwner }: { id: string; status: string; canClose: boolean; isOwner: boolean }) {
  const { pending, msg, run } = useRun();
  const ask = (step: string, q: string) => {
    const r = prompt(q);
    if (r) run(() => exceptionStep(id, step, r));
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "open" && <Button type="button" size="sm" disabled={pending} onClick={() => run(() => exceptionStep(id, "start", ""))}>Start remediation</Button>}
      {["open", "remediation"].includes(status) && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("request_closure", "How was it remediated? (all corrective actions must be verified)")}>Request closure</Button>}
      {status === "pending_closure" && canClose && !isOwner && (
        <>
          <Button type="button" size="sm" disabled={pending} onClick={() => { const n = prompt("Closure verification note (optional):") ?? ""; run(() => exceptionStep(id, "close", n)); }}>Verify & close</Button>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("reopen", "Why is it sent back?")}>Send back</Button>
        </>
      )}
      {status === "pending_closure" && canClose && isOwner && <span className="text-xs text-muted-foreground">You own it: another approver verifies the closure.</span>}
      {!["closed", "cancelled"].includes(status) && canClose && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("cancel", "Why is it cancelled (e.g. raised in error)?")}>Cancel</Button>}
      <Err e={msg} />
    </div>
  );
}

export function ActionForm({ exceptionId, people }: { exceptionId: string; people: Person[] }) {
  const blank = { title: "", owner_id: "", due_date: "", detail: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields v={v} setV={setV} spec={[["title", "Corrective action", "text", true], ["due_date", "Due", "date"], ["detail", "Detail", "area"]]} />
      <div className="grid gap-2 md:grid-cols-2"><PersonPick v={v} setV={setV} k="owner_id" text="Owner" people={people} /></div>
      <div className="flex items-center gap-3"><Button type="button" size="sm" variant="outline" onClick={() => run(() => addCorrectiveAction(exceptionId, v), () => setV(blank))}>Add action</Button><Err e={msg} /></div>
    </fieldset>
  );
}

export function ActionSteps({ exceptionId, actionId, status, canDo, canVerify, canManage }: { exceptionId: string; actionId: string; status: string; canDo: boolean; canVerify: boolean; canManage: boolean }) {
  const { pending, msg, run } = useRun();
  const ask = (step: string, q: string, optional = false) => {
    const r = prompt(q);
    if (r !== null && (optional || r.trim())) run(() => actionStep(exceptionId, actionId, step, r));
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      {status === "open" && canDo && <button type="button" disabled={pending} className="font-medium underline" onClick={() => ask("done", "What was done?")}>Mark done</button>}
      {status === "done" && canVerify && <button type="button" disabled={pending} className="font-medium underline" onClick={() => ask("verify", "Verification note (optional):", true)}>Verify</button>}
      {status === "done" && canManage && <button type="button" disabled={pending} className="underline" onClick={() => ask("reopen", "Why is it sent back?")}>Send back</button>}
      {["open", "done"].includes(status) && canManage && <button type="button" disabled={pending} className="text-muted-foreground underline" onClick={() => ask("cancel", "Why is it cancelled?")}>Cancel</button>}
      <Err e={msg} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Due-date changes
// ---------------------------------------------------------------------------
export function DueChangeRequest({ occurrenceId }: { occurrenceId: string }) {
  const [d, setD] = useState("");
  const [why, setWhy] = useState("");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-3">
        <label className={label}>New due date<input type="date" value={d} onChange={(e) => setD(e.target.value)} className={field} /></label>
        <label className={`${label} md:col-span-2`}>Justification (e.g. extension granted by the authority, letter ref.)<input value={why} onChange={(e) => setWhy(e.target.value)} className={field} /></label>
      </div>
      <div className="flex items-center gap-3"><Button type="button" size="sm" variant="outline" onClick={() => run(() => requestDueChange(occurrenceId, d, why), () => { setD(""); setWhy(""); })}>Ask for approval</Button><Err e={msg} /></div>
      <p className="text-xs text-muted-foreground">Approved by a coordinator other than you. The original deadline stays on record and lateness is still measured against it.</p>
    </fieldset>
  );
}

export function DueChangeDecision({ occurrenceId, changeId }: { occurrenceId: string; changeId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" disabled={pending} onClick={() => run(() => decideDueChange(occurrenceId, changeId, true, prompt("Note (optional):") ?? ""))}>Approve new date</Button>
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => { const n = prompt("Why is it refused?"); if (n) run(() => decideDueChange(occurrenceId, changeId, false, n)); }}>Refuse</Button>
      <Err e={msg} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------
export function ImportWizard() {
  const router = useRouter();
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [name, setName] = useState("");
  const [report, setReport] = useState<CheckedRow[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const read = async (file: File) => {
    setMsg(null);
    setReport(null);
    setDone(null);
    try {
      const parsed = /\.csv$/i.test(file.name) ? readCsv(await file.text()) : await readXlsx(await file.arrayBuffer());
      setRows(parsed);
      setName(file.name);
      start(async () => {
        const r = await checkImport(parsed);
        if (!r.ok) setMsg(r.error ?? "Could not check the file.");
        else setReport(r.report ?? []);
      });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "This file could not be read. Save it as .xlsx or .csv.");
    }
  };
  const valid = report?.filter((r) => r.status === "valid").length ?? 0;
  const template = () => {
    const url = URL.createObjectURL(new Blob(["﻿" + templateCsv()], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "mycompliance-obligations-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input type="file" accept=".xlsx,.csv" disabled={pending} onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} className="text-sm" />
        <Button type="button" size="sm" variant="ghost" onClick={template}>Download the template</Button>
        {pending && <span className="text-xs text-muted-foreground">Checking…</span>}
        {msg && <span role="alert" className="text-sm text-red-700">{msg}</span>}
      </div>
      {report && (
        <>
          <p className="text-sm">
            {name}: <strong>{report.length}</strong> row(s) — <span className="text-green-800">{valid} valid</span> · <span className="text-red-800">{report.filter((r) => r.status === "invalid").length} invalid</span> · <span className="text-amber-800">{report.filter((r) => r.status === "duplicate").length} duplicate</span>
          </p>
          <div className="max-h-96 overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                <tr><th className="px-2 py-1.5 font-medium">Line</th><th className="px-2 py-1.5 font-medium">Obligation</th><th className="px-2 py-1.5 font-medium">Result</th></tr>
              </thead>
              <tbody className="divide-y">
                {report.map((r) => (
                  <tr key={r.line} className={r.status === "valid" ? "" : r.status === "duplicate" ? "bg-amber-50" : "bg-red-50"}>
                    <td className="px-2 py-1.5 tabular-nums">{r.line}</td>
                    <td className="px-2 py-1.5">{r.title}</td>
                    <td className="px-2 py-1.5 text-xs">{r.status === "valid" ? <span className="text-green-800">ready ({r.data?.department}, {r.data?.frequency})</span> : r.errors.join("; ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              disabled={pending || !valid || !rows}
              onClick={() =>
                start(async () => {
                  const r = await runImport(rows, name);
                  if (!r.ok) setMsg(r.error ?? "Import failed.");
                  else {
                    setDone(`${r.created} draft obligation(s) created; ${r.skipped} row(s) skipped. Review and submit them for validation.`);
                    setReport(null);
                    router.refresh();
                  }
                })
              }
            >
              Import {valid} valid row{valid === 1 ? "" : "s"} as drafts
            </Button>
          </div>
        </>
      )}
      {done && <p className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-900">{done}</p>}
    </div>
  );
}
