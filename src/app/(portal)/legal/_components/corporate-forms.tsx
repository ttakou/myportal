"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { corporateStatus, saveCorporateRecord, saveEntity, saveLibraryItem, withdrawLibraryItem } from "../corporate-actions";

const field = "w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-70";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";
export const CORP_KIND_LABEL: Record<string, string> = {
  board_meeting: "Board meeting",
  general_meeting: "General meeting (AGM / EGM)",
  resolution: "Written resolution",
  statutory_filing: "Statutory filing",
  register_update: "Register update",
  statutes: "Statutes / articles",
  other: "Other",
};
export const LIB_KIND_LABEL: Record<string, string> = { law: "Law", regulation: "Regulation", template: "Template", policy: "Policy", guidance: "Guidance", precedent: "Precedent", other: "Other" };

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

function Fields({ v, setV, spec }: { v: Record<string, string>; setV: (x: Record<string, string>) => void; spec: [string, string, ("text" | "date" | "area" | Record<string, string>)?, boolean?][] }) {
  return (
    <div className="grid gap-2 md:grid-cols-3">
      {spec.map(([k, l, type = "text", wide]) => (
        <label key={k} className={`${label} ${wide || type === "area" ? "md:col-span-3" : ""}`}>
          {l}
          {typeof type === "object" ? (
            <select value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={field}>{Object.entries(type).map(([x, y]) => <option key={x} value={x}>{y}</option>)}</select>
          ) : type === "area" ? (
            <textarea rows={2} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={field} />
          ) : (
            <input type={type === "date" ? "date" : "text"} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={field} />
          )}
        </label>
      ))}
    </div>
  );
}

export function EntityForm({ initial, id }: { initial?: Record<string, string>; id?: string }) {
  const blank = { name: "", registration_no: "", jurisdiction: "", incorporated_on: "", registered_office: "", share_capital: "", notes: "" };
  const [v, setV] = useState<Record<string, string>>(initial ?? blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields v={v} setV={setV} spec={[["name", "Company name"], ["registration_no", "Trade register (RCCM) no."], ["jurisdiction", "Jurisdiction"], ["incorporated_on", "Incorporated on", "date"], ["registered_office", "Registered office"], ["share_capital", "Share capital"], ["notes", "Notes", "area"]]} />
      <div className="flex items-center gap-3"><Button type="button" size="sm" variant="outline" onClick={() => run(() => saveEntity(v, id), () => !id && setV(blank))}>{id ? "Save entity" : "Add entity"}</Button><Err e={msg} /></div>
    </fieldset>
  );
}

export function CorporateRecordForm({ entities, canRestricted }: { entities: { id: string; name: string }[]; canRestricted: boolean }) {
  const blank = { entity_id: entities[0]?.id ?? "", kind: "board_meeting", title: "", record_date: "", filing_due: "", summary: "", restricted: "false" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields
        v={v}
        setV={setV}
        spec={[
          ["entity_id", "Entity", Object.fromEntries(entities.map((e) => [e.id, e.name]))],
          ["kind", "Kind", CORP_KIND_LABEL],
          ["title", "Title"],
          ["record_date", "Meeting / record date", "date"],
          ["filing_due", "Filing due (if any)", "date"],
          ["summary", "Summary / decisions", "area"],
        ]}
      />
      {canRestricted && (
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.restricted === "true"} onChange={(e) => setV({ ...v, restricted: String(e.target.checked) })} /> Board-restricted (visible only to people allowed to see board-sensitive records)</label>
      )}
      <div className="flex items-center gap-3"><Button type="button" size="sm" variant="outline" onClick={() => run(() => saveCorporateRecord(v), () => setV(blank))}>Add record</Button><Err e={msg} /></div>
    </fieldset>
  );
}

export function CorporateStatus({ id, status }: { id: string; status: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      {status === "draft" && <button type="button" disabled={pending} className="underline" onClick={() => run(() => corporateStatus(id, "approved", {}))}>Mark approved / signed</button>}
      {["draft", "approved"].includes(status) && (
        <button
          type="button"
          disabled={pending}
          className="underline"
          onClick={() => {
            const d = window.prompt("Filed on (YYYY-MM-DD):", new Date().toISOString().slice(0, 10));
            if (!d) return;
            const r = window.prompt("Filing / receipt reference (optional):") ?? "";
            run(() => corporateStatus(id, "filed", { filed_on: d, filing_ref: r }));
          }}
        >
          Record filing
        </button>
      )}
      {status !== "cancelled" && status !== "filed" && <button type="button" disabled={pending} className="text-muted-foreground underline" onClick={() => confirm("Cancel this record?") && run(() => corporateStatus(id, "cancelled", {}))}>Cancel</button>}
      <Err e={msg} />
    </span>
  );
}

export function LibraryForm({ supersedes }: { supersedes?: { id: string; title: string; kind: string } }) {
  const blank = { kind: supersedes?.kind ?? "template", title: supersedes?.title ?? "", version_label: "", jurisdiction: "", source_ref: "", effective_date: "", tags: "", summary: "", supersedes_id: supersedes?.id ?? "" };
  const [v, setV] = useState<Record<string, string>>(blank);
  const { pending, msg, run } = useRun();
  return (
    <fieldset disabled={pending} className="space-y-2">
      <Fields
        v={v}
        setV={setV}
        spec={[["kind", "Kind", LIB_KIND_LABEL], ["title", "Title"], ["version_label", "Version (e.g. v2, 2026 edition)"], ["jurisdiction", "Jurisdiction"], ["source_ref", "Official reference (e.g. Law No. …, OHADA AUSCGIE art.)"], ["effective_date", "Effective date", "date"], ["tags", "Tags (comma-separated)"], ["summary", "Summary / when to use", "area"]]}
      />
      <div className="flex items-center gap-3"><Button type="button" size="sm" variant="outline" onClick={() => run(() => saveLibraryItem(v), () => setV(blank))}>{supersedes ? "Publish new version" : "Add to library"}</Button><Err e={msg} /></div>
      {supersedes && <p className="text-xs text-muted-foreground">The current version is kept and marked superseded.</p>}
    </fieldset>
  );
}

export function WithdrawLibrary({ id }: { id: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" disabled={pending} className="text-xs text-muted-foreground underline" onClick={() => confirm("Withdraw this item from use? It stays in the library as withdrawn.") && run(() => withdrawLibraryItem(id))}>Withdraw</button>
      <Err e={msg} />
    </span>
  );
}
