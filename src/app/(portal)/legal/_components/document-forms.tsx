"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { ACCEPT, DOC_CATEGORY_LABEL, DOC_CLASS_LABEL, precheck } from "@/lib/legal/documents";
import { disposeDocument, finalizeUpload, placeHold, prepareUpload, releaseHold, verifyIntegrity, type DocumentMeta } from "../document-actions";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";

async function sha256Hex(file: File): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Upload a file: one-time URL → direct upload → the server hashes and checks the stored bytes. */
function useUpload(matterId: string) {
  const router = useRouter();
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = async (file: File, finish: (path: string, sha: string) => Promise<{ ok: boolean; error?: string }>) => {
    setError(null);
    const bad = precheck(file.name, file.size);
    if (bad) return setError(bad);
    try {
      setStep("Computing fingerprint…");
      const sha = await sha256Hex(file);
      setStep("Preparing…");
      const prep = await prepareUpload(matterId, file.name, file.size);
      if (!prep.ok || !prep.path || !prep.token) throw new Error(prep.error ?? "Could not prepare the upload.");
      setStep("Uploading…");
      const supabase = createClient();
      const { error: upErr } = await supabase.storage.from("legal-docs").uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "application/octet-stream" });
      if (upErr) throw new Error("The upload failed. Check your connection and try again.");
      setStep("Checking the stored file…");
      const res = await finish(prep.path, sha);
      if (!res.ok) throw new Error(res.error ?? "Could not record the document.");
      setStep(null);
      router.refresh();
      return true;
    } catch (e) {
      setStep(null);
      setError(e instanceof Error ? e.message : "Upload failed.");
      return false;
    }
  };
  return { step, error, upload };
}

