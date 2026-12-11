/**
 * Obligation import (CMP-REG-003): read the first sheet of an .xlsx (or a
 * .csv) into rows, then validate each row and detect duplicates. Pure: used in
 * the browser to read the file and on the server to validate again before
 * anything is created.
 */
import JSZip from "jszip";

export const IMPORT_COLUMNS = [
  "title",
  "category",
  "department",
  "frequency",
  "first_due",
  "severity",
  "owner",
  "deputy",
  "reviewer",
  "authority",
  "description",
  "evidence_criteria",
  "effective_from",
  "effective_to",
  "mandatory",
  "source_ref",
  "clause_ref",
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];
export type ImportRow = Partial<Record<ImportColumn, string>>;
const DATE_COLUMNS = new Set<string>(["first_due", "effective_from", "effective_to"]);

const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join("");
const colIndex = (ref: string) => {
  const letters = ref.replace(/\d+/g, "").toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Excel serial date (1900 system) → YYYY-MM-DD. */
export function excelDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  return new Date(ms).toISOString().slice(0, 10);
}

/** Normalise a header ("First due date", "first_due") to a column key. */
export function headerKey(h: string): ImportColumn | null {
  const k = h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const alias: Record<string, ImportColumn> = {
    obligation: "title",
    name: "title",
    first_due_date: "first_due",
    due_date: "first_due",
    owner_email: "owner",
    deputy_email: "deputy",
    reviewer_email: "reviewer",
    evidence: "evidence_criteria",
    evidence_required: "evidence_criteria",
    source: "source_ref",
    clause: "clause_ref",
  };
  if ((IMPORT_COLUMNS as readonly string[]).includes(k)) return k as ImportColumn;
  return alias[k] ?? null;
}

function toRows(grid: string[][]): ImportRow[] {
  const [head, ...body] = grid;
  if (!head) return [];
  const keys = head.map((h) => headerKey(h ?? ""));
  return body
    .filter((r) => r.some((c) => (c ?? "").trim() !== ""))
    .map((r) => {
      const o: ImportRow = {};
      keys.forEach((k, i) => {
        if (k) o[k] = (r[i] ?? "").trim();
      });
      return o;
    });
}

/** Read the first worksheet of an .xlsx file. */
export async function readXlsx(data: ArrayBuffer | Uint8Array): Promise<ImportRow[]> {
  const zip = await JSZip.loadAsync(data);
  const shared: string[] = [];
  const ss = zip.file("xl/sharedStrings.xml");
  if (ss) for (const m of (await ss.async("string")).matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(texts(m[1]));
  const sheetName = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))[0];
  if (!sheetName) throw new Error("No worksheet found in this file.");
  const xml = await zip.file(sheetName)!.async("string");
  const grid: string[][] = [];
  const raw: (number | null)[][] = [];
  for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    const nums: (number | null)[] = [];
    for (const c of row[1].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const inner = c[2] ?? "";
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const type = /t="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      const idx = ref ? colIndex(ref) : cells.length;
      let value = "";
      let num: number | null = null;
      if (type === "s" && v != null) value = shared[Number(v)] ?? "";
      else if (type === "inlineStr") value = texts(inner);
      else if (type === "b") value = v === "1" ? "true" : "false";
      else if (v != null) {
        value = decode(v);
        if (type !== "str" && /^-?\d+(\.\d+)?$/.test(value)) num = Number(value);
      }
      cells[idx] = value;
      nums[idx] = num;
    }
    grid.push(Array.from(cells, (x) => x ?? ""));
    raw.push(nums);
  }
  // Date columns may hold Excel serial numbers.
  const head = (grid[0] ?? []).map((h) => headerKey(h));
  for (let r = 1; r < grid.length; r++) {
    head.forEach((k, i) => {
      if (k && DATE_COLUMNS.has(k) && raw[r][i] != null && raw[r][i]! > 59 && raw[r][i]! < 2958465) grid[r][i] = excelDate(raw[r][i]!);
    });
  }
  return toRows(grid);
}

/** Read a CSV (comma or semicolon separated, quoted fields). */
export function readCsv(text: string): ImportRow[] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const grid: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); grid.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); grid.push(row); }
  return toRows(grid);
}

const FREQ: Record<string, string> = {
  once: "once", "one-off": "once", oneoff: "once", daily: "daily", weekly: "weekly", monthly: "monthly", quarterly: "quarterly",
  semiannual: "semiannual", "semi-annual": "semiannual", "half-yearly": "semiannual", halfyearly: "semiannual",
  annual: "annual", yearly: "annual", event: "event", "event-triggered": "event",
};
const SEV = ["low", "medium", "high", "critical"];

/** Accept YYYY-MM-DD or DD/MM/YYYY; returns ISO or null. */
export function parseDate(v: string | undefined): string | null | "bad" {
  const s = (v ?? "").trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) {
    const d = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(s);
    if (d) m = [s, d[3], d[2].padStart(2, "0"), d[1].padStart(2, "0")] as unknown as RegExpExecArray;
  }
  if (!m) return "bad";
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  return Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) || new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) !== iso ? "bad" : iso;
}

