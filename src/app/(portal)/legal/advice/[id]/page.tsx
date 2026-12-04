import Link from "next/link";
import { notFound } from "next/navigation";
import { legalLog, level, requireLegal } from "@/lib/legal/access";
import { getAdvice, listFiles, listLegalMembers } from "@/lib/legal/data";
import { FileList } from "../../_components/file-list";
import { FileUpload } from "../../_components/file-forms";
import { createClient } from "@/lib/supabase/server";
import { ADVICE_CATEGORY_LABEL, ADVICE_STATUS_LABEL, slaState, URGENCY_LABEL } from "@/lib/legal/advice";
import { Card, ConfidentialityTag, fmtDate, fmtDateTime } from "../../_components/ui";
import { LinkMatter, MessageForm, OpinionEditor, ReleaseButton, RequesterClose, TriagePanel } from "../../_components/advice-forms";

/** ADV-01..03: one request. The requester sees questions, replies and the approved answer only. */
export default async function AdviceRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireLegal(`/legal/advice/${id}`);
  const r = await getAdvice(id);
  if (!r) {
    await legalLog("access_denied", "legal_advice_requests", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/legal/advice/${id}`);
    notFound();
  }
  await legalLog("view", "legal_advice_requests", r.id, r.ref, "Opened the request");
  const supabase = createClient();
  const { data: isHandler } = await supabase.rpc("legal_advice_handler", { p_request: r.id });
  const handler = !!isHandler;
  const requester = r.requester_id === access.userId;
  const canApprove = level(access, "advice.approve") !== "none";
  const [members, files] = await Promise.all([handler ? listLegalMembers() : Promise.resolve([]), listFiles("advice", [r.id])]);
  const handlers = members.filter((m) => m.roles.some((x) => ["owner", "legal_manager", "legal_officer"].includes(x)));
  const today = new Date().toISOString().slice(0, 10);
  const open = !["delivered", "closed", "withdrawn"].includes(r.status);
  const draft = r.opinions.find((o) => o.status === "draft");
  const released = r.opinions.filter((o) => o.status === "approved");
  const sla = slaState(r, today);

  return (
    <div className="space-y-4">
      <Link href="/legal/advice" className="text-sm text-muted-foreground hover:underline">← Legal requests</Link>
      <header className="space-y-2 rounded-lg border bg-card p-4">
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{r.ref}</span> · {ADVICE_CATEGORY_LABEL[r.category]} · urgency {URGENCY_LABEL[r.urgency]} {handler && <ConfidentialityTag value={r.confidentiality} />}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{r.title}</h1>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>Requested by <strong className="text-foreground">{r.requester_name}</strong>{r.department ? ` (${r.department})` : ""} on {fmtDate(r.created_at)}</span>
          <span>{r.assignee_name ? <>Handled by <strong className="text-foreground">{r.assignee_name}</strong> (acknowledged {fmtDate(r.acknowledged_at)})</> : "Not yet acknowledged"}</span>
          <span className={sla === "late" ? "font-semibold text-red-800" : ""}>Target {fmtDate(r.target_date)}{sla === "late" ? " — past target" : ""}</span>
          <span>Status: <strong className="text-foreground">{ADVICE_STATUS_LABEL[r.status]}</strong></span>
        </p>
        <p className="text-sm"><span className="text-muted-foreground">Needed:</span> {r.requested_outcome}</p>
        {r.details && <p className="whitespace-pre-wrap text-sm">{r.details}</p>}
        {(r.contract_ref || r.contract_version) && <p className="text-sm text-muted-foreground">Contract {r.contract_ref ?? "—"} · version {r.contract_version ?? "—"}</p>}
        {r.matter_id && handler && <p className="text-sm"><Link href={`/legal/matters/${r.matter_id}`} className="underline">Linked matter</Link></p>}
      </header>

      {handler && open && (
        <Card title={r.assignee_id ? "Handling" : "Acknowledge and assign"}>
          <TriagePanel id={r.id} handlers={handlers} current={{ assigneeId: r.assignee_id, confidentiality: r.confidentiality, urgency: r.urgency, targetDate: r.target_date, status: r.status }} />
        </Card>
      )}

      {released.length > 0 && (
        <Card title="Legal's answer">
          {released.map((o) => (
            <div key={o.id} className="mb-3 rounded-md border border-green-300 bg-green-50 p-3 text-sm last:mb-0">
              <p className="whitespace-pre-wrap">{o.body}</p>
              <p className="mt-2 text-xs text-muted-foreground">Version {o.version} · prepared by {o.prepared_by_name} · approved by {o.approved_by_name} on {fmtDateTime(o.approved_at!)}</p>
            </div>
          ))}
        </Card>
      )}

      <Card title={`Attachments · ${files.length}`}>
        <FileList files={files} shareFor={handler ? r.id : undefined} />
        {files.length === 0 && <p className="text-sm text-muted-foreground">No attachment.</p>}
        {open && (handler || requester) && (
          <div className="mt-3">
            <FileUpload container="advice" id={r.id} label={handler ? "Attach (kept Legal-only until shared)" : "Attach a document"} />
          </div>
        )}
      </Card>

      <Card title="Conversation">
        <ol className="mb-3 space-y-2 text-sm">
          {r.messages.map((m) => (
            <li key={m.id} className={`rounded-md border p-2 ${m.kind === "note" ? "border-dashed bg-muted/40" : m.kind === "question" ? "bg-amber-50" : ""}`}>
              <p className="text-xs text-muted-foreground">{fmtDateTime(m.created_at)} · {m.author_name} · {m.kind === "question" ? "Question from Legal" : m.kind === "reply" ? "Reply" : "Internal note (Legal only)"}</p>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
          {r.messages.length === 0 && <li className="text-muted-foreground">No message yet.</li>}
        </ol>
        {open && (handler ? <MessageForm id={r.id} kinds={["question", "note"]} /> : requester ? <MessageForm id={r.id} kinds={["reply"]} /> : null)}
      </Card>

      {handler && (
        <Card title="Opinion (drafts are never shown to the requester)">
          {draft ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">Draft v{draft.version} by {draft.prepared_by_name}, {fmtDateTime(draft.created_at)}</p>
              <OpinionEditor id={r.id} draft={{ id: draft.id, body: draft.body }} />
              {canApprove && draft.prepared_by !== access.userId ? (
                <ReleaseButton id={r.id} opinionId={draft.id} />
              ) : (
                <p className="text-xs text-muted-foreground">{draft.prepared_by === access.userId ? "You wrote this draft: another authorised reviewer approves and releases it." : "Release needs Legal approval authority."}</p>
              )}
            </div>
          ) : (
            open && <OpinionEditor id={r.id} />
          )}
          {r.opinions.length > 0 && !open && !draft && <p className="text-xs text-muted-foreground">Answer released.</p>}
          <div className="mt-4"><LinkMatter id={r.id} /></div>
        </Card>
      )}

      {requester && ["submitted", "in_progress", "clarification", "delivered"].includes(r.status) && (
        <Card title={r.status === "delivered" ? "Close your request" : "Withdraw"}>
          <RequesterClose id={r.id} delivered={r.status === "delivered"} />
        </Card>
      )}
      {r.status === "closed" && r.satisfaction != null && (
        <p className="text-sm text-muted-foreground">Closed {fmtDate(r.closed_at)} · satisfaction {r.satisfaction}/5{r.feedback ? ` — ${r.feedback}` : ""}</p>
      )}
    </div>
  );
}
