import type { NextRequest } from "next/server";
import { getLegalAccess, legalLog, level } from "@/lib/legal/access";
import { getTrail, TRAIL_PAGE, type TrailEntry } from "@/lib/legal/data";
import { legalCsv, notFoundResponse } from "@/lib/legal/csv";

export const dynamic = "force-dynamic";

/** The filtered MyLegal audit trail as CSV (up to 50 pages), for owners; the export itself is recorded. */
export async function GET(req: NextRequest) {
  const access = await getLegalAccess();
  if (!access.member || level(access, "log.view") !== "all") {
    if (access.userId) await legalLog("access_denied", "export", null, null, "/legal/trail/export");
    return notFoundResponse();
  }
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const f = { event: sp.event, entity: sp.entity, q: sp.q, from: sp.from, to: sp.to };
  const all: TrailEntry[] = [];
  for (let page = 0; page < 50; page++) {
    const { rows, more } = await getTrail({ ...f, page });
    all.push(...rows);
    if (!more || rows.length < TRAIL_PAGE) break;
  }
  const filters = Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("; ");
  await legalLog("export", "audit_trail", null, null, `Audit trail CSV, ${all.length} rows${filters ? ` (${filters})` : ""}`);
  return legalCsv(
    `mylegal-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`,
    "MyLegal audit trail",
    filters,
    ["When (UTC)", "Who", "Event", "Record type", "Record id", "Ref", "Detail", "Before", "After"],
    all.map((e) => [e.at, e.actor, e.event, e.entity, e.entity_id, e.ref, e.detail, e.before ? JSON.stringify(e.before) : "", e.after ? JSON.stringify(e.after) : ""]),
  );
}
