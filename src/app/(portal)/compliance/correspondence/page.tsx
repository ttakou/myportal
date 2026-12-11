import Link from "next/link";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { notFound } from "next/navigation";
import { getSettings, listCorrespondence, listMembers, listObligations, listPermits, listSources } from "@/lib/compliance/data";
import { CORR_STATUS_LABEL, replyFlag } from "@/lib/compliance/completion";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate, today as todayIn } from "../_components/ui";
import { CorrespondenceForm } from "../_components/completion-forms";

/** Regulatory correspondence (CMP-LAW-005): letters to and from authorities, replies due, links to sources and obligations. */
export default async function Correspondence({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const sp = await searchParams;
  const access = await requireCmp("/compliance/correspondence");
  if (level(access, "obligations.view") === "none" && level(access, "sources.view") === "none") {
    await cmpLog("access_denied", "page", null, null, "/compliance/correspondence");
    notFound();
  }
  const edit = level(access, "obligations.edit");
  const canLog = edit !== "none" || level(access, "sources.manage") === "all";
  const [letters, settings, members, sources, obligations, permits] = await Promise.all([
    listCorrespondence(),
    getSettings(),
    canLog ? listMembers() : Promise.resolve([]),
    canLog && level(access, "sources.view") !== "none" ? listSources() : Promise.resolve([]),
    canLog && level(access, "obligations.view") !== "none" ? listObligations() : Promise.resolve([]),
    canLog && level(access, "obligations.view") !== "none" ? listPermits() : Promise.resolve([]),
  ]);
  await cmpLog("view", "cmp_correspondence", null, null, "Opened regulatory correspondence");
  const today = todayIn();
  const view = sp.view ?? "open";
  const q = (sp.q ?? "").trim().toLowerCase();
  const withFlag = letters.map((k) => ({ ...k, flag: replyFlag(k, today) }));
  const shown = withFlag.filter((k) => (view === "open" ? k.status === "open" : view === "replies" ? k.flag === "late" || k.flag === "soon" : true)).filter((k) => !q || `${k.ref} ${k.authority} ${k.subject} ${k.letter_ref ?? ""}`.toLowerCase().includes(q));
  const departments = edit === "all" || level(access, "sources.manage") === "all" ? settings.departments : settings.departments.filter((d) => access.departments.includes(d));
  const tab = (k: string, t: string) => <Link key={k} href={`/compliance/correspondence?view=${k}`} aria-current={view === k ? "page" : undefined} className={`rounded-full border px-3 py-1 text-xs ${view === k ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground"}`}>{t}</Link>;
  const late = withFlag.filter((k) => k.flag === "late").length;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Regulatory correspondence</h1>
        <p className="text-sm text-muted-foreground">Letters received from and sent to authorities, with the reply they require, linked to the legal sources, obligations and permits they concern. Logging a reply marks the letter answered.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Open letters" value={withFlag.filter((k) => k.status === "open").length} note={`${letters.length} on record`} tone="info" />
        <StatTile label="Replies overdue" value={late} note="past the reply date" tone={alertTone(late, "bad")} href="/compliance/correspondence?view=replies" />
        <StatTile label="Replies due within 7 days" value={withFlag.filter((k) => k.flag === "soon").length} note="" tone={alertTone(withFlag.filter((k) => k.flag === "soon").length, "watch")} />
        <StatTile label="Restricted" value={letters.filter((k) => k.restricted).length} note="visible to you" tone="info" />
      </div>
      <Card title={`${shown.length} letter${shown.length === 1 ? "" : "s"}`} actions={<form action="/compliance/correspondence" className="flex gap-2"><input type="hidden" name="view" value={view} /><input name="q" defaultValue={sp.q ?? ""} placeholder="Search…" className="rounded-md border px-2 py-1 text-sm" /></form>}>
        <div className="mb-3 flex gap-2">{[tab("open", "Open"), tab("replies", "Replies due"), tab("all", "All")]}</div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1.5 font-medium">Letter</th><th scope="col" className="py-1.5 font-medium">Authority</th><th scope="col" className="py-1.5 font-medium">Dated · logged</th><th scope="col" className="py-1.5 font-medium">Reply</th><th scope="col" className="py-1.5 font-medium">Status</th></tr></thead>
            <tbody className="divide-y">
              {shown.map((k) => (
                <tr key={k.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                  <td className="py-2"><Link href={`/compliance/correspondence/${k.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{k.ref} · {k.direction === "incoming" ? "←" : "→"} {k.subject}</Link><span className="block text-xs text-muted-foreground">{k.department}{k.letter_ref ? ` · ${k.letter_ref}` : ""}{k.restricted ? " · restricted" : ""}</span></td>
                  <td className="py-2 text-xs">{k.authority}</td>
                  <td className="py-2 text-xs">{fmtDate(k.letter_date)} · {fmtDate(k.logged_on)}</td>
                  <td className="py-2 text-xs">{k.response_required ? <>due {fmtDate(k.response_due)}{k.flag === "late" && <strong className="block text-red-800">overdue</strong>}{k.flag === "soon" && <span className="block text-amber-800">due soon</span>}{k.responded_on && <span className="block text-muted-foreground">replied {fmtDate(k.responded_on)}</span>}</> : "—"}</td>
                  <td className="py-2 text-xs">{CORR_STATUS_LABEL[k.status]}</td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={5} className="py-4 text-muted-foreground">Nothing here.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {canLog && departments.length > 0 && (
        <Card title="Log a letter">
          <CorrespondenceForm departments={departments} people={members.map((m) => ({ id: m.id, name: m.name }))} sources={sources.map((s) => ({ id: s.id, label: `${s.ref} · ${s.title}` }))} obligations={obligations.map((o) => ({ id: o.id, label: `${o.ref} · ${o.title}` }))} permits={permits.map((p) => ({ id: p.id, label: `${p.ref} · ${p.title}` }))} canRestrict={level(access, "sources.validate") === "all" || level(access, "obligations.approve") === "all"} />
        </Card>
      )}
    </div>
  );
}
