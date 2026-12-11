import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildIcs } from "@/lib/compliance/completion";

export const dynamic = "force-dynamic";

/**
 * Personal MyCompliance calendar (CMP-CAL-006): an iCalendar feed for Outlook.
 * The secret link is hashed and looked up by the database, which returns only
 * the holder's own open deadlines, by reference, while they still hold access.
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const raw = token.replace(/\.ics$/i, "");
  if (!/^[0-9a-f]{48}$/.test(raw)) return new NextResponse("Not found", { status: 404 });
  const admin = createAdminClient();
  if (!admin) return new NextResponse("Not configured", { status: 503 });
  const hash = createHash("sha256").update(raw).digest("hex");
  const { data, error } = await admin.rpc("cmp_calendar_feed", { p_token_hash: hash });
  if (error) return new NextResponse("Unavailable", { status: 503 });
  const base = new URL(req.url).origin;
  const body = buildIcs((data ?? []) as { uid: string; due: string; summary: string; url: string }[], base);
  return new NextResponse(body, {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "private, max-age=900", "Content-Disposition": 'inline; filename="mycompliance.ics"' },
  });
}
