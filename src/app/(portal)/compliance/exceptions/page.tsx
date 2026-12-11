import Link from "next/link";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSettings, listExceptions, listMembers } from "@/lib/compliance/data";
import { EXCEPTION_SOURCE_LABEL, EXCEPTION_STATUS_LABEL } from "@/lib/compliance/stage2";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate, SeverityBadge, today as todayIn } from "../_components/ui";
import { ExceptionForm } from "../_components/stage2-forms";

/** Non-compliance register (CMP-NCR): breaches, their remediation and closure verification. */
export default async function Exceptions({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const sp = await searchParams;
  const access = await requireCmpCap("/compliance/exceptions", "obligations.view");
  const [all, settings, members] = await Promise.all([listExceptions(), getSettings(), listMembers()]);
  await cmpLog("view", "cmp_exceptions", null, null, "Opened the non-compliance register");
  const today = todayIn();
  const view = sp.view ?? "open";
  const open = all.filter((e) => !["closed", "cancelled"].includes(e.status));
  const shown = view === "open" ? open : view === "closure" ? all.filter((e) => e.status === "pending_closure") : view === "mine" ? open.filter((e) => e.owner_id === access.userId) : all;
  const tab = (k: string, t: string, n?: number) => <Link key={k} href={`/compliance/exceptions?view=${k}`} aria-current={view === k ? "page" : undefined} className={`rounded-full border px-3 py-1 text-xs ${view === k ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground"}`}>{t}{n != null ? ` · ${n}` : ""}</Link>;
  const canReport = level(access, "obligations.edit") !== "none" || level(access, "obligations.approve") !== "none";
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Non-compliance &amp; corrective actions</h1>
        <p className="text-sm text-muted-foreground">Breaches reported by hand, raised automatically from missed deadlines ({settings.autoExceptionSeverities.join(" and ")} severity, {settings.autoExceptionAfterDays} days after the due date) or from expired required permits. Each closes only once its corrective actions are verified and someone other than its owner verifies the closure; the breach stays on record.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Open" value={open.length} note="not yet closed" tone={alertTone(open.length, "warn")} href="/compliance/exceptions?view=open" />
        <StatTile label="Critical open" value={open.filter((e) => e.severity === "critical").length} note="escalated to executives" tone={alertTone(open.filter((e) => e.severity === "critical").length, "bad")} />
        <StatTile label="Remediation overdue" value={open.filter((e) => e.due_date && e.due_date < today).length} note="past their remediation date" tone={alertTone(open.filter((e) => e.due_date && e.due_date < today).length, "bad")} />
        <StatTile label="Awaiting closure check" value={all.filter((e) => e.status === "pending_closure").length} note="to verify" tone={alertTone(all.filter((e) => e.status === "pending_closure").length, "watch")} href="/compliance/exceptions?view=closure" />
      </div>
      <Card title={`${shown.length} record${shown.length === 1 ? "" : "s"}`}>
        <div className="mb-3 flex flex-wrap gap-2">{[tab("open", "Open", open.length), tab("mine", "Mine"), tab("closure", "Awaiting closure check"), tab("all", "All")]}</div>
        <ul className="divide-y text-sm">
          {shown.map((e) => (
            <li key={e.id} className="relative flex flex-wrap items-start justify-between gap-2 py-2 hover:bg-muted/40">
              <div className="min-w-0">
                <Link href={`/compliance/exceptions/${e.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{e.ref} · {e.title}</Link>
                <p className="text-xs text-muted-foreground">{EXCEPTION_SOURCE_LABEL[e.source]} · detected {fmtDate(e.detected_on)} · {e.department ?? "—"}{e.obligation_ref ? ` · ${e.obligation_ref}` : ""}{e.permit_ref ? ` · ${e.permit_ref}` : ""} · owner {e.owner_name ?? "—"}</p>
              </div>
              <span className="flex flex-wrap items-center gap-2 text-xs">
                <SeverityBadge s={e.severity} />
                <span className="rounded-full border px-2 py-0.5">{EXCEPTION_STATUS_LABEL[e.status]}</span>
                {e.due_date && !["closed", "cancelled"].includes(e.status) && <span className={e.due_date < today ? "font-semibold text-red-800" : "text-muted-foreground"}>due {fmtDate(e.due_date)}</span>}
              </span>
            </li>
          ))}
          {shown.length === 0 && <li className="py-2 text-muted-foreground">Nothing here.</li>}
        </ul>
      </Card>
      {canReport && (
        <Card title="Report a non-compliance">
          <p className="mb-2 text-xs text-muted-foreground">To report one about a specific activity or permit, open it and use “Report non-compliance” there.</p>
          <ExceptionForm people={members.map((m) => ({ id: m.id, name: m.name }))} departments={settings.departments} />
        </Card>
      )}
    </div>
  );
}
