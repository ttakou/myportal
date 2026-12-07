import Link from "next/link";
import { legalLog, level, requireLegalCap } from "@/lib/legal/access";
import { getSettings, listClaims, listLegalMembers } from "@/lib/legal/data";
import { CLAIM_KIND_LABEL, CLAIM_STATUS_LABEL, claimWaiting, replyState, REPLY_STATE_TONE } from "@/lib/legal/registers";
import { money } from "@/lib/legal/finance";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, ConfidentialityTag, fmtDate, RiskBadge } from "../_components/ui";
import { ClaimForm } from "../_components/register-forms";

/** Pre-litigation register: complaints, demand letters, formal notices and potential claims. */
export default async function Claims({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const sp = await searchParams;
  const access = await requireLegalCap("/legal/claims", "matters.view");
  const [claims, settings] = await Promise.all([listClaims(), getSettings()]);
  await legalLog("view", "legal_claims", null, null, "Opened the pre-litigation register");
  const canAdd = level(access, "matters.edit") !== "none";
  const canAssign = level(access, "matters.edit") === "all";
  const officers = canAdd ? (await listLegalMembers()).filter((m) => m.roles.some((r) => ["owner", "legal_manager", "legal_officer"].includes(r))) : [];
  const today = new Date().toISOString().slice(0, 10);
  const view = sp.view ?? "open";
  const q = (sp.q ?? "").trim().toLowerCase();
  const open = claims.filter((c) => !["settled", "rejected", "escalated", "closed", "withdrawn"].includes(c.status));
  const overdue = open.filter((c) => replyState(c.response_due, claimWaiting(c.status), today) === "overdue");
  const soon = open.filter((c) => replyState(c.response_due, claimWaiting(c.status), today) === "due_soon");
  const shown = (view === "open" ? open : view === "overdue" ? overdue : view === "received" ? claims.filter((c) => c.direction === "received") : view === "sent" ? claims.filter((c) => c.direction === "sent") : claims).filter(
    (c) => !q || `${c.ref} ${c.title} ${c.counterparty} ${c.summary ?? ""}`.toLowerCase().includes(q),
  );
  const tab = (k: string, l: string) => (
    <Link key={k} href={`/legal/claims?view=${k}`} aria-current={view === k ? "page" : undefined} className={`rounded-full border px-3 py-1 text-xs ${view === k ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground"}`}>{l}</Link>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Claims &amp; demands</h1>
        <p className="text-sm text-muted-foreground">
          Pre-litigation: complaints and demand letters received, formal notices sent, potential claims. Log the negotiation, record how it ended, or open a case in one step when it goes to court or arbitration. The officer is reminded 7, 3 and 1 day before a reply is due, then weekly.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Open claims" value={open.length} note="received and sent, not finished" tone="info" href="/legal/claims?view=open" />
        <StatTile label="Replies overdue" value={overdue.length} note="reply date passed" tone={alertTone(overdue.length, "bad")} href="/legal/claims?view=overdue" />
        <StatTile label="Replies due in 7 days" value={soon.length} note="prepare the answer" tone={alertTone(soon.length, "watch")} />
        <StatTile label="Became cases" value={claims.filter((c) => c.status === "escalated").length} note="escalated to a matter" tone="time" />
      </div>
      <Card
        title={`Register · ${shown.length}`}
        actions={
          <form className="flex items-center gap-2" action="/legal/claims">
            <input type="hidden" name="view" value={view} />
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Search…" className="rounded-md border px-2 py-1 text-sm" />
          </form>
        }
      >
        <div className="mb-3 flex flex-wrap gap-2">{[tab("open", "Open"), tab("overdue", "Reply overdue"), tab("received", "Received"), tab("sent", "Sent"), tab("all", "All")]}</div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Claim</th>
                <th scope="col" className="py-1.5 font-medium">Counterparty</th>
                <th scope="col" className="py-1.5 font-medium">Amount</th>
                <th scope="col" className="py-1.5 font-medium">Reply due</th>
                <th scope="col" className="py-1.5 font-medium">Status</th>
                <th scope="col" className="py-1.5 font-medium">Officer</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((c) => {
                const rs = replyState(c.response_due, claimWaiting(c.status), today);
                return (
                  <tr key={c.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                    <td className="py-2">
                      <Link href={`/legal/claims/${c.id}`} className="font-medium hover:underline after:absolute after:inset-0 after:content-['']">{c.ref} · {c.title}</Link>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        {c.direction === "received" ? "Received" : "Sent"} · {CLAIM_KIND_LABEL[c.kind]} · {fmtDate(c.received_on)} <RiskBadge risk={c.risk_rating} /> <ConfidentialityTag value={c.confidentiality} />
                      </span>
                    </td>
                    <td className="py-2">{c.counterparty}</td>
                    <td className="py-2 tabular-nums">{c.amount_claimed != null && c.currency ? money(c.amount_claimed, c.currency) : "—"}</td>
                    <td className={`py-2 ${REPLY_STATE_TONE[rs]}`}>{c.response_due ? fmtDate(c.response_due) : "—"}{rs === "overdue" ? " — overdue" : ""}</td>
                    <td className="py-2">
                      {CLAIM_STATUS_LABEL[c.status]}
                      {c.status === "escalated" && c.matter_id && <Link href={`/legal/matters/${c.matter_id}`} className="relative z-10 block text-xs underline">{c.matter_ref ?? "case"}</Link>}
                    </td>
                    <td className="py-2 text-xs">{c.officer_name}</td>
                  </tr>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={6} className="py-3 text-muted-foreground">Nothing here.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {canAdd && (
        <Card title="Register a claim, complaint or demand">
          <ClaimForm officers={officers} departments={settings.departments} canAssign={canAssign} me={access.userId} />
        </Card>
      )}
    </div>
  );
}
