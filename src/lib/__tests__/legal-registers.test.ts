import { describe, expect, it } from "vitest";
import { claimWaiting, letterWaiting, matchesQuery, recoveryPosition, replyState, winRate } from "@/lib/legal/registers";

describe("MyLegal claims and correspondence", () => {
  it("tracks reply deadlines only while an answer is awaited", () => {
    const today = "2026-12-07";
    expect(replyState("2026-12-05", true, today)).toBe("overdue");
    expect(replyState("2026-12-10", true, today)).toBe("due_soon");
    expect(replyState("2026-12-31", true, today)).toBe("pending");
    expect(replyState(null, true, today)).toBe("none");
    expect(replyState("2026-12-01", false, today)).toBe("done");
  });

  it("knows which claims and letters still wait for an answer", () => {
    expect(claimWaiting("negotiating")).toBe(true);
    expect(claimWaiting("responded")).toBe(false);
    expect(claimWaiting("escalated")).toBe(false);
    expect(letterWaiting("awaiting_reply")).toBe(true);
    expect(letterWaiting("no_reply_needed")).toBe(false);
  });
});

describe("MyLegal enforcement", () => {
  it("compares recovered with awarded per currency, never mixing currencies", () => {
    const lines = recoveryPosition(
      [
        { award_direction: "in_favour", currency: "XAF", amount_awarded: 1_000_000, costs_awarded: 100_000 },
        { award_direction: "against_company", currency: "XAF", amount_awarded: 500_000, costs_awarded: null },
        { award_direction: "in_favour", currency: "EUR", amount_awarded: 2_000, costs_awarded: null },
      ],
      [
        { direction: "company_receives", status: "signed", currency: "XAF", amount: 400_000 },
        { direction: "company_receives", status: "proposed", currency: "XAF", amount: 999_999 },
      ],
      [
        { status: "done", currency: "XAF", amount_recovered: 750_000, cost_amount: 50_000 },
        { status: "planned", currency: "XAF", amount_recovered: null, cost_amount: 20_000 },
        { status: "cancelled", currency: "XAF", amount_recovered: null, cost_amount: 99_000 },
        { status: "done", currency: "EUR", amount_recovered: 2_500, cost_amount: null },
      ],
    );
    expect(lines.map((l) => l.currency)).toEqual(["EUR", "XAF"]);
    const xaf = lines.find((l) => l.currency === "XAF")!;
    expect(xaf.due).toBe(1_500_000);
    expect(xaf.recovered).toBe(750_000);
    expect(xaf.outstanding).toBe(750_000);
    expect(xaf.costs).toBe(70_000);
    expect(xaf.rate).toBe(0.5);
    const eur = lines.find((l) => l.currency === "EUR")!;
    expect(eur.outstanding).toBe(0);
    expect(eur.rate).toBe(1);
  });
});

describe("MyLegal knowledge", () => {
  it("computes a success rate on decided cases only", () => {
    expect(winRate([{ outcome: "won", matters: 3 }, { outcome: "lost", matters: 1 }, { outcome: "settled", matters: 5 }])).toBe(0.75);
    expect(winRate([{ outcome: "partial", matters: 2 }, { outcome: "dismissed", matters: 2 }])).toBe(0.25);
    expect(winRate([{ outcome: "settled", matters: 4 }])).toBeNull();
  });

  it("matches every search word across the lesson's text and tags", () => {
    const l = { title: "Answer demand letters early", lesson: "Reply within 8 days", context: "Supplier claim", recommendation: null, tags: ["OHADA", "suppliers"], category: "Commercial" };
    expect(matchesQuery(l, "demand ohada")).toBe(true);
    expect(matchesQuery(l, "commercial supplier")).toBe(true);
    expect(matchesQuery(l, "labour")).toBe(false);
    expect(matchesQuery(l, "  ")).toBe(true);
  });
});
