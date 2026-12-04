import { NextResponse } from "next/server";

type Cell = string | number | null | undefined;

/** Neutralise spreadsheet formulas and quote every cell. */
function esc(v: Cell): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** A confidential CSV: classification, export time and filters on top, then the rows. */
export function grcCsv(filename: string, title: string, filters: string, header: string[], rows: Cell[][]): NextResponse {
  const lines: Cell[][] = [
    ["CONFIDENTIAL — MyGRC — internal use only"],
    [title],
    [`Exported ${new Date().toISOString()} (UTC)`],
    [`Filters: ${filters || "none"}`],
    [],
    header,
    ...rows,
  ];
  const body = "﻿" + lines.map((r) => r.map(esc).join(",")).join("\r\n");
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export const notFoundResponse = () => new NextResponse("Not found", { status: 404 });
