import { NextResponse, type NextRequest } from "next/server";
import { getLegalAccess, legalLog } from "@/lib/legal/access";
import { listDeadlines } from "@/lib/legal/data";
import { buildIcs } from "@/lib/legal/calendar";
import { notFoundResponse } from "@/lib/legal/csv";

export const dynamic = "force-dynamic";

/** Redacted calendar file (CAL-04): reference and kind of date only; recorded in the trail. */
export async function GET(req: NextRequest) {
  const access = await getLegalAccess();
  if (!access.member) {
    if (access.userId) await legalLog("access_denied", "export", null, null, "/legal/calendar/ics");
    return notFoundResponse();
  }
  const mine = req.nextUrl.searchParams.get("mine") === "1";
  const items = (await listDeadlines({ fromIso: new Date(Date.now() - 7 * 864e5).toISOString() })).filter(
    (d) => d.status === "scheduled" && d.matter_stage !== "closed" && (!mine || d.owner_id === access.userId),
  );
  await legalLog("export", "legal_deadlines", null, null, `Calendar file (.ics), ${items.length} dates${mine ? ", mine" : ""}`);
  const body = buildIcs(
    items.map((d) => ({ id: d.id, matterRef: d.matter_ref, kind: d.kind, due_at: d.due_at, all_day: d.all_day, timezone: d.timezone, verified: !!d.verified_by })),
    new Date().toISOString(),
    `${req.nextUrl.origin}/legal/calendar`,
  );
  return new NextResponse(body, {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="mylegal-deadlines.ics"', "Cache-Control": "no-store" },
  });
}
