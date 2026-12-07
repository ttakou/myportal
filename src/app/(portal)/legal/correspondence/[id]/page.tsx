import Link from "next/link";
import { notFound } from "next/navigation";
import { legalLog, requireLegal } from "@/lib/legal/access";
import { getLetter, listFiles, listLegalMembers } from "@/lib/legal/data";
import { createClient } from "@/lib/supabase/server";
import { CHANNEL_LABEL, LETTER_STATUS_LABEL, letterWaiting, replyState, REPLY_STATE_TONE } from "@/lib/legal/registers";
import { Card, ConfidentialityTag, fmtDate, fmtDateTime } from "../../_components/ui";
import { FileList } from "../../_components/file-list";
import { FileUpload } from "../../_components/file-forms";
import { LetterActions, LetterForm } from "../../_components/register-forms";

/** One letter in the register: details, scanned copy, replies, follow-up. */
export default async function LetterRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireLegal(`/legal/correspondence/${id}`);
  const l = await getLetter(id);
  if (!l) {
    await legalLog("access_denied", "legal_correspondence", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/legal/correspondence/${id}`);
    notFound();
  }
  await legalLog("view", "legal_correspondence", l.id, l.ref, "Opened the letter");
  const supabase = createClient();
  const [{ data: editable }, files, members] = await Promise.all([supabase.rpc("legal_corr_editable", { p_id: l.id }), listFiles("correspondence", [l.id]), listLegalMembers()]);
  const canEdit = !!editable;
  const people = members.map((m) => ({ id: m.id, name: m.name }));
  const today = new Date().toISOString().slice(0, 10);
  const rs = replyState(l.response_due, letterWaiting(l.status), today);

  return (
    <div className="space-y-4">
      <Link href="/legal/correspondence" className="text-sm text-muted-foreground hover:underline">← Correspondence</Link>
      <header className="space-y-2 rounded-lg border bg-card p-4">
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{l.ref}</span> · {l.direction === "incoming" ? "Incoming" : "Outgoing"} · {CHANNEL_LABEL[l.channel]} <ConfidentialityTag value={l.confidentiality} />
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{l.subject}</h1>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>{l.direction === "incoming" ? "From" : "To"} <strong className="text-foreground">{l.correspondent}</strong></span>
          {l.letter_date && <span>Dated {fmtDate(l.letter_date)}</span>}
          <span>{l.direction === "incoming" ? "Received" : "Sent"} {fmtDate(l.logged_on)}</span>
          {l.their_ref && <span>Their ref {l.their_ref}</span>}
          <span className={REPLY_STATE_TONE[rs]}>Reply {l.response_due ? `due ${fmtDate(l.response_due)}` : "date not set"}{rs === "overdue" ? " — overdue" : ""}</span>
          <span>Status <strong className="text-foreground">{LETTER_STATUS_LABEL[l.status]}</strong>{l.responded_on ? ` ${fmtDate(l.responded_on)}` : ""}</span>
          <span>Handled by <strong className="text-foreground">{l.handled_by_name ?? "nobody yet"}</strong></span>
        </p>
        {l.summary && <p className="whitespace-pre-wrap text-sm">{l.summary}</p>}
        <p className="flex flex-wrap gap-x-4 text-sm">
          {l.matter_id && <Link href={`/legal/matters/${l.matter_id}`} className="underline">Case {l.matter_ref}</Link>}
          {l.claim_id && <Link href={`/legal/claims/${l.claim_id}`} className="underline">Claim {l.claim_ref}</Link>}
          {l.reply_to_id && <Link href={`/legal/correspondence/${l.reply_to_id}`} className="underline">Answers {l.reply_to_ref}</Link>}
        </p>
        {l.direction === "outgoing" && (
          <p className="text-sm text-muted-foreground">Delivery: {l.proof_of_delivery ?? "no proof recorded"}{l.delivered_on ? ` · delivered ${fmtDate(l.delivered_on)}` : ""}</p>
        )}
      </header>

      <Card title={`Scanned copy & attachments · ${files.length}`}>
        <FileList files={files} />
        {files.length === 0 && <p className="text-sm text-muted-foreground">No file yet.</p>}
        {canEdit && <div className="mt-3"><FileUpload container="correspondence" id={l.id} label="Attach the scan / sent copy" /></div>}
      </Card>

      <Card title={`Replies · ${l.replies.length}`}>
        <ul className="mb-3 divide-y text-sm">
          {l.replies.map((r) => (
            <li key={r.id} className="flex flex-wrap justify-between gap-2 py-1.5">
              <Link href={`/legal/correspondence/${r.id}`} className="hover:underline">{r.ref} · {r.direction === "incoming" ? "from" : "to"} {r.correspondent} — {r.subject}</Link>
              <span className="text-xs text-muted-foreground">{fmtDate(r.logged_on)}{r.proof_of_delivery ? ` · ${r.proof_of_delivery}` : ""}</span>
            </li>
          ))}
          {l.replies.length === 0 && <li className="py-1.5 text-muted-foreground">No reply registered.</li>}
        </ul>
        {canEdit && (
          <details open={letterWaiting(l.status)}>
            <summary className="cursor-pointer text-sm underline">Register the reply</summary>
            <div className="mt-3">
              <LetterForm people={people} me={access.userId} replyTo={{ id: l.id, ref: l.ref, correspondent: l.correspondent, direction: l.direction, subject: l.subject }} link={l.matter_id ? { matterId: l.matter_id, label: l.matter_ref ?? "the case" } : l.claim_id ? { claimId: l.claim_id, label: l.claim_ref ?? "the claim" } : undefined} />
            </div>
          </details>
        )}
      </Card>

      {canEdit && (
        <Card title="Follow-up">
          <LetterActions id={l.id} status={l.status} people={people} handledBy={l.handled_by} direction={l.direction} />
        </Card>
      )}
      <p className="text-xs text-muted-foreground">Registered by {l.created_by_name}, {fmtDateTime(l.created_at)} · every change is in the MyLegal audit trail.</p>
    </div>
  );
}
