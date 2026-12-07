import { LEGAL_CAPS, requireLegalCap, type LegalLevel } from "@/lib/legal/access";
import { getAccessAdmin, getSettings, listPeople } from "@/lib/legal/data";
import { Card, fmtDate } from "../_components/ui";
import { GrantForm, GrantRow, LifecycleEditor, MfaToggle, PermissionSelect, ReminderMatrix, SettingsForm } from "../_components/access-controls";

export default async function LegalAccessPage() {
  await requireLegalCap("/legal/access", "access.manage", "all");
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
          Only the people listed here can open MyLegal, and they see it in the side panel. Portal roles (system admin, Super Admin, HR…) give no access; anyone else gets “page not found”, and the attempt is recorded.
          Within MyLegal, “Assigned” levels reach only the matters a person is legal officer of or has been granted on the matter page; restricted matters stay hidden unless the role may see them.
        </p>
      </div>

      <Card title={`People with access · ${active.length}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Person</th>
                <th scope="col" className="py-1.5 font-medium">Role</th>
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
                  g={{ id: g.id, name: g.name, roleKey: g.role_key, roleName: roleName.get(g.role_key) ?? g.role_key, validUntil: g.valid_until, granted: `${fmtDate(g.granted_at)}${g.granted_by_name ? ` by ${g.granted_by_name}` : ""}`, note: g.note }}
                />
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4"><GrantForm people={people} roles={roleOptions} /></div>
        {past.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-muted-foreground">Removed or expired access · {past.length}</summary>
            <ul className="mt-2 space-y-1 text-muted-foreground">
              {past.map((g) => (
                <li key={g.id}>
                  {g.name} — {roleName.get(g.role_key) ?? g.role_key}
                  {g.revoked_at ? `, removed ${fmtDate(g.revoked_at)}` : `, expired ${fmtDate(g.valid_until?.slice(0, 10))}`}
                  {g.note ? ` (${g.note})` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <Card title="Roles and what they can do">
        <p className="mb-3 text-xs text-muted-foreground">
          A change applies at once to everyone holding the role. “All” covers the whole authorised portfolio; “Assigned” covers only matters the person is legal officer of or explicitly granted. The owner role always keeps full control.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 pr-2 font-medium">Role</th>
                {LEGAL_CAPS.map((c) => <th key={c.cap} scope="col" className="px-1 py-1.5 text-center font-medium">{c.label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {roles.map((r) => (
                <tr key={r.key}>
                  <th scope="row" className="py-2 pr-2 text-left font-medium">
                    {r.name}
                    {r.description && <span className="block text-xs font-normal text-muted-foreground">{r.description}</span>}
                    <span className="mt-1 block"><MfaToggle roleKey={r.key} value={r.requires_mfa} locked={r.key === "external_counsel"} /></span>
                  </th>
                  {LEGAL_CAPS.map((c) => (
                    <td key={c.cap} className="px-1 py-2 text-center">
                      <PermissionSelect roleKey={r.key} cap={c.cap} value={(r.permissions[c.cap] as LegalLevel) ?? "none"} locked={r.key === "owner"} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Settings">
        <SettingsForm categories={settings.categories} courts={settings.courts} departments={settings.departments} reviewMonths={settings.reviewMonths} reminderDays={settings.reminderDays} />
      </Card>

      <Card title="Case lifecycles by kind of case">
        <LifecycleEditor initial={settings.lifecycles} />
      </Card>
      <Card title="Who is reminded before court dates and deadlines">
        <ReminderMatrix days={settings.reminderDays} initial={settings.reminderRecipients} />
      </Card>
      <Card title="Safeguards (always on)">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Deny by default: the database checks the role, the assignment and each matter&apos;s confidentiality on every read, search and export.</li>
          <li>Privileged chronology entries (strategy, advice) are hidden from read-only roles.</li>
          <li>Every stage change, closure and reopening needs a reason; closing with open items needs a Legal Manager; reopening keeps the closure record.</li>
          <li>The chronology and closure records cannot be edited or deleted.</li>
          <li>Every change, view, export, grant, removal and refused attempt goes to the audit trail, which nobody can edit or delete.</li>
          <li>MyLegal always keeps at least one owner without an end date.</li>
          <li>A role marked MFA counts only once the person has signed in with their authenticator app; the database ignores it otherwise. External counsel always requires MFA, and their access to a matter must end within a year.</li>
        </ul>
      </Card>
    </div>
  );
}
