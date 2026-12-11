import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getAsmCampaign } from "@/lib/compliance/data";
import { CAMPAIGN_STATUS_LABEL, campaignProgress, RESPONSE_STATUS_LABEL, RESPONSE_STATUS_TONE } from "@/lib/compliance/completion";
import { Card, fmtDate, fmtDateTime } from "../../../_components/ui";
import { CampaignSteps } from "../../../_components/completion-forms";

/** One assessment campaign: departments, completion vs verification, certifications. */
export default async function CampaignWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmp(`/compliance/assessments/campaigns/${id}`);
  const c = await getAsmCampaign(id);
  if (!c) {
    await cmpLog("access_denied", "cmp_asm_campaigns", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/assessments/campaigns/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_asm_campaigns", c.id, c.ref, "Opened the campaign");
  const p = campaignProgress(c.responses);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs text-muted-foreground">{c.ref} · {c.template?.title ?? "template"} · {CAMPAIGN_STATUS_LABEL[c.status]}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{c.title}</h1>
          <p className="text-sm text-muted-foreground">{c.period_label} · opens {fmtDate(c.opens_on)} · due {fmtDate(c.due_date)}{c.reviewer_name ? ` · reviewer ${c.reviewer_name}` : ""}{c.grc_ref ? ` · independent audit MyGRC ${c.grc_ref}` : ""}</p>
        </div>
        {level(access, "asm.manage") !== "none" && <CampaignSteps id={c.id} status={c.status} />}
      </div>
      <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
        <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">Departments</p><p className="text-xl font-semibold">{c.departments.length}</p></div>
        <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">Self-assessed (completion)</p><p className="text-xl font-semibold">{p.selfAssessed}/{p.total}</p></div>
        <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">Reviewed (verification)</p><p className="text-xl font-semibold">{p.reviewed}/{p.total}</p></div>
        <div className="rounded-lg border bg-card p-3"><p className="text-xs text-muted-foreground">Certified</p><p className="text-xl font-semibold">{p.certified}/{p.total}</p></div>
      </div>
      <Card title="Departments">
        <ul className="divide-y text-sm">
          {c.responses.map((r) => (
            <li key={r.id} className="relative flex flex-wrap items-center justify-between gap-2 py-2 hover:bg-muted/40">
              <span>
                <Link href={`/compliance/assessments/responses/${r.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{r.department}</Link>
                <span className="block text-xs text-muted-foreground">{r.submitted_at ? `self-assessed ${fmtDateTime(r.submitted_at)}` : "not submitted"}{r.reviewed_at ? ` · reviewed by ${r.reviewed_by_name}` : ""}{r.certified_at ? ` · certified by ${r.certified_by_name}` : ""}</span>
              </span>
              <span className={`rounded-full border px-2 py-0.5 text-xs ${RESPONSE_STATUS_TONE[r.status]}`}>{RESPONSE_STATUS_LABEL[r.status]}</span>
            </li>
          ))}
          {c.responses.length === 0 && <li className="py-2 text-muted-foreground">{c.status === "planned" ? `Launch the campaign to send it to: ${c.departments.join(", ")}.` : "No department you can see."}</li>}
        </ul>
      </Card>
    </div>
  );
}
