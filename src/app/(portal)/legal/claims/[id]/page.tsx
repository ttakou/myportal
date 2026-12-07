import Link from "next/link";
import { notFound } from "next/navigation";
import { legalLog, level, requireLegal } from "@/lib/legal/access";
import { getClaim, getSettings, listFiles, listLegalMembers, listLetters } from "@/lib/legal/data";
import { createClient } from "@/lib/supabase/server";
import { money } from "@/lib/legal/finance";
import { CLAIM_EVENT_LABEL, CLAIM_KIND_LABEL, CLAIM_STATUS_LABEL, claimWaiting, LETTER_STATUS_LABEL, replyState, REPLY_STATE_TONE } from "@/lib/legal/registers";
import { Card, ConfidentialityTag, fmtDate, fmtDateTime, RiskBadge } from "../../_components/ui";
import { FileList } from "../../_components/file-list";
import { FileUpload } from "../../_components/file-forms";
import { ClaimEventForm, ClaimStatusForm, EscalateForm, LessonForm, LetterForm } from "../../_components/register-forms";

/** One pre-litigation claim: what is claimed, the negotiation log, letters, files, and escalation to a case. */
export default async function ClaimRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireLegal(`/legal/claims/${id}`);
  const c = await getClaim(id);
  if (!c) {
    await legalLog("access_denied", "legal_claims", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/legal/claims/${id}`);
    notFound();
  }
  await legalLog("view", "legal_claims", c.id, c.ref, "Opened the claim");
  const supabase = createClient();
  const [{ data: editable }, settings, letters, files, members] = await Promise.all([
    supabase.rpc("legal_claim_editable", { p_claim: c.id }),
    getSettings(),
    listLetters({ claimId: c.id }),
    listFiles("claim", [c.id]),
    listLegalMembers(),
  ]);
  const canEdit = !!editable;
  const finished = ["settled", "rejected", "escalated", "closed", "withdrawn"].includes(c.status);
  const today = new Date().toISOString().slice(0, 10);
  const rs = replyState(c.response_due, claimWaiting(c.status), today);
  const people = members.map((m) => ({ id: m.id, name: m.name }));
  const canLesson = finished && (level(access, "matters.edit") !== "none" || level(access, "knowledge.manage") !== "none");

  return (
    <div className="space-y-4">
      <Link href="/legal/claims" className="text-sm text-muted-foreground hover:underline">← Claims &amp; demands</Link>
      <header className="space-y-2 rounded-lg border bg-card p-4">
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{c.ref}</span> · {c.direction === "received" ? "Received" : "Sent"} · {CLAIM_KIND_LABEL[c.kind]} <ConfidentialityTag value={c.confidentiality} /> <RiskBadge risk={c.risk_rating} />
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{c.title}</h1>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>{c.direction === "received" ? "From" : "To"} <strong className="text-foreground">{c.counterparty}</strong></span>
          <span>{c.direction === "received" ? "Received" : "Sent"} {fmtDate(c.received_on)}</span>
          <span>Amount {money(c.amount_claimed, c.currency)}</span>
          <span className={REPLY_STATE_TONE[rs]}>Reply due {fmtDate(c.response_due)}{rs === "overdue" ? " — overdue" : ""}</span>
          <span>Officer <strong className="text-foreground">{c.officer_name}</strong>{c.department ? ` · ${c.department}` : ""}</span>
          <span>Status <strong className="text-foreground">{CLAIM_STATUS_LABEL[c.status]}</strong>{c.closed_on ? ` (${fmtDate(c.closed_on)})` : ""}</span>
        </p>
        {c.summary && <p className="whitespace-pre-wrap text-sm">{c.summary}</p>}
        {c.outcome && <p className="text-sm"><span className="text-muted-foreground">Outcome:</span> {c.outcome}</p>}
        {c.matter_id && <p className="text-sm">Became the case <Link href={`/legal/matters/${c.matter_id}`} className="font-medium underline">{c.matter_ref ?? "open the matter"}</Link>.</p>}
      </header>

      {canEdit && !finished && (
        <Card title="Status">
          <ClaimStatusForm id={c.id} status={c.status} responseDue={c.response_due} />
        </Card>
      )}

      <Card title={`Negotiation log · ${c.events.length}`}>
        {canEdit && !finished && <div className="mb-4 rounded-md border p-3"><ClaimEventForm id={c.id} /></div>}
        <ol className="space-y-3 text-sm">
          {c.events.map((e) => (
            <li key={e.id} className="border-l-2 border-muted pl-3">
              <p className="text-xs text-muted-foreground">{fmtDate(e.event_date)} · {CLAIM_EVENT_LABEL[e.kind]} · {e.created_by_name}{e.amount != null ? ` · ${money(e.amount, e.currency)}` : ""}</p>
              <p className="whitespace-pre-wrap">{e.body}</p>
            </li>
          ))}
          {c.events.length === 0 && <li className="text-muted-foreground">Nothing logged yet.</li>}
        </ol>
      </Card>

      <Card title={`Correspondence · ${letters.length}`} actions={<Link href="/legal/correspondence" className="text-xs underline">Mail register</Link>}>
        <ul className="mb-3 divide-y text-sm">
          {letters.map((l) => (
            <li key={l.id} className="flex flex-wrap justify-between gap-2 py-1.5">
              <Link href={`/legal/correspondence/${l.id}`} className="hover:underline">{l.ref} · {l.direction === "incoming" ? "from" : "to"} {l.correspondent} — {l.subject}</Link>
              <span className="text-xs text-muted-foreground">{fmtDate(l.logged_on)} · {LETTER_STATUS_LABEL[l.status]}</span>
            </li>
          ))}
          {letters.length === 0 && <li className="py-1.5 text-muted-foreground">No letter registered on this claim.</li>}
        </ul>
        {canEdit && (
          <details>
            <summary className="cursor-pointer text-sm underline">Register a letter on this claim</summary>
            <div className="mt-3"><LetterForm people={people} me={access.userId} link={{ claimId: c.id, label: c.ref }} /></div>
          </details>
        )}
      </Card>

      <Card title={`Files · ${files.length}`}>
        <FileList files={files} />
        {files.length === 0 && <p className="text-sm text-muted-foreground">No file.</p>}
        {canEdit && <div className="mt-3"><FileUpload container="claim" id={c.id} label="Attach the letter, notice or evidence" /></div>}
      </Card>

      {canEdit && !finished && level(access, "matters.edit") !== "none" && (
        <Card title="It goes to court or arbitration">
          <p className="mb-2 text-xs text-muted-foreground">Opens a matter with the same officer, risk and confidentiality and the counterparty as a party. This claim is kept, marked &ldquo;became a case&rdquo;, and points to the matter.</p>
          <EscalateForm id={c.id} categories={settings.categories} direction={c.direction} />
        </Card>
      )}

      {canLesson && (
        <Card title="Lesson learned">
          <LessonForm categories={settings.categories} from={{ claimId: c.id, label: c.ref }} initial={{ title: c.title }} />
          <p className="mt-2 text-xs text-muted-foreground">Saved as a draft; a knowledge manager publishes it in <Link href="/legal/knowledge" className="underline">Knowledge</Link>.</p>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">Registered {fmtDateTime(c.created_at)} · every change is in the MyLegal audit trail.</p>
    </div>
  );
}
