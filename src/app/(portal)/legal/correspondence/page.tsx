import Link from "next/link";
import { legalLog, level, requireLegalCap } from "@/lib/legal/access";
import { listLegalMembers, listLetters } from "@/lib/legal/data";
import { CHANNEL_LABEL, LETTER_STATUS_LABEL, letterWaiting, replyState, REPLY_STATE_TONE } from "@/lib/legal/registers";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, ConfidentialityTag, fmtDate } from "../_components/ui";
import { LetterForm } from "../_components/register-forms";

/** The legal mail register: every incoming and outgoing legal letter, numbered, with reply deadlines. */
export default async function Correspondence({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const sp = await searchParams;
  const access = await requireLegalCap("/legal/correspondence", "correspondence.view");
  const [letters, members] = await Promise.all([listLetters(), listLegalMembers()]);
  await legalLog("view", "legal_correspondence", null, null, "Opened the correspondence register");
  const canAdd = level(access, "correspondence.manage") !== "none";
  const today = new Date().toISOString().slice(0, 10);
  const view = sp.view ?? "waiting";
  const q = (sp.q ?? "").trim().toLowerCase();
  const waiting = letters.filter((l) => letterWaiting(l.status));
  const overdue = waiting.filter((l) => replyState(l.response_due, true, today) === "overdue");
  const soon = waiting.filter((l) => replyState(l.response_due, true, today) === "due_soon");
  const base =
    view === "waiting" ? waiting : view === "overdue" ? overdue : view === "incoming" ? letters.filter((l) => l.direction === "incoming") : view === "outgoing" ? letters.filter((l) => l.direction === "outgoing") : view === "mine" ? letters.filter((l) => l.handled_by === access.userId) : letters;
  const shown = base.filter((l) => !q || `${l.ref} ${l.subject} ${l.correspondent} ${l.their_ref ?? ""} ${l.matter_ref ?? ""} ${l.claim_ref ?? ""}`.toLowerCase().includes(q));
  const tab = (k: string, t: string) => (
    <Link key={k} href={`/legal/correspondence?view=${k}`} aria-current={view === k ? "page" : undefined} className={`rounded-full border px-3 py-1 text-xs ${view === k ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground"}`}>{t}</Link>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Legal correspondence</h1>
        <p className="text-sm text-muted-foreground">
          Incoming letters are numbered IN-year-nnn and outgoing ones OUT-year-nnn. A reply is registered against the letter it answers, which then shows as answered. The person handling a letter is reminded 7, 3 and 1 day before the reply date, then weekly.
          {level(access, "correspondence.view") === "assigned" && " You see the letters you registered or handle, and those of the cases you work on."}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Awaiting a reply" value={waiting.length} note="open letters" tone="info" href="/legal/correspondence?view=waiting" />
        <StatTile label="Replies overdue" value={overdue.length} note="reply date passed" tone={alertTone(overdue.length, "bad")} href="/legal/correspondence?view=overdue" />
        <StatTile label="Due in 7 days" value={soon.length} note="prepare the answer" tone={alertTone(soon.length, "watch")} />
        <StatTile label="Mine" value={letters.filter((l) => l.handled_by === access.userId && letterWaiting(l.status)).length} note="waiting, handled by me" tone="people" href="/legal/correspondence?view=mine" />
      </div>
      <Card
        title={`Register · ${shown.length}`}
        actions={
          <form className="flex items-center gap-2" action="/legal/correspondence">
            <input type="hidden" name="view" value={view} />
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Search…" className="rounded-md border px-2 py-1 text-sm" />
          </form>
        }
      >
        <div className="mb-3 flex flex-wrap gap-2">{[tab("waiting", "Awaiting reply"), tab("overdue", "Overdue"), tab("mine", "Handled by me"), tab("incoming", "Incoming"), tab("outgoing", "Outgoing"), tab("all", "All")]}</div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Ref</th>
                <th scope="col" className="py-1.5 font-medium">From / to · subject</th>
                <th scope="col" className="py-1.5 font-medium">Date</th>
                <th scope="col" className="py-1.5 font-medium">Reply due</th>
                <th scope="col" className="py-1.5 font-medium">Status</th>
                <th scope="col" className="py-1.5 font-medium">Handled by</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((l) => {
                const rs = replyState(l.response_due, letterWaiting(l.status), today);
                return (
                  <tr key={l.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                    <td className="py-2 font-mono text-xs">
                      <span className={`mr-1 inline-block rounded px-1 font-sans text-[10px] font-semibold ${l.direction === "incoming" ? "bg-blue-100 text-blue-900" : "bg-violet-100 text-violet-900"}`}>{l.direction === "incoming" ? "IN" : "OUT"}</span>
                      {l.ref}
                    </td>
                    <td className="py-2">
                      <Link href={`/legal/correspondence/${l.id}`} className="font-medium hover:underline after:absolute after:inset-0 after:content-['']">{l.correspondent} — {l.subject}</Link>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        {CHANNEL_LABEL[l.channel]}{l.their_ref ? ` · their ref ${l.their_ref}` : ""}{l.matter_ref ? ` · ${l.matter_ref}` : ""}{l.claim_ref ? ` · ${l.claim_ref}` : ""}{l.reply_to_ref ? ` · answers ${l.reply_to_ref}` : ""} <ConfidentialityTag value={l.confidentiality} />
                      </span>
                    </td>
                    <td className="py-2 text-xs">{fmtDate(l.logged_on)}</td>
                    <td className={`py-2 text-xs ${REPLY_STATE_TONE[rs]}`}>{l.response_due ? fmtDate(l.response_due) : "—"}{rs === "overdue" ? " — overdue" : ""}</td>
                    <td className="py-2 text-xs">{LETTER_STATUS_LABEL[l.status]}{l.responded_on ? ` ${fmtDate(l.responded_on)}` : ""}</td>
                    <td className="py-2 text-xs">{l.handled_by_name ?? "—"}</td>
                  </tr>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={6} className="py-3 text-muted-foreground">Nothing here.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {canAdd && (
        <Card title="Register a letter">
          <LetterForm people={members.map((m) => ({ id: m.id, name: m.name }))} me={access.userId} />
        </Card>
      )}
    </div>
  );
}
