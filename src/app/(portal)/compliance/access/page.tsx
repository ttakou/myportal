import { CMP_CAPS, requireCmpCap, type CmpLevel } from "@/lib/compliance/access";
import { getAccessAdmin, getSettings, listPeople } from "@/lib/compliance/data";
import { Card, fmtDate } from "../_components/ui";
import { GrantForm, GrantRow, MfaToggle, PermissionSelect, SettingsForm } from "../_components/access-controls";
import { AdvancedSettingsForm } from "../_components/completion-forms";

export default async function ComplianceAccessPage() {
  await requireCmpCap("/compliance/access", "access.manage", "all");
  const [{ roles, grants }, people, settings] = await Promise.all([getAccessAdmin(), listPeople(), getSettings()]);
  const roleName = new Map(roles.map((r) => [r.key, r.name]));
  const now = new Date().toISOString();
  const active = grants.filter((g) => !g.revoked_at && (!g.valid_until || g.valid_until > now));
  const past = grants.filter((g) => !active.includes(g));
  const roleOptions = roles.map((r) => ({ key: r.key, name: r.name }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Access &amp; settings</h1>
        <p className="text-sm text-muted-foreground">
          Only the people listed here can open MyCompliance, and they see it in the side panel. Portal roles (system admin, Super Admin, HR…) give no access; anyone else gets “page not found”, and the attempt is recorded.
          “Assigned” levels reach the obligations a person owns, deputises, reviews or created, plus those of the departments named on their access.
        </p>
      </div>

      <Card title={`People with access · ${active.length}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Person</th>
                <th scope="col" className="py-1.5 font-medium">Role · departments</th>
                <th scope="col" className="py-1.5 font-medium">Valid until</th>
                <th scope="col" className="py-1.5 font-medium">Granted</th>
                <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Manage</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {active.map((g) => (
                <GrantRow
                  key={g.id}
                  roles={roleOptions}
                  departments={settings.departments}
                  g={{ id: g.id, name: g.name, roleKey: g.role_key, roleName: roleName.get(g.role_key) ?? g.role_key, departments: g.departments ?? [], validUntil: g.valid_until, granted: `${fmtDate(g.granted_at)}${g.granted_by_name ? ` by ${g.granted_by_name}` : ""}`, note: g.note }}
                />
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4"><GrantForm people={people} roles={roleOptions} departments={settings.departments} /></div>
        {past.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-muted-foreground">Removed or expired access · {past.length}</summary>
            <ul className="mt-2 space-y-1 text-muted-foreground">
              {past.map((g) => (
                <li key={g.id}>{g.name} — {roleName.get(g.role_key) ?? g.role_key}{g.revoked_at ? `, removed ${fmtDate(g.revoked_at)}` : `, expired ${fmtDate(g.valid_until?.slice(0, 10))}`}{g.note ? ` (${g.note})` : ""}</li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <Card title="Roles and what they can do">
        <p className="mb-3 text-xs text-muted-foreground">A change applies at once to everyone holding the role. The owner role always keeps full control.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 pr-2 font-medium">Role</th>
                {CMP_CAPS.map((c) => <th key={c.cap} scope="col" className="px-1 py-1.5 text-center font-medium">{c.label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {roles.map((r) => (
                <tr key={r.key}>
                  <th scope="row" className="py-2 pr-2 text-left font-medium">
                    {r.name}
                    {r.description && <span className="block text-xs font-normal text-muted-foreground">{r.description}</span>}
                    <span className="mt-1 block"><MfaToggle roleKey={r.key} value={r.requires_mfa} locked={r.key === "external_reviewer"} /></span>
                  </th>
                  {CMP_CAPS.map((c) => (
                    <td key={c.cap} className="px-1 py-2 text-center">
                      <PermissionSelect roleKey={r.key} cap={c.cap} value={(r.permissions[c.cap] as CmpLevel) ?? "none"} locked={r.key === "owner"} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Settings">
        <SettingsForm initial={settings} />
      </Card>

      <Card title="Reminders by category, retention, ethics target">
        <AdvancedSettingsForm initial={{ categoryReminders: settings.categoryReminders, retentionYears: settings.retentionYears, ethicsReviewDays: settings.ethicsReviewDays }} categories={settings.categories} />
      </Card>

      <Card title="Safeguards (always on)">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Deny by default: the database checks the role, the departments and each obligation on every read, search and export.</li>
          <li>An obligation is activated only with an owner, a schedule and a clause of a source Legal has validated; applicability and “not applicable” decisions are Legal&apos;s.</li>
          <li>One activity per obligation and period; running the scheduler again never duplicates one. Original deadlines never change.</li>
          <li>Nobody verifies their own evidence; on critical obligations the owner and deputy cannot verify. A rejection needs a reason and returns the activity to the owner.</li>
          <li>Late completion stays recorded after verification. Retirement keeps history and cancels only future activities not started.</li>
          <li>Evidence files are stored privately, fingerprinted (SHA-256) and never overwritten; every view and download is logged.</li>
          <li>Every change, view, grant, removal and refused attempt goes to the audit trail, which nobody can edit or delete. MyCompliance always keeps at least one owner without an end date.</li>
          <li>External reviewers always need a second factor and their access ends within a year.</li>
        </ul>
      </Card>
    </div>
  );
}
