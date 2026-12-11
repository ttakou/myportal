import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getSettings, listAckCampaigns, listDeclarations } from "@/lib/compliance/data";
import { ACK_KIND_LABEL, CAMPAIGN_STATUS_LABEL, ETHICS_KIND_LABEL, ETHICS_STATUS_LABEL, ETHICS_STATUS_TONE } from "@/lib/compliance/completion";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate, today as todayIn } from "../_components/ui";
import { AckCampaignForm, AckCampaignSteps } from "../_components/completion-forms";

/** Ethics & integrity (CMP-ETH): restricted declarations for reviewers; acknowledgement campaigns. */
export default async function Ethics() {
  const access = await requireCmp("/compliance/ethics");
  const review = level(access, "ethics.review");
  const manage = level(access, "ethics.manage");
  if (review === "none" && manage === "none") {
    await cmpLog("access_denied", "page", null, null, "/compliance/ethics");
    notFound();
  }
  const [decls, campaigns, settings] = await Promise.all([
    review !== "none" ? listDeclarations() : Promise.resolve([]),
    manage !== "none" ? listAckCampaigns() : Promise.resolve([]),
    getSettings(),
  ]);
  await cmpLog("view", "cmp_ethics_declarations", null, null, "Opened ethics & integrity");
  const today = todayIn();
  const others = decls.filter((d) => d.declarant_id !== access.userId);
  const open = others.filter((d) => ["submitted", "under_review"].includes(d.status));
  const reviewsDue = others.filter((d) => d.status === "mitigated" && d.review_date && d.review_date <= today);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Ethics &amp; integrity</h1>
        <p className="text-sm text-muted-foreground">Conflict-of-interest, gift and hospitality declarations reach only the ethics reviewers; they never appear in department views, dashboards, exports or the general audit trail. Staff declare from <Link href="/account/declarations" className="underline">My declarations</Link>.</p>
      </div>
      {review !== "none" && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Awaiting decision" value={open.length} note={`decision target ${settings.ethicsReviewDays} days`} tone={alertTone(open.length, "watch")} />
            <StatTile label="Mitigation reviews due" value={reviewsDue.length} note="periodic review date reached" tone={alertTone(reviewsDue.length, "warn")} />
            <StatTile label="With conditions" value={others.filter((d) => d.status === "mitigated").length} note="approved with mitigation" tone="info" />
            <StatTile label="Declarations" value={others.length} note={review === "all" ? "all declarations" : "assigned to me"} tone="info" />
          </div>
          <Card title="Declarations">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1.5 font-medium">Declaration</th><th scope="col" className="py-1.5 font-medium">Declarant</th><th scope="col" className="py-1.5 font-medium">Submitted</th><th scope="col" className="py-1.5 font-medium">Status</th><th scope="col" className="py-1.5 font-medium">Reviewer</th></tr></thead>
                <tbody className="divide-y">
                  {others.map((d) => (
                    <tr key={d.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                      <td className="py-2"><Link href={`/compliance/ethics/${d.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{d.ref} · {ETHICS_KIND_LABEL[d.kind]}</Link></td>
                      <td className="py-2 text-xs">{d.declarant_name}</td>
                      <td className="py-2 text-xs">{fmtDate(d.created_at)}</td>
                      <td className="py-2 text-xs"><span className={`rounded-full border px-2 py-0.5 ${ETHICS_STATUS_TONE[d.status]}`}>{ETHICS_STATUS_LABEL[d.status]}</span>{d.status === "mitigated" && d.review_date && <span className="block text-muted-foreground">review {fmtDate(d.review_date)}</span>}</td>
                      <td className="py-2 text-xs">{d.reviewer_name ?? "—"}</td>
                    </tr>
                  ))}
                  {others.length === 0 && <tr><td colSpan={5} className="py-4 text-muted-foreground">None.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Titles and details open only in the declaration itself.</p>
          </Card>
        </>
      )}
      {manage !== "none" && (
        <>
          <Card title={`Policy acknowledgement & training campaigns · ${campaigns.length}`}>
            <ul className="divide-y text-sm">
              {campaigns.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="font-medium">{c.ref} · {c.title}</span>
                    <span className="block text-xs text-muted-foreground">{ACK_KIND_LABEL[c.kind]} · {CAMPAIGN_STATUS_LABEL[c.status]} · due {fmtDate(c.due_date)} · {c.departments.length ? c.departments.join(", ") : "all staff"}{c.total ? ` · ${c.done}/${c.total} acknowledged (${Math.round((c.done / c.total) * 100)}%)` : ""}</span>
                  </span>
                  <AckCampaignSteps id={c.id} status={c.status} />
                </li>
              ))}
              {campaigns.length === 0 && <li className="py-2 text-muted-foreground">None yet.</li>}
            </ul>
          </Card>
          <Card title="New campaign"><AckCampaignForm departments={settings.departments} /></Card>
        </>
      )}
    </div>
  );
}
