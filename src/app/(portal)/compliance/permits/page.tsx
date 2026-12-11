import Link from "next/link";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSettings, listMembers, listPermits } from "@/lib/compliance/data";
import { PERMIT_FLAG_LABEL, PERMIT_FLAG_TONE, PERMIT_STATUS_LABEL, PERMIT_TYPE_LABEL, permitFlag } from "@/lib/compliance/stage2";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate, today as todayIn } from "../_components/ui";
import { PermitForm } from "../_components/stage2-forms";

/** Licenses, permits and authorizations (CMP-LIC): validity, renewal threshold, history. */
export default async function Permits({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const sp = await searchParams;
  const access = await requireCmpCap("/compliance/permits", "obligations.view");
  const [all, settings, members] = await Promise.all([listPermits(), getSettings(), listMembers()]);
  await cmpLog("view", "cmp_permits", null, null, "Opened licenses & permits");
  const today = todayIn();
  const view = sp.view ?? "current";
  const q = (sp.q ?? "").trim().toLowerCase();
  const withFlag = all.map((p) => ({ ...p, flag: permitFlag(p, today) }));
  const current = withFlag.filter((p) => p.flag !== "history");
  const shown = (view === "current" ? current : view === "attention" ? current.filter((p) => ["expired", "renewal_due", "expiring"].includes(p.flag)) : withFlag).filter(
    (p) => !q || `${p.ref} ${p.title} ${p.permit_number ?? ""} ${p.authority ?? ""} ${p.asset ?? ""}`.toLowerCase().includes(q),
  );
  const canAdd = level(access, "obligations.edit") !== "none" || level(access, "obligations.approve") === "all";
  const all_ = access.grants.some((g) => g.permissions["obligations.edit"] === "all" || g.permissions["obligations.approve"] === "all");
  const departments = all_ ? settings.departments : settings.departments.filter((d) => access.departments.includes(d));
  const tab = (k: string, t: string) => <Link key={k} href={`/compliance/permits?view=${k}`} aria-current={view === k ? "page" : undefined} className={`rounded-full border px-3 py-1 text-xs ${view === k ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground"}`}>{t}</Link>;
  const expired = current.filter((p) => p.flag === "expired");
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Licenses &amp; permits</h1>
        <p className="text-sm text-muted-foreground">Each authorization with its validity. At the renewal threshold (expiry minus the lead time) one renewal is opened and the owner is told; reminders follow before expiry. When a required permit expires it becomes a non-compliance.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Current authorizations" value={current.length} note={`${current.filter((p) => p.required).length} required to operate`} tone="info" />
        <StatTile label="Expired" value={expired.length} note={`${expired.filter((p) => p.required).length} required`} tone={alertTone(expired.length, "bad")} href="/compliance/permits?view=attention" />
        <StatTile label="Renewal due" value={current.filter((p) => p.flag === "renewal_due").length} note="past the renewal threshold" tone={alertTone(current.filter((p) => p.flag === "renewal_due").length, "warn")} href="/compliance/permits?view=attention" />
        <StatTile label="Expiring in 90 days" value={current.filter((p) => p.flag === "expiring").length} note="renewal not yet due" tone={alertTone(current.filter((p) => p.flag === "expiring").length, "watch")} />
      </div>
      <Card title={`${shown.length} authorization${shown.length === 1 ? "" : "s"}`} actions={<form action="/compliance/permits" className="flex gap-2"><input type="hidden" name="view" value={view} /><input name="q" defaultValue={sp.q ?? ""} placeholder="Search…" className="rounded-md border px-2 py-1 text-sm" /></form>}>
        <div className="mb-3 flex flex-wrap gap-2">{[tab("current", "Current"), tab("attention", "Needs attention"), tab("all", "All incl. history")]}</div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Authorization</th>
                <th scope="col" className="py-1.5 font-medium">Authority · number</th>
                <th scope="col" className="py-1.5 font-medium">Expires</th>
                <th scope="col" className="py-1.5 font-medium">Validity</th>
                <th scope="col" className="py-1.5 font-medium">Owner</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((p) => (
                <tr key={p.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                  <td className="py-2">
                    <Link href={`/compliance/permits/${p.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{p.ref} · {p.title}</Link>
                    <span className="block text-xs text-muted-foreground">{PERMIT_TYPE_LABEL[p.permit_type]} · {p.department}{p.asset ? ` · ${p.asset}` : ""}{p.required ? " · required" : ""}</span>
                  </td>
                  <td className="py-2 text-xs">{p.authority ?? "—"}{p.permit_number ? ` · ${p.permit_number}` : ""}</td>
                  <td className="py-2 text-xs">{fmtDate(p.expiry_date)}{p.renewal_due && p.flag !== "history" ? <span className="block text-muted-foreground">renew from {fmtDate(p.renewal_due)}</span> : null}</td>
                  <td className="py-2 text-xs"><span className={PERMIT_FLAG_TONE[p.flag]}>{PERMIT_FLAG_LABEL[p.flag]}</span><span className="block text-muted-foreground">{PERMIT_STATUS_LABEL[p.status]}</span></td>
                  <td className="py-2 text-xs">{p.owner_name ?? <strong className="text-red-800">no owner</strong>}</td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={5} className="py-4 text-muted-foreground">Nothing here.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {canAdd && departments.length > 0 && (
        <Card title="Register an authorization">
          <PermitForm departments={departments} entities={settings.entities} assets={settings.assets} people={members.map((m) => ({ id: m.id, name: m.name }))} />
        </Card>
      )}
    </div>
  );
}
