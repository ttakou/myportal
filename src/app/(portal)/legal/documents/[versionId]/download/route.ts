import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLegalAccess, legalLog } from "@/lib/legal/access";
import { notFoundResponse } from "@/lib/legal/csv";

export const dynamic = "force-dynamic";

/**
 * DOC-03: download or view one version. The database decides whether the
 * user may see it (matter access + privilege); a refusal looks like "not
 * found" and is logged. Allowed access is a custody event, then a link valid
 * for 60 seconds is handed out — the file itself is never public.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ versionId: string }> }) {
  const { versionId } = await params;
  const access = await getLegalAccess();
  if (!access.member || !/^[0-9a-f-]{36}$/i.test(versionId)) {
    if (access.userId) await legalLog("access_denied", "legal_document_versions", null, null, `/legal/documents/${versionId}/download`);
    return notFoundResponse();
  }
  const supabase = createClient();
  const { data: v } = await supabase
    .from("legal_document_versions")
    .select("id, version, storage_path, original_filename, document:legal_documents(id, ref, disposed_at)")
    .eq("id", versionId)
    .maybeSingle();
  const doc = (Array.isArray(v?.document) ? v?.document[0] : v?.document) as { id: string; ref: string; disposed_at: string | null } | undefined;
  if (!v || !doc) {
    await legalLog("access_denied", "legal_document_versions", versionId, null, "Download refused (no access)");
    return notFoundResponse();
  }
  if (doc.disposed_at) return new NextResponse("This document has been disposed of under the retention rules.", { status: 410 });
  const inline = req.nextUrl.searchParams.get("inline") === "1";
  const { error: logErr } = await supabase.rpc("legal_custody", {
    p_document: doc.id,
    p_version: v.id,
    p_event: inline ? "preview" : "download",
    p_detail: `${doc.ref} v${v.version} · ${v.original_filename}`,
  });
  if (logErr) return notFoundResponse();
  const admin = createAdminClient();
  if (!admin) return new NextResponse("Document storage is not configured.", { status: 503 });
  const { data: signed, error } = await admin.storage.from("legal-docs").createSignedUrl(String(v.storage_path), 60, inline ? undefined : { download: String(v.original_filename) });
  if (error || !signed) return new NextResponse("The file could not be retrieved.", { status: 502 });
  return NextResponse.redirect(signed.signedUrl, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
