import { describe, expect, it } from "vitest";
import { bucketOf, buildIcs, isOverdue, localDay, localTime, parseReminderDays, toInstant } from "@/lib/legal/calendar";

describe("MyLegal court calendar", () => {
  it("stores local Douala times as UTC instants and reads them back as entered", () => {
    const iso = toInstant("2026-12-11", "09:00", false)!;
    expect(iso).toBe("2026-12-11T08:00:00.000Z");
    expect(localDay(iso)).toBe("2026-12-11");
    expect(localTime(iso)).toBe("09:00");
    const allDay = toInstant("2026-12-31", null, true)!;
    expect(localDay(allDay)).toBe("2026-12-31");
    expect(toInstant("2026-12-11", null, false)).toBeNull();
    expect(toInstant("11/12/2026", "09:00", false)).toBeNull();
  });

  it("sorts deadlines into agenda buckets and flags overdue required ones only", () => {
    const d = (day: string, extra = {}) => ({ due_at: toInstant(day, null, true)!, timezone: "Africa/Douala", status: "scheduled" as const, required: true, verified_by: null, ...extra });
    const today = "2026-12-04";
    expect(bucketOf(d("2026-12-03"), today)).toBe("overdue");
    expect(bucketOf(d("2026-12-04"), today)).toBe("today");
    expect(bucketOf(d("2026-12-10"), today)).toBe("week");
    expect(bucketOf(d("2026-12-30"), today)).toBe("month");
    expect(bucketOf(d("2027-02-01"), today)).toBe("later");
    expect(bucketOf(d("2026-12-03", { status: "completed" }), today)).toBe("closed");
    expect(isOverdue(d("2026-12-03"), today)).toBe(true);
    expect(isOverdue(d("2026-12-03", { required: false }), today)).toBe(false);
  });

  it("reads reminder days", () => {
    expect(parseReminderDays("1, 30 7;15 3 7")).toEqual([30, 15, 7, 3, 1]);
    expect(parseReminderDays("")).toEqual([]);
    expect(parseReminderDays("7, -1")).toBeNull();
    expect(parseReminderDays("abc")).toBeNull();
  });

  it("exports a redacted calendar: reference and kind only", () => {
    const ics = buildIcs(
      [{ id: "u1", matterRef: "LEG-2026-001", kind: "hearing", due_at: "2026-12-11T08:00:00.000Z", all_day: false, timezone: "Africa/Douala", verified: false }],
      "2026-12-04T10:00:00.000Z",
      "https://portal/legal",
    );
    expect(ics).toContain("SUMMARY:Hearing — LEG-2026-001 (unverified)");
    expect(ics).toContain("DTSTART:20261211T080000Z");
    expect(ics).toContain("CLASS:CONFIDENTIAL");
    expect(ics.split("\r\n")[0]).toBe("BEGIN:VCALENDAR");
  });
});
