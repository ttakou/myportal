import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLegalAccess, legalLog } from "@/lib/legal/access";
import { notFoundResponse } from "@/lib/legal/csv";

export const dynamic = "force-dynamic";

/** A request attachment, corporate paper or library file: access checked by the database, event logged, 60-second link. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await getLegalAccess();
  if (!access.member || !/^[0-9a-f-]{36}$/i.test(id)) {
    if (access.userId) await legalLog("access_denied", "legal_files", null, null, `/legal/files/${id}/download`);
    return notFoundResponse();
  }
  const supabase = createClient();
  const { data: f } = await supabase.from("legal_files").select("id, storage_path, original_filename").eq("id", id).maybeSingle();
  if (!f) {
    await legalLog("access_denied", "legal_files", id, null, "Download refused (no access)");
    return notFoundResponse();
  }
  const inline = req.nextUrl.searchParams.get("inline") === "1";
  const { error } = await supabase.rpc("legal_file_event", { p_file: f.id, p_event: inline ? "preview" : "download", p_detail: String(f.original_filename) });
  if (error) return notFoundResponse();
  const admin = createAdminClient();
  if (!admin) return new NextResponse("Document storage is not configured.", { status: 503 });
  const { data: signed } = await admin.storage.from("legal-docs").createSignedUrl(String(f.storage_path), 60, inline ? undefined : { download: String(f.original_filename) });
  if (!signed) return new NextResponse("The file could not be retrieved.", { status: 502 });
  return NextResponse.redirect(signed.signedUrl, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