export function DocumentUpload({ matterId, proceedings }: { matterId: string; proceedings: { id: string; label: string }[] }) {
  const blank: DocumentMeta = { title: "", category: "pleading", classification: "confidential", author: "", source: "", receivedDate: "", proceedingId: "" };
  const [meta, setMeta] = useState<DocumentMeta>(blank);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const { step, error, upload } = useUpload(matterId);
  const set = (k: keyof DocumentMeta) => (e: { target: { value: string } }) => setMeta((m) => ({ ...m, [k]: e.target.value }));
  const go = async () => {
    if (!file) return;
    const done = await upload(file, (path, sha) => finalizeUpload({ matterId, meta: { ...meta, title: meta.title || file.name }, path, filename: file.name, clientSha256: sha, note }));
    if (done) {
      setMeta(blank);
      setFile(null);
      setNote("");
      if (input.current) input.current.value = "";
    }
  };
  return (
    <fieldset disabled={!!step} className="space-y-2">
      <div className="grid gap-2 md:grid-cols-4">
        <label className={`${label} md:col-span-2`}>
          File (PDF, Word, Excel, PowerPoint, Outlook, image, text · max 50 MB)
          <input ref={input} type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
        </label>
        <label className={`${label} md:col-span-2`}>Title<input value={meta.title} onChange={set("title")} className={field} placeholder={file?.name ?? "e.g. Statement of defence"} /></label>
        <label className={label}>
          Category
          <select value={meta.category} onChange={set("category")} className={field}>{Object.entries(DOC_CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className={label}>
          Classification
          <select value={meta.classification} onChange={set("classification")} className={field}>{Object.entries(DOC_CLASS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className={label}>Author<input value={meta.author} onChange={set("author")} className={field} placeholder="e.g. External counsel" /></label>
        <label className={label}>Source<input value={meta.source} onChange={set("source")} className={field} placeholder="e.g. Court registry, counterparty" /></label>
        <label className={label}>Received on<input type="date" value={meta.receivedDate} onChange={set("receivedDate")} className={field} /></label>
        <label className={label}>
          Proceeding
          <select value={meta.proceedingId} onChange={set("proceedingId")} className={field}>
            <option value="">—</option>
            {proceedings.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label className={`${label} md:col-span-2`}>Note<input value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={!file} onClick={go}>{step ?? "Upload document"}</Button>
        {error && <span role="alert" className="text-sm text-red-700">{error}</span>}
      </div>
    </fieldset>
  );
}

export function NewVersion({ matterId, documentId }: { matterId: string; documentId: string }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const { step, error, upload } = useUpload(matterId);
  if (!open) return <button type="button" className="text-xs underline" onClick={() => setOpen(true)}>New version</button>;
  return (
    <fieldset disabled={!!step} className="mt-2 flex flex-wrap items-end gap-2 rounded-md border bg-muted/30 p-2">
      <input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
      <input value={note} onChange={(e) => setNote(e.target.value)} className="rounded-md border bg-background px-2 py-1 text-sm" placeholder="What changed" />
      <Button
        type="button"
        size="sm"
        disabled={!file}
        onClick={async () => {
          if (!file) return;
          const done = await upload(file, (path, sha) => finalizeUpload({ matterId, documentId, path, filename: file.name, clientSha256: sha, note }));
          if (done) setOpen(false);
        }}
      >
        {step ?? "Add version"}
      </Button>
      <button type="button" className="text-xs underline" onClick={() => setOpen(false)}>Cancel</button>
      <span className="basis-full text-xs text-muted-foreground">The previous versions stay as they are.</span>
      {error && <span role="alert" className="basis-full text-sm text-red-700">{error}</span>}
    </fieldset>
  );
}

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; error?: string; match?: boolean }>, okText?: (r: { match?: boolean }) => string) => {
    setMsg(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setMsg(r.error ?? "Could not do it.");
      else {
        if (okText) setMsg(okText(r));
        router.refresh();
      }
    });
  };
  return { pending, msg, run };
}

export function VerifyIntegrity({ versionId, matterId }: { versionId: string; matterId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" disabled={pending} className="text-xs underline" onClick={() => run(() => verifyIntegrity(versionId, matterId), (r) => (r.match ? "✓ Matches its fingerprint" : "✗ DOES NOT MATCH — recorded"))}>
        {pending ? "Checking…" : "Verify integrity"}
      </button>
      {msg && <span className={`text-xs ${msg.startsWith("✓") ? "text-green-800" : "font-semibold text-red-800"}`}>{msg}</span>}
    </span>
  );
}

export function DisposeButton({ documentId, matterId }: { documentId: string; matterId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        disabled={pending}
        className="text-xs text-red-800 underline"
        onClick={() => {
          const r = window.prompt("Dispose of this document under the retention rules? The files are deleted; the record and fingerprints are kept. Give the reason:");
          if (r) run(() => disposeDocument(documentId, matterId, r));
        }}
      >
        Dispose
      </button>
      {msg && <span className="text-xs text-red-700">{msg}</span>}
    </span>
  );
}

export function HoldForm({ matterId, documents }: { matterId: string; documents: { id: string; label: string }[] }) {
  const [scope, setScope] = useState<"matter" | "docs">("matter");
  const [ids, setIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [custodian, setCustodian] = useState("");
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="radio" checked={scope === "matter"} onChange={() => setScope("matter")} /> Every document of this matter (now and future)</label>
        <label className="flex items-center gap-2"><input type="radio" checked={scope === "docs"} onChange={() => setScope("docs")} /> Chosen documents</label>
      </div>
      {scope === "docs" && (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {documents.map((d) => (
            <label key={d.id} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={ids.includes(d.id)} onChange={(e) => setIds((x) => (e.target.checked ? [...x, d.id] : x.filter((y) => y !== d.id)))} />
              {d.label}
            </label>
          ))}
          {documents.length === 0 && <span className="text-sm text-muted-foreground">No document yet.</span>}
        </div>
      )}
      <div className="grid gap-2 md:grid-cols-2">
        <label className={label}>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} className={field} placeholder="e.g. Litigation reasonably anticipated" /></label>
        <label className={label}>Custodian<input value={custodian} onChange={(e) => setCustodian(e.target.value)} className={field} placeholder="e.g. Legal Department / named person" /></label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" onClick={() => run(() => placeHold(matterId, { documentIds: scope === "matter" ? null : ids, reason, custodian }), () => "Hold placed.")}>Place legal hold</Button>
        {msg && <span className="text-sm text-muted-foreground">{msg}</span>}
      </div>
    </fieldset>
  );
}

export function ReleaseHold({ holdId, matterId }: { holdId: string; matterId: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" disabled={pending} className="text-xs underline" onClick={() => { const r = window.prompt("Release this legal hold — reason (recorded):"); if (r) run(() => releaseHold(holdId, matterId, r)); }}>
        Release
      </button>
      {msg && <span className="text-xs text-red-700">{msg}</span>}
    </span>
  );
}
