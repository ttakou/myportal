import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCachedUser } from "@/lib/auth";
import { listDeclarations, listMyAcknowledgements } from "@/lib/compliance/data";
import { ACK_KIND_LABEL, ETHICS_KIND_LABEL, ETHICS_STATUS_LABEL, ETHICS_STATUS_TONE } from "@/lib/compliance/completion";
import { AcknowledgeButton, DeclarationForm, WithdrawDeclaration } from "../../compliance/_components/completion-forms";

export const metadata: Metadata = { title: "My declarations", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const fmt = (d: string | null) => (d ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: d.length === 10 ? "UTC" : "Africa/Douala" }) : "—");

/**
 * Ethics self-service (CMP-ETH): anyone declares conflicts of interest, gifts
 * and hospitality, and acknowledges policies. Only the declarant and the
 * ethics reviewers can read a declaration.
 */
export default async function MyDeclarations() {
  const user = await getCachedUser();
  if (!user) redirect("/login");
  const [mine, acks] = await Promise.all([listDeclarations({ mineOnly: user.id }), listMyAcknowledgements(user.id)]);
  const pending = acks.filter((a) => !a.acknowledged_at && a.campaign?.status === "open");
  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">My declarations</h1>
        <p className="text-muted-foreground">Declare a conflict of interest, a gift or hospitality given or received, or an outside activity, and acknowledge company policies. Your declarations are confidential: only you and the ethics reviewers can read them.</p>
      </div>

      {pending.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">To acknowledge · {pending.length}</h2>
          <ul className="space-y-3">
            {pending.map((a) => (
              <li key={a.id} className="rounded-lg border bg-card p-4">
                <p className="font-medium">{a.campaign.title}</p>
                <p className="text-xs text-muted-foreground">{ACK_KIND_LABEL[a.campaign.kind]} · due {fmt(a.campaign.due_date)}</p>
                <p className="my-2 whitespace-pre-wrap text-sm">{a.campaign.statement}</p>
                <AcknowledgeButton id={a.id} training={a.campaign.kind === "training"} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">New declaration</h2>
        <div className="rounded-lg border bg-card p-4"><DeclarationForm /></div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">My declarations · {mine.length}</h2>
        <ul className="divide-y rounded-lg border bg-card">
          {mine.map((d) => (
            <li key={d.id} className="space-y-1 p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="font-medium">{d.ref} · {d.title}</p>
                <span className={`rounded-full border px-2 py-0.5 text-xs ${ETHICS_STATUS_TONE[d.status]}`}>{ETHICS_STATUS_LABEL[d.status]}</span>
              </div>
              <p className="text-xs text-muted-foreground">{ETHICS_KIND_LABEL[d.kind]} · {fmt(d.created_at)}{d.counterparty ? ` · ${d.counterparty}` : ""}</p>
              {d.mitigation && <p className="text-xs"><strong>Conditions:</strong> {d.mitigation}{d.review_date ? ` (review ${fmt(d.review_date)})` : ""}</p>}
              {d.decision_note && <p className="text-xs"><strong>Reviewer:</strong> {d.decision_note}</p>}
              {d.status === "submitted" && <WithdrawDeclaration id={d.id} />}
            </li>
          ))}
          {mine.length === 0 && <li className="p-4 text-sm text-muted-foreground">None.</li>}
        </ul>
      </section>

      {acks.filter((a) => a.acknowledged_at).length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Acknowledged</h2>
          <ul className="text-sm">{acks.filter((a) => a.acknowledged_at).map((a) => <li key={a.id}>{a.campaign.title} — {fmt(a.acknowledged_at)}{a.training_on ? ` (training ${fmt(a.training_on)})` : ""}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
