import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getDeclaration, listMembers } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { ETHICS_KIND_LABEL, ETHICS_STATUS_LABEL, ETHICS_STATUS_TONE } from "@/lib/compliance/completion";
import { Card, fmtDate, fmtDateTime } from "../../_components/ui";
import { EthicsReview } from "../../_components/completion-forms";

/** One declaration: restricted to its declarant and the ethics reviewers. */
export default async function DeclarationWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmp(`/compliance/ethics/${id}`);
  const d = level(access, "ethics.review") !== "none" ? await getDeclaration(id) : null;
  if (!d) {
    await cmpLog("access_denied", "cmp_ethics_declarations", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/ethics/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_ethics_declarations", d.id, d.ref, "Opened the declaration");
  const lead = level(access, "ethics.review") === "all";
  const canDecide = (lead || d.reviewer_id === access.userId) && d.declarant_id !== access.userId;
  let reviewers: { id: string; name: string }[] = [];
  if (lead) {
    const supabase = createClient();
    const members = await listMembers();
    const levels = await Promise.all(members.map((m) => supabase.rpc("cmp_level_of", { p_profile: m.id, cap: "ethics.review" })));
    reviewers = members.filter((m, i) => levels[i].data && levels[i].data !== "none" && m.id !== d.declarant_id).map((m) => ({ id: m.id, name: m.name }));
  }
  const money = d.value_amount != null && d.value_currency ? `${new Intl.NumberFormat("en-GB").format(d.value_amount)} ${d.value_currency}` : "—";
  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div>
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{d.ref}</span> · {ETHICS_KIND_LABEL[d.kind]} · confidential</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{d.title}</h1>
            <p className="mt-1 text-sm text-slate-300">Declared by {d.declarant_name} on {fmtDateTime(d.created_at)}</p>
          </div>
          <span className={`rounded-full border px-2 py-0.5 text-xs ${ETHICS_STATUS_TONE[d.status]}`}>{ETHICS_STATUS_LABEL[d.status]}</span>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-4">
          <div><dt className="text-xs text-muted-foreground">Other party</dt><dd className="font-semibold">{d.counterparty ?? "—"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Date</dt><dd className="font-semibold">{fmtDate(d.occurred_on)}{d.period_label ? ` · ${d.period_label}` : ""}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Value</dt><dd className="font-semibold">{money}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Reviewer</dt><dd className="font-semibold">{d.reviewer_name ?? "not assigned"}</dd></div>
        </dl>
      </header>
      <Card title="Declaration"><p className="whitespace-pre-wrap text-sm">{d.details}</p></Card>
      {(d.decision_note || d.mitigation) && (
        <Card title="Decision">
          {d.decided_at && <p className="text-xs text-muted-foreground">{d.decided_by_name}, {fmtDateTime(d.decided_at)}</p>}
          {d.mitigation && <p className="mt-1 text-sm"><strong>Mitigation:</strong> {d.mitigation}{d.review_date ? ` — next review ${fmtDate(d.review_date)}` : ""}</p>}
          {d.decision_note && <p className="mt-1 whitespace-pre-wrap text-sm">{d.decision_note}</p>}
        </Card>
      )}
      {(canDecide || lead) && !["approved", "rejected", "withdrawn"].includes(d.status) && (
        <Card title="Review">
          <EthicsReview id={d.id} status={d.status} canAssign={lead} canDecide={canDecide} reviewers={reviewers} />
        </Card>
      )}
    </div>
  );
}
