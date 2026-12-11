"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/ui/search-select";
import { createClient } from "@/lib/supabase/client";
import { ACCEPT, precheck } from "@/lib/legal/documents";
import { APPLICABILITY_LABEL, FREQUENCY_LABEL, SEVERITY_LABEL, SOURCE_TYPE_LABEL } from "@/lib/compliance/rules";
import {
  addClause,
  addEventOccurrence,
  addEvidenceLink,
  createObligation,
  deleteDraft,
  linkClause,
  repealSource,
  saveSource,
  startOccurrence,
  submitForVerification,
  transition,
  unlinkClause,
  updateObligation,
  validateSource,
  verifySubmission,
  withdrawSubmission,
} from "../actions";
import { finalizeFile, prepareFile } from "../file-actions";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
type Res = { ok: boolean; error?: string };
type Person = { id: string; name: string };

function useRun() {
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
const Err = ({ e }: { e: string | null }) => (e ? <span role="alert" className="text-sm text-red-700">{e}</span> : null);

type Spec = [key: string, text: string, type?: "text" | "date" | "area" | "number" | Record<string, string>, wide?: boolean];
function Fields({ v, setV, spec, cols = 4 }: { v: Record<string, string>; setV: (x: Record<string, string>) => void; spec: Spec[]; cols?: 3 | 4 }) {
  const span = cols === 4 ? "md:col-span-4" : "md:col-span-3";
  return (
    <div className={`grid gap-2 ${cols === 4 ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
      {spec.map(([k, l, type = "text", wide]) => (
        <label key={k} className={`${label} ${wide || type === "area" ? span : ""}`}>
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
const opts = (xs: string[], empty?: string) => Object.fromEntries([...(empty !== undefined ? [["", empty]] : []), ...xs.map((x) => [x, x])]);

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------
export function SourceForm({ id, initial, supersedes, canValidate }: { id?: string; initial?: Record<string, string>; supersedes?: { id: string; title: string; type: string }; canValidate: boolean }) {
  const blank = { source_type: supersedes?.type ?? "law", title: supersedes?.title ?? "", jurisdiction: "Cameroon", authority: "", citation: "", version_label: supersedes ? "" : "v1", effective_date: "", summary: "", applicability: "pending", interpretation: "", supersedes_id: supersedes?.id ?? "" };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run, router } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["source_type", "Type", SOURCE_TYPE_LABEL],
          ["title", "Title"],
          ["citation", "Citation / reference (e.g. Law No. 2016/017)"],
          ["version_label", "Version"],
          ["jurisdiction", "Jurisdiction"],
          ["authority", "Issuing authority"],
          ["effective_date", "Effective date", "date"],
          ["summary", "Summary", "area"],
          ...(!id && canValidate ? ([["applicability", "Applicability (Legal decision)", APPLICABILITY_LABEL], ["interpretation", "Interpretation / basis", "area"]] as Spec[]) : []),
        ]}
      />
      {supersedes && <p className="text-xs text-muted-foreground">The current version is kept and marked superseded; every obligation built on it is flagged for review.</p>}
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => run(() => saveSource(v, id), (r) => !id && r.id && router.push(`/compliance/sources/${r.id}`))}>{id ? "Save" : supersedes ? "Register new version" : "Register source"}</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function ValidateSource({ id, applicability, interpretation }: { id: string; applicability: string; interpretation: string | null }) {
  const [app, setApp] = useState(applicability === "pending" ? "applicable" : applicability);
  const [text, setText] = useState(interpretation ?? "");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-4">
        <label className={label}>
          Applicability decision
          <select value={app} onChange={(e) => setApp(e.target.value)} className={field}>
            {Object.entries(APPLICABILITY_LABEL).filter(([k]) => k !== "pending").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className={`${label} md:col-span-3`}>Interpretation / legal basis (recorded with your name)<textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} className={field} /></label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" onClick={() => run(() => validateSource(id, app, text))}>Record the Legal decision</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

export function RepealSource({ id }: { id: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => confirm("Mark this source as repealed? It stays on record and its obligations stay until reviewed.") && run(() => repealSource(id))}>Mark repealed</Button>
      <Err e={msg} />
    </span>
  );
}

export function ClauseForm({ sourceId }: { sourceId: string }) {
  const blank = { clause_ref: "", summary: "", text: "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields v={v} setV={setV} spec={[["clause_ref", "Clause (e.g. Art. 12 §2)"], ["summary", "What it requires (short)", "text", false], ["text", "Text of the clause", "area"]]} />
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => addClause(sourceId, v), () => setV(blank))}>Add clause</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Obligations
// ---------------------------------------------------------------------------
export function ObligationForm({
  id,
  initial,
  departments,
  categories,
  entities,
  assets,
  people,
  clauses,
  locked,
}: {
  id?: string;
  initial?: Record<string, string>;
  departments: string[];
  categories: string[];
  entities: string[];
  assets: string[];
  people: Person[];
  clauses?: { id: string; label: string; validated: boolean }[];
  locked?: boolean;
}) {
  const blank: Record<string, string> = {
    title: "", description: "", category: categories[0] ?? "", department: departments[0] ?? "", entity: "", asset: "", authority: "",
    owner_id: "", deputy_id: "", reviewer_id: "", frequency: "annual", first_due: "", effective_from: "", effective_to: "",
    evidence_criteria: "", severity: "medium", mandatory: "true", exposure_amount: "", exposure_currency: "XAF", clause_id: "",
  };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run, router } = useRun();
  const pick = (k: string, l: string) => (
    <div className={label}>
      {l}
      <SearchSelect value={v[k] || null} options={people} getOptionValue={(p) => p.id} getOptionLabel={(p) => p.name} placeholder="Search…" className={field} onChange={(x) => setV({ ...v, [k]: x ?? "" })} />
    </div>
  );
  return (
    <fieldset disabled={pending || locked} className="space-y-3">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["title", "Obligation", "text", true],
          ["category", "Category", opts(categories)],
          ["department", "Department responsible", opts(departments)],
          ["severity", "Severity", SEVERITY_LABEL],
          ["mandatory", "Mandatory", { true: "Mandatory (cannot be waived)", false: "Discretionary" }],
          ["frequency", "Frequency", FREQUENCY_LABEL],
          ["first_due", v.frequency === "event" ? "First due date (n/a for events)" : "First due date", "date"],
          ["effective_from", "Effective from", "date"],
          ["effective_to", "Effective until", "date"],
          ["authority", "Authority / recipient"],
          ["entity", "Entity", opts(entities, "—")],
          ["asset", "Asset", opts(assets, "—")],
          ["exposure_amount", "Financial exposure if missed", "number"],
          ["exposure_currency", "Currency"],
          ["description", "What must be done", "area"],
          ["evidence_criteria", "Evidence required to prove it", "area"],
        ]}
      />
      <div className="grid gap-2 md:grid-cols-3">
        {pick("owner_id", "Owner")}
        {pick("deputy_id", "Deputy (alternate owner)")}
        {pick("reviewer_id", "Reviewer (verifies the evidence)")}
      </div>
      {!id && clauses && (
        <label className={label}>
          Source clause (an obligation is approved only with a clause of a source Legal has validated)
          <select value={v.clause_id} onChange={(e) => setV({ ...v, clause_id: e.target.value })} className={field}>
            <option value="">— add later —</option>
            {clauses.map((c) => <option key={c.id} value={c.id}>{c.label}{c.validated ? "" : " (not yet validated)"}</option>)}
          </select>
        </label>
      )}
      {!locked && (
        <div className="flex items-center gap-3">
          <Button type="button" onClick={() => run(() => (id ? updateObligation(id, v) : createObligation(v)), (r) => !id && "id" in r && r.id && router.push(`/compliance/obligations/${r.id}`))}>
            {id ? "Save changes" : "Save as draft"}
          </Button>
          <Err e={msg} />
        </div>
      )}
      {id && initial?._status === "active" && <p className="text-xs text-muted-foreground">Changing an active obligation sends it back for validation as a new version; activities already started keep their original deadline.</p>}
    </fieldset>
  );
}

export function ClauseLinker({ obligationId, options }: { obligationId: string; options: { id: string; label: string; validated: boolean }[] }) {
  const [clause, setClause] = useState("");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={`${label} min-w-[18rem] flex-1`}>
        Link a source clause
        <select value={clause} onChange={(e) => setClause(e.target.value)} className={field}>
          <option value="">Choose…</option>
          {options.map((c) => <option key={c.id} value={c.id}>{c.label}{c.validated ? "" : " (not yet validated)"}</option>)}
        </select>
      </label>
      <Button type="button" size="sm" variant="outline" onClick={() => clause && run(() => linkClause(obligationId, clause), () => setClause(""))}>Link</Button>
      <Err e={msg} />
    </fieldset>
  );
}

export function UnlinkClause({ linkId, obligationId }: { linkId: string; obligationId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" disabled={pending} className="text-xs text-muted-foreground underline" onClick={() => run(() => unlinkClause(linkId, obligationId))}>Unlink</button>
      <Err e={msg} />
    </span>
  );
}

export function TransitionBar({ id, status, canEdit, canApprove, canValidate, deletable }: { id: string; status: string; canEdit: boolean; canApprove: boolean; canValidate: boolean; deletable: boolean }) {
  const { pending, msg, run, router } = useRun();
  const ask = (action: string, q: string) => {
    const r = window.prompt(q);
    if (r) run(() => transition(id, action, r));
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "draft" && canEdit && <Button type="button" size="sm" disabled={pending} onClick={() => run(() => transition(id, "submit"))}>Submit for validation</Button>}
      {status === "pending_validation" && canApprove && (
        <>
          <Button type="button" size="sm" disabled={pending} onClick={() => confirm("Approve and activate? Its activities are generated over the planning horizon.") && run(() => transition(id, "approve"))}>Approve & activate</Button>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("reject", "Why is it returned to the editor?")}>Return for changes</Button>
        </>
      )}
      {status === "active" && canApprove && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("suspend", "Why is it suspended?")}>Suspend</Button>}
      {status === "suspended" && canApprove && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("reinstate", "Why is it reinstated?")}>Reinstate</Button>}
      {["active", "suspended", "pending_validation", "draft"].includes(status) && canApprove && status !== "draft" && (
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => ask("retire", "Why is it retired? (history is kept; future activities not started are cancelled)")}>Retire</Button>
      )}
      {!["retired", "superseded", "not_applicable"].includes(status) && canValidate && (
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => ask("not_applicable", "Legal basis for the not-applicable decision:")}>Declare not applicable</Button>
      )}
      {deletable && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => confirm("Delete this draft?") && run(() => deleteDraft(id), () => router.push("/compliance/obligations"))}>Delete draft</Button>}
      <Err e={msg} />
    </div>
  );
}

export function EventOccurrenceForm({ obligationId }: { obligationId: string }) {
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
      <label className={label}>Due date<input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={field} /></label>
      <label className={`${label} min-w-[16rem] flex-1`}>What triggered it<input value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
      <Button type="button" size="sm" variant="outline" onClick={() => run(() => addEventOccurrence(obligationId, due, note), () => { setDue(""); setNote(""); })}>Create activity</Button>
      <Err e={msg} />
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Activities: submit evidence, verify
// ---------------------------------------------------------------------------
export function StartButton({ id }: { id: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => startOccurrence(id))}>Mark as started</Button>
      <Err e={msg} />
    </span>
  );
}

export function SubmitPanel({ occurrenceId }: { occurrenceId: string }) {
  const [note, setNote] = useState("");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <label className={label}>What was done (e.g. filed with MINEPDED on 12 Jan, receipt no.)<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" onClick={() => run(() => submitForVerification(occurrenceId, note), () => setNote(""))}>Open a submission</Button>
        <Err e={msg} />
      </div>
      <p className="text-xs text-muted-foreground">Then attach the evidence below; the reviewer is notified at once and verifies it.</p>
    </fieldset>
  );
}

async function sha256Hex(file: File): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function EvidenceAdd({ occurrenceId, submissionId }: { occurrenceId: string; submissionId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [ref, setRef] = useState("");
  const { pending, msg, run } = useRun();
  const back = `/compliance/occurrences/${occurrenceId}`;
  const upload = async (file: File) => {
    setError(null);
    const bad = precheck(file.name, file.size);
    if (bad) return setError(bad);
    try {
      setStep("Fingerprint…");
      const sha = await sha256Hex(file);
      setStep("Preparing…");
      const prep = await prepareFile("submission", submissionId, file.name, file.size);
      if (!prep.ok || !prep.path || !prep.token) throw new Error(prep.error ?? "Could not prepare the upload.");
      setStep("Uploading…");
      const { error: upErr } = await createClient().storage.from("compliance-docs").uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "application/octet-stream" });
      if (upErr) throw new Error("The upload failed. Try again.");
      setStep("Checking…");
      const res = await finalizeFile("submission", submissionId, prep.path, file.name, sha, back);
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
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-xs font-medium text-muted-foreground">Attach a file</span>
        <input ref={input} type="file" accept={ACCEPT} disabled={!!step} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} className="text-sm" />
        {step && <span className="text-xs text-muted-foreground">{step}</span>}
        {error && <span role="alert" className="text-sm text-red-700">{error}</span>}
      </div>
      <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
        <label className={label}>…or a link (https://)<input value={url} onChange={(e) => setUrl(e.target.value)} className={field} /></label>
        <label className={label}>…or a document reference<input value={ref} onChange={(e) => setRef(e.target.value)} className={field} placeholder="e.g. DMS 2027/0451" /></label>
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => addEvidenceLink(occurrenceId, submissionId, url, ref), () => { setUrl(""); setRef(""); })}>Add</Button>
        <Err e={msg} />
      </fieldset>
    </div>
  );
}

export function WithdrawButton({ occurrenceId, submissionId }: { occurrenceId: string; submissionId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" disabled={pending} className="text-xs text-muted-foreground underline" onClick={() => confirm("Withdraw this submission? It stays on record; you can submit again.") && run(() => withdrawSubmission(occurrenceId, submissionId))}>Withdraw</button>
      <Err e={msg} />
    </span>
  );
}

export function VerifyPanel({ occurrenceId, submissionId }: { occurrenceId: string; submissionId: string }) {
  const [reason, setReason] = useState("");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2 rounded-md border border-blue-200 bg-blue-50/50 p-3">
      <label className={label}>Reviewer comment (required to reject)<textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className={field} /></label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => run(() => verifySubmission(occurrenceId, submissionId, "approve", reason))}>Verify — compliant</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => run(() => verifySubmission(occurrenceId, submissionId, "reject", reason))}>Reject — back to owner</Button>
        <Err e={msg} />
      </div>
    </fieldset>
  );
}
