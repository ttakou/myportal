"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { addMessage, linkMatter, releaseOpinion, requesterStep, revokePower, saveOpinion, savePower, submitRequest, triage } from "../advice-actions";
import { ADVICE_CATEGORY_LABEL, URGENCY_LABEL } from "@/lib/legal/advice";
import { CONFIDENTIALITY_LABEL } from "@/lib/legal/workflow";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const run = <R extends { ok: boolean; error?: string }>(fn: () => Promise<R>, after?: (r: R) => void) => {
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

export function NewRequestForm({ departments }: { departments: string[] }) {
  const [v, setV] = useState<Record<string, string>>({ title: "", category: "contract_review", urgency: "normal", department: "", requested_outcome: "", details: "", contract_ref: "", contract_version: "" });
  const { pending, msg, run, router } = useRun();
  const set = (k: string) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <fieldset disabled={pending} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-3">
        <label className={`${label} md:col-span-3`}>Subject<input value={v.title} onChange={set("title")} className={field} placeholder="e.g. Review of the catering contract renewal" /></label>
        <label className={label}>Type of request<select value={v.category} onChange={set("category")} className={field}>{Object.entries(ADVICE_CATEGORY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={label}>Urgency<select value={v.urgency} onChange={set("urgency")} className={field}>{Object.entries(URGENCY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={label}>Department<select value={v.department} onChange={set("department")} className={field}><option value="">—</option>{departments.map((d) => <option key={d} value={d}>{d}</option>)}</select></label>
        <label className={`${label} md:col-span-3`}>What do you need from Legal?<textarea rows={2} value={v.requested_outcome} onChange={set("requested_outcome")} className={field} placeholder="e.g. Can we sign as drafted? Which clauses must change?" /></label>
        <label className={`${label} md:col-span-3`}>Context and details<textarea rows={4} value={v.details} onChange={set("details")} className={field} /></label>
        {v.category === "contract_review" && (
          <>
            <label className={label}>Contract reference (SCM / GPP)<input value={v.contract_ref} onChange={set("contract_ref")} className={field} /></label>
            <label className={label}>Version reviewed<input value={v.contract_version} onChange={set("contract_version")} className={field} placeholder="e.g. v3 of 2 Dec 2026" /></label>
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground">Legal acknowledges and assigns your request. You see Legal&apos;s questions and the approved answer — send supporting documents to the assigned lawyer when asked.</p>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => submitRequest(v), (r) => r.id && router.push(`/legal/advice/${r.id}`))}>Submit request</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function TriagePanel({ id, handlers, current }: { id: string; handlers: { id: string; name: string }[]; current: { assigneeId: string | null; confidentiality: string; urgency: string; targetDate: string | null; status: string } }) {
  const [v, setV] = useState({ assigneeId: current.assigneeId ?? "", confidentiality: current.confidentiality, urgency: current.urgency, targetDate: current.targetDate ?? "", status: "" });
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-5">
        <label className={`${label} md:col-span-2`}>
          Handled by
          <SearchSelect value={v.assigneeId || null} options={handlers} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Assign…" className={field} onChange={(x) => setV({ ...v, assigneeId: x ?? "" })} />
        </label>
        <label className={label}>Confidentiality<select value={v.confidentiality} onChange={(e) => setV({ ...v, confidentiality: e.target.value })} className={field}>{Object.entries(CONFIDENTIALITY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={label}>Urgency<select value={v.urgency} onChange={(e) => setV({ ...v, urgency: e.target.value })} className={field}>{Object.entries(URGENCY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={label}>Target date<input type="date" value={v.targetDate} onChange={(e) => setV({ ...v, targetDate: e.target.value })} className={field} /></label>
        <label className={label}>
          Move to
          <select value={v.status} onChange={(e) => setV({ ...v, status: e.target.value })} className={field}>
            <option value="">— keep —</option>
            <option value="in_progress">In progress</option>
            <option value="clarification">Waiting for requester</option>
            <option value="closed">Closed (no answer needed)</option>
          </select>
        </label>
      </div>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          size="sm"
          onClick={() =>
            run(() =>
              triage(id, {
                assigneeId: v.assigneeId && v.assigneeId !== current.assigneeId ? v.assigneeId : undefined,
                confidentiality: v.confidentiality !== current.confidentiality ? v.confidentiality : undefined,
                urgency: v.urgency !== current.urgency ? v.urgency : undefined,
                targetDate: v.targetDate && v.targetDate !== current.targetDate ? v.targetDate : undefined,
                status: v.status || undefined,
              }),
            )
          }
        >
          {current.assigneeId ? "Save" : "Acknowledge & assign"}
        </Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function MessageForm({ id, kinds }: { id: string; kinds: ("question" | "reply" | "note")[] }) {
  const [kind, setKind] = useState(kinds[0]);
  const [body, setBody] = useState("");
  const { pending, msg, run } = useRun();
  const names = { question: "Question to the requester (they see it)", reply: "Reply to Legal", note: "Internal note (Legal only)" };
  return (
    <fieldset disabled={pending} className="space-y-2">
      {kinds.length > 1 && (
        <div className="flex flex-wrap gap-4 text-sm">
          {kinds.map((k) => <label key={k} className="flex items-center gap-2"><input type="radio" checked={kind === k} onChange={() => setKind(k)} /> {names[k]}</label>)}
        </div>
      )}
      <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} className={field} placeholder={names[kind]} />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => addMessage(id, kind, body), () => setBody(""))}>Send</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function OpinionEditor({ id, draft }: { id: string; draft?: { id: string; body: string } }) {
  const [body, setBody] = useState(draft?.body ?? "");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} className={field} placeholder="The answer the requester will receive once approved. Keep internal reasoning in internal notes." />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => saveOpinion(id, body, draft?.id), () => !draft && setBody(""))}>{draft ? "Save draft" : "Save draft for approval"}</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function ReleaseButton({ id, opinionId }: { id: string; opinionId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" disabled={pending} onClick={() => confirm("Approve and release this answer to the requester? It cannot be changed afterwards.") && run(() => releaseOpinion(id, opinionId))}>Approve & release</Button>
      <Err e={msg} />
    </span>
  );
}

export function RequesterClose({ id, delivered }: { id: string; delivered: boolean }) {
  const [sat, setSat] = useState("");
  const [fb, setFb] = useState("");
  const { pending, msg, run } = useRun();
  if (!delivered)
    return (
      <span className="inline-flex items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => confirm("Withdraw this request?") && run(() => requesterStep(id, "withdraw", {}))}>Withdraw request</Button>
        <Err e={msg} />
      </span>
    );
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={label}>Satisfaction<select value={sat} onChange={(e) => setSat(e.target.value)} className={field}><option value="">—</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} / 5</option>)}</select></label>
      <label className={`${label} min-w-[14rem] flex-1`}>Feedback (optional)<input value={fb} onChange={(e) => setFb(e.target.value)} className={field} /></label>
      <Button type="button" size="sm" onClick={() => run(() => requesterStep(id, "close", { satisfaction: sat, feedback: fb }))}>Close request</Button>
      <Err e={msg} />
    </fieldset>
  );
}

export function LinkMatter({ id }: { id: string }) {
  const [ref, setRef] = useState("");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={label}>Linked matter<input value={ref} onChange={(e) => setRef(e.target.value)} className={field} placeholder="LEG-2026-001" /></label>
      <Button type="button" size="sm" variant="outline" onClick={() => run(() => linkMatter(id, ref))}>Link</Button>
      <Err e={msg} />
    </fieldset>
  );
}

export function PowerForm({ people, initial, id }: { people: { id: string; name: string }[]; initial?: Record<string, string>; id?: string }) {
  const blank = { holder_name: "", holder_id: "", grantor: "", scope: "", limits: "", issued_on: "", expires_on: "", document_ref: "" };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run } = useRun();
  const set = (k: string) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-4">
        <label className={label}>Holder (name)<input value={v.holder_name} onChange={set("holder_name")} className={field} /></label>
        <label className={label}>
          Holder in the portal (for reminders)
          <SearchSelect value={v.holder_id || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Optional…" className={field} onChange={(x) => setV({ ...v, holder_id: x ?? "", holder_name: v.holder_name || people.find((p) => p.id === x)?.name || "" })} />
        </label>
        <label className={label}>Granted by (entity)<input value={v.grantor} onChange={set("grantor")} className={field} placeholder="e.g. Board of Directors" /></label>
        <label className={label}>Document reference<input value={v.document_ref} onChange={set("document_ref")} className={field} /></label>
        <label className={label}>Issued on<input type="date" value={v.issued_on} onChange={set("issued_on")} className={field} /></label>
        <label className={label}>Expires on<input type="date" value={v.expires_on} onChange={set("expires_on")} className={field} /></label>
        <label className={`${label} md:col-span-2`}>Limits (amounts, counterparties…)<input value={v.limits} onChange={set("limits")} className={field} /></label>
        <label className={`${label} md:col-span-4`}>Scope of authority<textarea rows={2} value={v.scope} onChange={set("scope")} className={field} /></label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => savePower(v, id), () => !id && setV(blank))}>{id ? "Save" : "Record power of attorney"}</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function RevokePower({ id }: { id: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" disabled={pending} className="text-xs text-red-800 underline" onClick={() => { const r = window.prompt("Revoke this power of attorney — reason (recorded):"); if (r) run(() => revokePower(id, r)); }}>Revoke</button>
      <Err e={msg} />
    </span>
  );
}
