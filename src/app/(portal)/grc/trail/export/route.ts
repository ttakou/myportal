import type { NextRequest } from "next/server";
import { getGrcAccess, grcLog, level } from "@/lib/grc/access";
import { getTrail, TRAIL_PAGE, type TrailEntry } from "@/lib/grc/data";
import { grcCsv, notFoundResponse } from "@/lib/grc/csv";

export const dynamic = "force-dynamic";

/** The filtered audit trail as CSV (up to 50 pages), for owners; the export itself is recorded. */
export async function GET(req: NextRequest) {
  const access = await getGrcAccess();
  if (!access.member || level(access, "log.view") !== "all") {
    if (access.userId) await grcLog("access_denied", "export", null, null, "/grc/trail/export");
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
  await grcLog("export", "audit_trail", null, null, `Audit trail CSV, ${all.length} rows${filters ? ` (${filters})` : ""}`);
  return grcCsv(
    `mygrc-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`,
    "Audit trail",
    filters,
    ["When (UTC)", "Who", "Event", "Record type", "Record id", "Ref", "Detail", "Before", "After"],
    all.map((e) => [e.at, e.actor, e.event, e.entity, e.entity_id, e.ref, e.detail, e.before ? JSON.stringify(e.before) : "", e.after ? JSON.stringify(e.after) : ""]),
  );
}
