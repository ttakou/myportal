import { level, type CmpAccess } from "@/lib/compliance/access";
import { getRegisterKpis, listAsmCampaigns, listAssignments, listChanges, listCommitments, listCorrespondence, listDeclarations } from "@/lib/compliance/data";
import { atRisk } from "@/lib/compliance/psc";
import { progressOf } from "@/lib/compliance/governance";
import { campaignProgress, replyFlag } from "@/lib/compliance/completion";
import { alertTone, StatTile } from "@/components/ui/stat-tile";

/** One tile per MyCompliance area the reader can open, each linking to it. */
export async function AreaTiles({ access, today }: { access: CmpAccess; today: string }) {
  const has = (c: Parameters<typeof level>[1]) => level(access, c) !== "none";
  const [commitments, registers, assignments, changes, letters, campaigns, decls] = await Promise.all([
    has("psc.view") ? listCommitments() : Promise.resolve(null),
    getRegisterKpis(null),
    has("directives.view") ? listAssignments() : Promise.resolve(null),
    has("changes.view") ? listChanges() : Promise.resolve(null),
    has("obligations.view") || has("sources.view") ? listCorrespondence() : Promise.resolve(null),
    has("asm.view") || has("asm.manage") || has("asm.review") || has("asm.certify") ? listAsmCampaigns() : Promise.resolve(null),
    has("ethics.review") ? listDeclarations() : Promise.resolve(null),
  ]);
  const tiles: React.ReactNode[] = [];
  if (commitments) {
    const r = commitments.filter((c) => atRisk(c, today)).length;
    tiles.push(<StatTile key="psc" size="md" label="PSC commitments at risk" value={r} note={`${commitments.length} commitments`} tone={alertTone(r, "bad")} href="/compliance/psc" />);
  }
  if (registers.length) {
    const bad = registers.reduce((n, d) => n + d.overdue + d.expired, 0);
    const flagged = registers.reduce((n, d) => n + d.flagged, 0);
    tiles.push(<StatTile key="reg" size="md" label="Domain registers overdue / expired" value={bad} note={`${flagged} contractor flag(s) for review`} tone={alertTone(bad, "bad")} href="/compliance/reports" />);
  }
  if (assignments) {
    const p = progressOf(assignments, today);
    tiles.push(<StatTile key="dir" size="md" label="Directives implemented" value={p.rate == null ? "—" : `${Math.round(p.rate * 100)}%`} note={`${p.verified}/${p.applicable} · ${p.overdue} overdue`} tone={p.overdue ? "warn" : "info"} href="/compliance/directives" />);
  }
  if (changes) {
    const open = changes.filter((c) => ["assessing", "implementing"].includes(c.status));
    const inForce = open.filter((c) => c.effective_date && c.effective_date < today).length;
    tiles.push(<StatTile key="chg" size="md" label="Regulatory changes open" value={open.length} note={`${inForce} in force, not ready`} tone={alertTone(inForce, "bad")} href="/compliance/changes" />);
  }
  if (letters) {
    const late = letters.filter((k) => replyFlag(k, today) === "late").length;
    tiles.push(<StatTile key="cor" size="md" label="Replies to regulators overdue" value={late} note={`${letters.filter((k) => k.status === "open").length} open letters`} tone={alertTone(late, "bad")} href="/compliance/correspondence?view=replies" />);
  }
  if (campaigns) {
    const p = campaignProgress(campaigns.flatMap((c) => c.responses));
    tiles.push(<StatTile key="asm" size="md" label="Self-assessments reviewed" value={`${p.reviewed}/${p.total}`} note={`${p.selfAssessed} self-assessed · ${p.certified} certified`} tone="info" href="/compliance/assessments" />);
  }
  if (decls) {
    const waiting = decls.filter((d) => d.declarant_id !== access.userId && ["submitted", "under_review"].includes(d.status)).length;
    tiles.push(<StatTile key="eth" size="md" label="Ethics declarations awaiting decision" value={waiting} note="confidential" tone={alertTone(waiting, "watch")} href="/compliance/ethics" />);
  }
  if (!tiles.length) return null;
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tiles}</div>;
}
