import { NextResponse } from "next/server";
import { buildXlsx, fileSlug } from "@/lib/xlsx";
import { grcCsv } from "./csv";
import type { Figures } from "./kpis";
import { csvRows, exportSheets } from "./report-export";

/** A confidential Excel or CSV download of a set of figures. */
export function figuresResponse(format: string, f: Figures, meta: { title: string; state: string; filters: string; file: string }): NextResponse {
  const at = new Date().toISOString();
  const sheets = exportSheets(f, { ...meta, at });
  const base = `mygrc-${fileSlug(meta.file)}-${at.slice(0, 10)}`;
  if (format === "xlsx") {
    const book = buildXlsx(sheets);
    return new NextResponse(new Blob([new Uint8Array(book)]), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${base}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const { header, rows } = csvRows(sheets);
  return grcCsv(`${base}.csv`, `${meta.title} — figures: ${meta.state}`, meta.filters, header, rows);
}
