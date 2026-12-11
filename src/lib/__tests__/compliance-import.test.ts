import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { checkRows, excelDate, parseDate, readCsv, readXlsx, type ImportContext } from "@/lib/compliance/import";

const ctx = (): ImportContext => ({
  departments: ["Finance", "HSE"],
  categories: ["Tax & customs", "HSE & environment"],
  people: [{ id: "u1", name: "Awa Bello", email: "awa@example.com" }, { id: "u2", name: "Jean Mbarga", email: "jean@example.com" }],
  existing: new Set(["annual tax return|finance"]),
  clauses: new Map([["src-0001|art. 12", "c1"]]),
});

describe("MyCompliance import — reading files", () => {
  it("reads a CSV with quotes and semicolons", () => {
    const rows = readCsv('Title;Department;Frequency;First due date\n"VAT; monthly";Finance;monthly;15/01/2027\n\n');
    expect(rows).toEqual([{ title: "VAT; monthly", department: "Finance", frequency: "monthly", first_due: "15/01/2027" }]);
  });

  it("reads the first sheet of an .xlsx with shared strings and date serials", async () => {
    const zip = new JSZip();
    zip.file("xl/sharedStrings.xml", '<sst><si><t>Title</t></si><si><t>First due</t></si><si><r><t>VAT </t></r><r><t>&amp; duties</t></r></si></sst>');
    zip.file(
      "xl/worksheets/sheet1.xml",
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>46402</v></c></row></sheetData></worksheet>',
    );
    const rows = await readXlsx(await zip.generateAsync({ type: "uint8array" }));
    expect(rows).toEqual([{ title: "VAT & duties", first_due: "2027-01-15" }]);
  });

  it("converts dates", () => {
    expect(excelDate(46402)).toBe("2027-01-15");
    expect(parseDate("2027-01-15")).toBe("2027-01-15");
    expect(parseDate("5/3/2027")).toBe("2027-03-05");
    expect(parseDate("31/02/2027")).toBe("bad");
    expect(parseDate("")).toBeNull();
  });
});

describe("MyCompliance import — validation", () => {
  it("accepts a good row, matching people by e-mail or name and the clause", () => {
    const [r] = checkRows([{ title: "Monthly VAT", department: "finance", category: "Tax & customs", frequency: "Monthly", first_due: "2027-01-15", owner: "awa@example.com", reviewer: "Jean Mbarga", source_ref: "SRC-0001", clause_ref: "Art. 12" }], ctx());
    expect(r.status).toBe("valid");
    expect(r.data).toMatchObject({ department: "Finance", frequency: "monthly", owner_id: "u1", reviewer_id: "u2", clause_id: "c1", first_due: "2027-01-15", severity: "medium" });
  });

  it("reports invalid rows with every reason", () => {
    const [r] = checkRows([{ title: "X", department: "Legal", category: "Other", frequency: "fortnightly", owner: "nobody@example.com" }], ctx());
    expect(r.status).toBe("invalid");
    expect(r.errors.length).toBeGreaterThanOrEqual(5);
    expect(r.line).toBe(2);
  });

  it("detects duplicates against the register and within the file", () => {
    const base = { department: "Finance", category: "Tax & customs", frequency: "annual", first_due: "2027-03-31" };
    const out = checkRows([{ ...base, title: "Annual tax return" }, { ...base, title: "Payroll tax" }, { ...base, title: "payroll  tax" }], ctx());
    expect(out.map((o) => o.status)).toEqual(["duplicate", "valid", "duplicate"]);
  });
});
