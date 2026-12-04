import { GRC_CAPS, requireGrcCap, type GrcLevel } from "@/lib/grc/access";
import { getAccessAdmin, getSettings, listPeople } from "@/lib/grc/data";
import { Card, fmtDate } from "../_components/bits";
import { GrantForm, GrantRow, PermissionSelect, SettingsForm } from "../_components/access-controls";

export default async function GrcAccessPage() {
  await requireGrcCap("/grc/access", "access.manage");
  const [{ roles, grants }, people, settings] = await Promise.all([getAccessAdmin(), listPeople(), getSettings()]);
  const roleName = new Map(roles.map((r) => [r.key, r.name]));
  const active = grants.filter((g) => !g.revoked_at && (!g.valid_until || g.valid_until > new Date().toISOString()));
  const past = grants.filter((g) => !active.includes(g));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Access &amp; settings</h1>
        <p className="text-sm text-muted-foreground">
          Only the people listed here can open MyGRC. Portal roles (system admin, Super Admin, HR…) give no access. People listed here see MyGRC in the side panel; anyone else gets “page not found”, and the attempt is recorded. Use <strong>Edit</strong> to change a person’s role, departments or end date.
        </p>
      </div>

      <Card title={`People with access · ${active.length}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Person</th>
                <th scope="col" className="py-1.5 font-medium">Role</th>
                <th scope="col" className="py-1.5 font-medium">Departments</th>
                <th scope="col" className="py-1.5 font-medium">Valid until</th>
                <th scope="col" className="py-1.5 font-medium">Granted</th>
                <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Manage</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {active.map((g) => (
                <GrantRow
                  key={g.id}
                  roles={roles.map((r) => ({ key: r.key, name: r.name }))}
                  departments={settings.departments}
                  g={{
                    id: g.id,
                    name: g.name,
                    roleKey: g.role_key,
                    roleName: roleName.get(g.role_key) ?? g.role_key,
                    departments: g.departments,
                    validUntil: g.valid_until,
                    granted: `${fmtDate(g.granted_at)}${g.granted_by_name ? ` by ${g.granted_by_name}` : ""}`,
                    note: g.note,
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4">
          <GrantForm people={people} roles={roles.map((r) => ({ key: r.key, name: r.name }))} departments={settings.departments} />
        </div>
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
          Change a level and it applies at once to everyone holding the role. “Department” covers the departments on each person’s grant; “Own records” covers risks they own. The owner role always keeps full control.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 pr-2 font-medium">Role</th>
                {GRC_CAPS.map((c) => <th key={c.cap} scope="col" className="px-1 py-1.5 text-center font-medium">{c.label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {roles.map((r) => (
                <tr key={r.key}>
                  <th scope="row" className="py-2 pr-2 text-left font-medium">
                    {r.name}
                    {r.description && <span className="block text-xs font-normal text-muted-foreground">{r.description}</span>}
                  </th>
                  {GRC_CAPS.map((c) => (
                    <td key={c.cap} className="px-1 py-2 text-center">
                      <PermissionSelect roleKey={r.key} cap={c.cap} value={((r.permissions[c.cap] as GrcLevel) ?? "none")} locked={r.key === "owner"} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Settings">
        <SettingsForm appetite={settings.appetite} reviewMonths={settings.reviewMonths} departments={settings.departments} />
      </Card>

      <Card title="Safeguards (always on)">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Nobody approves or reviews a risk they submitted, or an assessment they wrote. The database refuses it too.</li>
          <li>Approved assessments are locked; a reassessment creates a new version and keeps the old one.</li>
          <li>Accepting a risk above appetite needs the “Accept above appetite” authority.</li>
          <li>Every change, view of a risk record, export, grant, removal and refused attempt goes to the audit trail, which nobody can edit or delete.</li>
          <li>MyGRC must always keep at least one owner.</li>
        </ul>
      </Card>
    </div>
  );
}
