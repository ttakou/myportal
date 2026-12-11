import { describe, expect, it } from "vitest";
import { buildIcs, campaignProgress, foldIcsLine, replyFlag } from "@/lib/compliance/completion";

const today = "2026-12-11";

describe("assessment progress", () => {
  it("keeps self-assessment completion separate from review and certification", () => {
    expect(campaignProgress([{ status: "open" }, { status: "returned" }, { status: "submitted" }, { status: "reviewed" }, { status: "certified" }])).toEqual({ total: 5, selfAssessed: 3, reviewed: 2, certified: 1 });
    expect(campaignProgress([])).toEqual({ total: 0, selfAssessed: 0, reviewed: 0, certified: 0 });
  });
});

describe("regulator replies", () => {
  it("flags open letters whose reply is late or due soon", () => {
    expect(replyFlag({ status: "open", response_required: true, response_due: "2026-12-10" }, today)).toBe("late");
    expect(replyFlag({ status: "open", response_required: true, response_due: "2026-12-15" }, today)).toBe("soon");
    expect(replyFlag({ status: "open", response_required: true, response_due: "2027-01-30" }, today)).toBe("ok");
    expect(replyFlag({ status: "answered", response_required: true, response_due: "2026-12-01" }, today)).toBe("none");
    expect(replyFlag({ status: "open", response_required: false, response_due: null }, today)).toBe("none");
  });
});

describe("calendar feed", () => {
  it("writes all-day events with references only, escaped and folded", () => {
    const ics = buildIcs(
      [
        { uid: "occ-1", due: "2026-12-31", summary: "Compliance activity due · OBL-0001 · Q4, 2026; final", url: "/compliance/occurrences/1" },
        { uid: "bad", due: "not-a-date", summary: "x", url: "/x" },
      ],
      "https://portal.example",
      new Date("2026-12-11T10:00:00Z"),
    );
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101\r\n");
    expect(ics).toContain("SUMMARY:Compliance activity due · OBL-0001 · Q4\\, 2026\\; final");
    expect(ics).toContain("DTSTAMP:20261211T100000Z");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    for (const line of ics.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
  });
  it("folds long lines with a leading space", () => {
    const folded = foldIcsLine("X".repeat(160));
    expect(folded.split("\r\n").map((l) => l.length)).toEqual([75, 75, 12]);
    expect(folded.split("\r\n")[1].startsWith(" ")).toBe(true);
  });
});
