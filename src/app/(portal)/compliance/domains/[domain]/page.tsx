import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSettings, listContracts, listMembers, listObligations, listPermits, listRegisterItems } from "@/lib/compliance/data";
import { DOMAIN_INTRO, DOMAIN_LABEL, DOMAIN_WORDS, FLAG_LABEL, isDomain, ITEM_FLAG_LABEL, ITEM_FLAG_TONE, itemFlag, KIND_LABEL, STANDING_LABEL, STANDING_TONE, standingByCounterparty, STATUS_LABEL } from "@/lib/compliance/registers";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate, SeverityBadge, today as todayIn } from "../../_components/ui";
import { RegisterItemForm } from "../../_components/register-forms";
import { RegisterImport } from "../../_components/completion-forms";

type SP = Promise<{ view?: string; q?: string; who?: string; kind?: string }>;

/** One compliance domain register: what is due, expired, awaiting verification or flagged. */
export default async function DomainRegister({ params, searchParams }: { params: Promise<{ domain: string }>; searchParams: SP }) {
  const { domain } = await params;
  if (!isDomain(domain)) notFound();
  const sp = await searchParams;
  const access = await requireCmpCap(`/compliance/domains/${domain}`, `domain.${domain}`);
  const canManage = level(access, "registers.manage") !== "none";
  const [items, settings, members, contracts, obligations, permits] = await Promise.all([
    listRegisterItems(domain),
    getSettings(),
    canManage ? listMembers() : Promise.resolve([]),
    canManage && domain === "jv" && level(access, "psc.view") !== "none" ? listContracts() : Promise.resolve([]),
    canManage && level(access, "obligations.view") !== "none" ? listObligations() : Promise.resolve([]),
    canManage && domain === "hse" && level(access, "obligations.view") !== "none" ? listPermits() : Promise.resolve([]),
  ]);
  await cmpLog("view", "cmp_register_items", null, null, `Opened ${DOMAIN_LABEL[domain]}`);
  const today = todayIn();
  const w = DOMAIN_WORDS[domain];
  const live = items.filter((i) => !["cancelled", "superseded"].includes(i.status)).map((i) => ({ ...i, flag: itemFlag(i, today, settings.dueSoonDays) }));
  const view = sp.view ?? "current";
  const q = (sp.q ?? "").trim().toLowerCase();
  const shown = (view === "attention" ? live.filter((i) => ["overdue", "expired", "due_soon", "expiring"].includes(i.flag) || i.review_flag) : view === "all" ? items.map((i) => ({ ...i, flag: itemFlag(i, today, settings.dueSoonDays) })) : live)
    .filter((i) => !sp.who || i.counterparty === sp.who)
    .filter((i) => !sp.kind || i.kind === sp.kind)
    .filter((i) => !q || `${i.ref} ${i.title} ${i.counterparty ?? ""} ${i.counterparty_ref ?? ""} ${i.equipment_ref ?? ""} ${i.external_ref ?? ""} ${i.asset ?? ""}`.toLowerCase().includes(q));
  const all_ = level(access, "registers.manage") === "all";
  const departments = all_ ? settings.departments : settings.departments.filter((d) => access.departments.includes(d));
  const tab = (k: string, t: string) => <Link key={k} href={`/compliance/domains/${domain}?view=${k}`} aria-current={view === k ? "page" : undefined} className={`rounded-full border px-3 py-1 text-xs ${view === k ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground"}`}>{t}</Link>;
  const count = (f: string) => live.filter((i) => i.flag === f).length;
  const groups = domain === "third_party" || domain === "jv" ? standingByCounterparty(live, today) : [];
  const exportHref = `/compliance/reports/export?type=register&domain=${domain}${sp.who ? `&counterparty=${encodeURIComponent(sp.who)}` : ""}`;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{DOMAIN_LABEL[domain]}</h1>
        <p className="text-sm text-muted-foreground">{DOMAIN_INTRO[domain]}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Current items" value={live.length} note={`${live.filter((i) => i.mandatory).length} mandatory`} tone="info" />
        <StatTile label="Overdue / expired" value={count("overdue") + count("expired")} note={`${count("overdue")} overdue · ${count("expired")} expired`} tone={alertTone(count("overdue") + count("expired"), "bad")} href={`/compliance/domains/${domain}?view=attention`} />
        <StatTile label="Due or expiring soon" value={count("due_soon") + count("expiring")} note={`within ${settings.dueSoonDays} days`} tone={alertTone(count("due_soon") + count("expiring"), "watch")} />
        <StatTile label={domain === "third_party" ? "Flagged for review" : "Awaiting verification"} value={domain === "third_party" ? live.filter((i) => i.review_flag).length : count("awaiting")} note={domain === "third_party" ? "never sanctioned automatically" : "someone other than the owner verifies"} tone={alertTone(domain === "third_party" ? live.filter((i) => i.review_flag).length : count("awaiting"), "warn")} />
      </div>

      {groups.length > 0 && (
        <Card title={domain === "jv" ? "By partner (outstanding commitments)" : "Contractor standing"}>
          <ul className="grid gap-2 text-sm md:grid-cols-2 lg:grid-cols-3">
            {groups.map((g) => {
              const open = g.items.filter((i) => i.status !== "verified").length;
              return (
                <li key={g.name} className="relative rounded-md border p-2 hover:bg-muted/40">
                  <Link href={`/compliance/domains/${domain}?who=${encodeURIComponent(g.name)}`} className="font-medium after:absolute after:inset-0 after:content-['']">{g.name}</Link>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {domain === "third_party" && <span className={`rounded-full border px-2 py-0.5 ${STANDING_TONE[g.standing]}`}>{STANDING_LABEL[g.standing]}</span>}
                    {g.items.length} item{g.items.length === 1 ? "" : "s"} · {open} outstanding
                  </p>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card
        title={`${shown.length} item${shown.length === 1 ? "" : "s"}${sp.who ? ` · ${sp.who}` : ""}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {level(access, "reports.export") !== "none" && <a href={exportHref} className="rounded-md border px-2 py-1 text-xs hover:bg-muted">Export CSV{sp.who ? ` (${sp.who})` : ""}</a>}
            <form action={`/compliance/domains/${domain}`} className="flex gap-2">
              <input type="hidden" name="view" value={view} />
              {sp.who && <input type="hidden" name="who" value={sp.who} />}
              <select name="kind" defaultValue={sp.kind ?? ""} className="rounded-md border px-2 py-1 text-sm"><option value="">All types</option>{Object.entries(KIND_LABEL[domain]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <input name="q" defaultValue={sp.q ?? ""} placeholder="Search…" className="rounded-md border px-2 py-1 text-sm" />
              <button type="submit" className="rounded-md border px-2 py-1 text-sm">Go</button>
            </form>
          </div>
        }
      >
        <div className="mb-3 flex flex-wrap gap-2">{[tab("current", "Current"), tab("attention", "Needs attention"), tab("all", "All incl. history")]}{sp.who && <Link href={`/compliance/domains/${domain}?view=${view}`} className="rounded-full border px-3 py-1 text-xs">× {sp.who}</Link>}</div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Item</th>
                <th scope="col" className="py-1.5 font-medium">{domain === "equipment" ? "Equipment" : w.counterparty}</th>
                <th scope="col" className="py-1.5 font-medium">Due · valid until</th>
                <th scope="col" className="py-1.5 font-medium">State</th>
                <th scope="col" className="py-1.5 font-medium">Owner</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((i) => (
                <tr key={i.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                  <td className="py-2">
                    <Link href={`/compliance/registers/${i.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{i.ref} · {i.title}</Link>
                    <span className="block text-xs text-muted-foreground">{KIND_LABEL[domain][i.kind] ?? i.kind} · {i.department}{i.period_label ? ` · ${i.period_label}` : ""}{i.restricted ? " · restricted" : ""}</span>
                  </td>
                  <td className="py-2 text-xs">{domain === "equipment" ? (i.equipment_ref ?? "—") : (i.counterparty ?? "—")}{i.asset ? <span className="block text-muted-foreground">{i.asset}</span> : null}</td>
                  <td className="py-2 text-xs">{fmtDate(i.due_date)}{i.expiry_date && <span className="block text-muted-foreground">valid until {fmtDate(i.expiry_date)}</span>}</td>
                  <td className="py-2 text-xs">
                    <span className={ITEM_FLAG_TONE[i.flag]}>{ITEM_FLAG_LABEL[i.flag]}</span>
                    <span className="block text-muted-foreground">{STATUS_LABEL[i.status]}</span>
                    {i.review_flag && <span className="block font-medium text-amber-800">{FLAG_LABEL[i.review_flag]}</span>}
                  </td>
                  <td className="py-2 text-xs">{i.owner_name ?? <strong className="text-red-800">no owner</strong>} <SeverityBadge s={i.severity} /></td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={5} className="py-4 text-muted-foreground">Nothing here.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      {canManage && (
        <Card title="Import from CSV (new items or status updates)">
          <RegisterImport domain={domain} kinds={Object.keys(KIND_LABEL[domain])} />
        </Card>
      )}

      {canManage && departments.length > 0 && (
        <Card title="Register an item">
          <RegisterItemForm
            domain={domain}
            departments={departments}
            assets={settings.assets}
            contracts={contracts.map((c) => ({ id: c.id, label: `${c.ref} · ${c.name}` }))}
            obligations={obligations.filter((o) => o.status === "active").map((o) => ({ id: o.id, label: `${o.ref} · ${o.title}` }))}
            permits={permits.filter((p) => !["superseded", "surrendered"].includes(p.status)).map((p) => ({ id: p.id, label: `${p.ref} · ${p.title}` }))}
            people={members.map((m) => ({ id: m.id, name: m.name }))}
            canRestrict={level(access, "registers.restricted") === "all"}
          />
        </Card>
      )}
    </div>
  );
}
