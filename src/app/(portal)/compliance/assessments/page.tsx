import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getSettings, listAsmCampaigns, listAsmTemplates, listGrcEngagements, listMembers } from "@/lib/compliance/data";
import { CAMPAIGN_STATUS_LABEL, campaignProgress, RESPONSE_STATUS_LABEL, RESPONSE_STATUS_TONE } from "@/lib/compliance/completion";
import { StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate } from "../_components/ui";
import { AsmCampaignForm, AsmTemplateForm } from "../_components/completion-forms";

/** Compliance assessments (CMP-ASM): templates, campaigns, self-assessments, review and certification. */
export default async function Assessments() {
  const access = await requireCmp("/compliance/assessments");
  const caps = ["asm.view", "asm.manage", "asm.review", "asm.certify"] as const;
  if (caps.every((c) => level(access, c) === "none")) {
    await cmpLog("access_denied", "page", null, null, "/compliance/assessments");
    notFound();
  }
  const manage = level(access, "asm.manage") !== "none";
  const [templates, campaigns, settings, members, engagements] = await Promise.all([
    listAsmTemplates(),
    listAsmCampaigns(),
    getSettings(),
    manage ? listMembers() : Promise.resolve([]),
    manage ? listGrcEngagements() : Promise.resolve([]),
  ]);
  await cmpLog("view", "cmp_asm_campaigns", null, null, "Opened assessments");
  const responses = campaigns.flatMap((c) => c.responses.map((r) => ({ ...r, campaign: c })));
  const p = campaignProgress(responses);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Compliance assessments</h1>
        <p className="text-sm text-muted-foreground">Departments assess themselves against a fixed questionnaire; a second-line reviewer confirms each answer or records a gap (gaps become follow-up non-compliance); department management then signs a certification. Self-assessment completion is shown separately from independent review.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Self-assessments" value={p.total} note={`${campaigns.filter((c) => c.status === "open").length} open campaign(s)`} tone="info" />
        <StatTile label="Self-assessed" value={p.selfAssessed} note={`of ${p.total} (completion)`} tone="info" />
        <StatTile label="Reviewed (second line)" value={p.reviewed} note={`of ${p.total} (verification)`} tone={p.total && p.reviewed === p.total ? "good" : "info"} />
        <StatTile label="Certified" value={p.certified} note="management certifications" tone={p.total && p.certified === p.total ? "good" : "info"} />
      </div>
      <Card title={`Campaigns · ${campaigns.length}`}>
        <ul className="divide-y text-sm">
          {campaigns.map((c) => {
            const cp = campaignProgress(c.responses);
            return (
              <li key={c.id} className="relative py-2 hover:bg-muted/40">
                <Link href={`/compliance/assessments/campaigns/${c.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{c.ref} · {c.title}</Link>
                <span className="block text-xs text-muted-foreground">{c.period_label} · {CAMPAIGN_STATUS_LABEL[c.status]} · due {fmtDate(c.due_date)} · {cp.selfAssessed}/{cp.total} self-assessed · {cp.reviewed} reviewed · {cp.certified} certified{c.grc_ref ? ` · MyGRC ${c.grc_ref}` : ""}</span>
              </li>
            );
          })}
          {campaigns.length === 0 && <li className="py-2 text-muted-foreground">None you can see.</li>}
        </ul>
      </Card>
      {responses.length > 0 && (
        <Card title="Department self-assessments">
          <ul className="divide-y text-sm">
            {responses.map((r) => (
              <li key={r.id} className="relative flex flex-wrap items-center justify-between gap-2 py-2 hover:bg-muted/40">
                <Link href={`/compliance/assessments/responses/${r.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{r.department} · {r.campaign.title}</Link>
                <span className={`rounded-full border px-2 py-0.5 text-xs ${RESPONSE_STATUS_TONE[r.status]}`}>{RESPONSE_STATUS_LABEL[r.status]}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {manage && (
        <>
          <Card title={`Templates · ${templates.length}`}>
            <ul className="divide-y text-sm">
              {templates.map((t) => (
                <li key={t.id} className="relative py-2 hover:bg-muted/40">
                  <Link href={`/compliance/assessments/templates/${t.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{t.ref} · {t.title}</Link>
                  <span className="block text-xs text-muted-foreground">{t.status} · {t.questions} question{t.questions === 1 ? "" : "s"}</span>
                </li>
              ))}
              {templates.length === 0 && <li className="py-2 text-muted-foreground">None.</li>}
            </ul>
            <div className="mt-3"><AsmTemplateForm /></div>
          </Card>
          {templates.some((t) => t.status === "active") && (
            <Card title="Plan a campaign">
              <AsmCampaignForm templates={templates.filter((t) => t.status === "active").map((t) => ({ id: t.id, label: `${t.ref} · ${t.title}` }))} departments={settings.departments} reviewers={members.map((m) => ({ id: m.id, name: m.name }))} engagements={engagements} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
