import { describe, expect, it } from "vitest";
import { formatBytes, mimeOf, precheck, safeName, sniff } from "@/lib/legal/documents";

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0x20)]);

describe("MyLegal documents", () => {
  it("accepts only office, PDF, image, mail and text files up to 50 MB", () => {
    expect(precheck("Summons.PDF", 1000)).toBeNull();
    expect(precheck("brief.docx", 1000)).toBeNull();
    expect(precheck("tool.exe", 1000)).toMatch(/not accepted/);
    expect(precheck("noext", 1000)).toMatch(/not accepted/);
    expect(precheck("big.pdf", 51 * 1024 * 1024)).toMatch(/50 MB/);
    expect(precheck("empty.pdf", 0)).toMatch(/empty/);
    expect(mimeOf("a.xlsx")).toContain("spreadsheetml");
  });

  it("checks that the stored bytes match the extension", () => {
    expect(sniff(bytes(0x25, 0x50, 0x44, 0x46), "a.pdf")).toBeNull();
    expect(sniff(bytes(0x50, 0x4b, 0x03, 0x04), "a.docx")).toBeNull();
    expect(sniff(bytes(0x4d, 0x5a), "renamed.pdf")).toMatch(/does not match/);
    expect(sniff(new TextEncoder().encode("Hello, court"), "note.txt")).toBeNull();
    expect(sniff(new Uint8Array([0x41, 0x00, 0x42]), "bin.txt")).toMatch(/does not match/);
  });

  it("makes storage-safe names and readable sizes", () => {
    expect(safeName("Conclusions d'appel (v2).PDF")).toBe("Conclusions-d-appel-v2.pdf");
    expect(formatBytes(2_500_000)).toBe("2.4 MB");
  });
});
