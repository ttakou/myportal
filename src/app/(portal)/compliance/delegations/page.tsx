import { cmpLog, requireCmp } from "@/lib/compliance/access";
import { listMyDelegations, listPeople } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { Card, fmtDate } from "../_components/ui";
import { DelegationForm, RevokeDelegationButton } from "../_components/completion-forms";

/** Delegation: hand part of your own access to a colleague for a limited time (never access management). */
export default async function Delegations() {
  const access = await requireCmp("/compliance/delegations");
  const supabase = createClient();
  const [mine, people, { data: grants }, { data: roles }] = await Promise.all([
    listMyDelegations(),
    listPeople(),
    supabase.from("cmp_access").select("role_key, departments, delegated_by").eq("profile_id", access.userId).is("revoked_at", null),
    supabase.from("cmp_roles").select("key, name, permissions"),
  ]);
  await cmpLog("view", "cmp_access", null, null, "Opened my delegations");
  const roleName = new Map(((roles ?? []) as { key: string; name: string }[]).map((r) => [r.key, r.name]));
  const delegable = ((grants ?? []) as { role_key: string; departments: string[]; delegated_by: string | null }[])
    .filter((g) => !g.delegated_by)
    .filter((g) => {
      const perms = ((roles ?? []) as { key: string; permissions: Record<string, string> }[]).find((r) => r.key === g.role_key)?.permissions ?? {};
      return !perms["access.manage"] || perms["access.manage"] === "none";
    })
    .map((g) => ({ key: g.role_key, name: roleName.get(g.role_key) ?? g.role_key, departments: g.departments ?? [] }));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">My delegations</h1>
        <p className="text-sm text-muted-foreground">During an absence you can give a colleague one of your MyCompliance roles, for your own departments only and for at most 90 days. The delegate cannot pass it on; access management is never delegated; every delegation is recorded and can be revoked at any time.</p>
      </div>
      <Card title={`Current · ${mine.length}`}>
        <ul className="divide-y text-sm">
          {mine.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{d.direction === "given" ? `To ${d.person}` : `From ${d.person}`}</span>
                <span className="block text-xs text-muted-foreground">{roleName.get(d.role_key) ?? d.role_key}{d.departments.length ? ` · ${d.departments.join(", ")}` : ""} · until {fmtDate(d.valid_until)}{d.note ? ` · ${d.note}` : ""}</span>
              </span>
              {d.direction === "given" && <RevokeDelegationButton id={d.id} />}
            </li>
          ))}
          {mine.length === 0 && <li className="py-2 text-muted-foreground">None.</li>}
        </ul>
      </Card>
      {delegable.length > 0 ? (
        <Card title="Delegate"><DelegationForm roles={delegable} people={people.filter((p) => p.id !== access.userId).map((p) => ({ id: p.id, name: p.name }))} /></Card>
      ) : (
        <p className="text-sm text-muted-foreground">You hold no role that can be delegated.</p>
      )}
    </div>
  );
}