export interface ImportContext {
  departments: string[];
  categories: string[];
  /** MyCompliance members, matched by e-mail or full name (case-insensitive). */
  people: { id: string; name: string; email: string | null }[];
  /** Existing obligations ("title|department", lower case) for duplicate detection. */
  existing: Set<string>;
  /** Clauses by "SOURCE_REF|clause_ref" (lower case) → clause id. */
  clauses: Map<string, string>;
}

export interface CheckedRow {
  line: number;
  title: string;
  status: "valid" | "invalid" | "duplicate";
  errors: string[];
  data?: Record<string, string>;
}

export const dupKey = (title: string, department: string) => `${title.trim().toLowerCase().replace(/\s+/g, " ")}|${department.trim().toLowerCase()}`;

/** Validate every row; the line number counts the header as line 1. */
export function checkRows(rows: ImportRow[], ctx: ImportContext): CheckedRow[] {
  const seen = new Set<string>();
  const findPerson = (v: string | undefined) => {
    const s = (v ?? "").trim().toLowerCase();
    if (!s) return { id: "" };
    const p = ctx.people.find((x) => x.email?.toLowerCase() === s || x.name.toLowerCase() === s);
    return p ? { id: p.id } : { error: `“${v}” is not on the MyCompliance access list` };
  };
  const ci = (list: string[], v: string | undefined) => list.find((x) => x.toLowerCase() === (v ?? "").trim().toLowerCase());
  return rows.map((r, i) => {
    const errors: string[] = [];
    const title = (r.title ?? "").trim();
    if (title.length < 3) errors.push("title missing (3 characters at least)");
    const department = ci(ctx.departments, r.department);
    if (!department) errors.push(`department “${r.department ?? ""}” is not in the settings`);
    const category = ci(ctx.categories, r.category);
    if (!category) errors.push(`category “${r.category ?? ""}” is not in the settings`);
    const frequency = FREQ[(r.frequency ?? "").trim().toLowerCase()];
    if (!frequency) errors.push(`frequency “${r.frequency ?? ""}” is not recognised`);
    const severity = (r.severity ?? "medium").trim().toLowerCase() || "medium";
    if (!SEV.includes(severity)) errors.push(`severity “${r.severity}” must be low, medium, high or critical`);
    const dates: Record<string, string> = {};
    for (const k of ["first_due", "effective_from", "effective_to"] as const) {
      const d = parseDate(r[k]);
      if (d === "bad") errors.push(`${k.replace("_", " ")} “${r[k]}” is not a date (YYYY-MM-DD or DD/MM/YYYY)`);
      else if (d) dates[k] = d;
    }
    if (frequency && frequency !== "event" && !dates.first_due) errors.push("first due date missing");
    const people: Record<string, string> = {};
    for (const k of ["owner", "deputy", "reviewer"] as const) {
      const p = findPerson(r[k]);
      if ("error" in p) errors.push(`${k}: ${p.error}`);
      else if (p.id) people[`${k}_id`] = p.id;
    }
    if (people.owner_id && people.owner_id === people.deputy_id) errors.push("the deputy must differ from the owner");
    let clause = "";
    if ((r.source_ref ?? "").trim() || (r.clause_ref ?? "").trim()) {
      clause = ctx.clauses.get(`${(r.source_ref ?? "").trim().toLowerCase()}|${(r.clause_ref ?? "").trim().toLowerCase()}`) ?? "";
      if (!clause) errors.push(`clause “${r.source_ref ?? ""} ${r.clause_ref ?? ""}” not found in the legal register`);
    }
    if (errors.length) return { line: i + 2, title: title || "—", status: "invalid", errors };
    const key = dupKey(title, department!);
    if (ctx.existing.has(key)) return { line: i + 2, title, status: "duplicate", errors: ["already in the register (same title and department)"] };
    if (seen.has(key)) return { line: i + 2, title, status: "duplicate", errors: ["appears twice in this file"] };
    seen.add(key);
    const mandatory = !["no", "false", "0", "discretionary"].includes((r.mandatory ?? "").trim().toLowerCase());
    return {
      line: i + 2,
      title,
      status: "valid",
      errors: [],
      data: {
        title,
        category: category!,
        department: department!,
        frequency: frequency!,
        severity,
        authority: (r.authority ?? "").trim(),
        description: (r.description ?? "").trim(),
        evidence_criteria: (r.evidence_criteria ?? "").trim(),
        mandatory: String(mandatory),
        clause_id: clause,
        ...dates,
        ...people,
      },
    };
  });
}

/** A template the owner can fill in Excel (CSV, opens directly). */
export function templateCsv(): string {
  return [
    IMPORT_COLUMNS.join(","),
    "Monthly VAT return,Tax & customs,Finance,monthly,2027-01-15,high,owner@example.com,,reviewer@example.com,DGI,File the VAT return,DGI receipt,,,yes,SRC-0001,Art. 12",
  ].join("\r\n");
}
