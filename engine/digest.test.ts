import { describe, it, expect } from "vitest";
import { buildDigest, type QuoteLike } from "@/lib/digest/buildDigest";
import { orderMilestones, type Milestone } from "@/lib/digest/milestones";
import { buildMcFanSvg } from "@/lib/digest/charts";
import { renderDigestHtml, renderDigestText } from "@/lib/digest/renderEmail";
import type { FinancialSnapshot, SimulationConfiguration } from "@/engine/calculator";
import { DEFAULT_SIM_CONFIG, DEFAULT_SNAPSHOT } from "@/config/sharedConfig";

const YEAR = new Date().getFullYear();

function plan(): { snapshot: FinancialSnapshot; config: SimulationConfiguration } {
  const snapshot = structuredClone(DEFAULT_SNAPSHOT);
  snapshot.share_counts.google_shares = 4000;
  snapshot.share_counts.live_stock_price = 180;
  snapshot.liquid_assets.cash_savings = 150_000;
  snapshot.retirement_assets.k401 = 400_000;
  snapshot.other_investments = [
    { name: "VTI", symbol: "VTI", shares: 500, cost_basis: 200, current_price: 270, expected_return: 7 } as any,
  ];
  const config = structuredClone(DEFAULT_SIM_CONFIG);
  config.use_equity_comp = true;
  config.concentrated_symbol = "GOOG";
  config.birth_year = YEAR - 45;
  config.career_path.exit_year = YEAR + 3;
  return { snapshot, config };
}

const quotes: Record<string, QuoteLike> = {
  GOOG: { price: 198, previousClose: 180, changePct: 0.10 },   // +10%
  VTI: { price: 272.7, previousClose: 270, changePct: 0.01 },  // +1%
};

describe("buildDigest", () => {
  it("computes a positive day move from previous closes and lists movers", () => {
    const d = buildDigest({ config: plan().config, snapshot: plan().snapshot, quotes, liveConcentratedPrice: 198 });
    expect(d.portfolio.dayChange).not.toBeNull();
    expect(d.portfolio.dayChange!).toBeGreaterThan(0);
    // GOOG 4000 sh: +$18 => +$72k; VTI 500 sh: +$2.7 => +$1.35k.
    expect(d.portfolio.dayChange!).toBeCloseTo(4000 * 18 + 500 * 2.7, -2);
    expect(d.portfolio.movers[0].symbol).toBe("GOOG"); // biggest move first
    expect(d.portfolio.concentratedSymbol).toBe("GOOG");
    expect(d.portfolio.concentrationPct).toBeGreaterThan(0);
  });

  it("frames the FI date relative to the planned exit (earliest stop, not a contradiction)", () => {
    const snapshot = structuredClone(DEFAULT_SNAPSHOT);
    snapshot.liquid_assets.cash_savings = 600_000;
    snapshot.liquid_assets.vanguard_bridge = 900_000;
    snapshot.retirement_assets.k401 = 2_200_000;
    const config = structuredClone(DEFAULT_SIM_CONFIG);
    config.birth_year = 1975;
    const exitYear = new Date().getFullYear() + 6;
    config.career_path.exit_year = exitYear;
    config.career_path.exit_month = 2;
    config.spending.monthly_lifestyle = 5000;
    const d = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198 });
    // Funded well before the chosen exit → the FI date must read as "ahead of plan",
    // never as a bare date that looks like it contradicts the exit year.
    expect(d.fiDate).toBeTruthy();
    const fiYear = Number(d.fiDate!.split(" ")[1]);
    expect(fiYear).toBeLessThan(exitYear);
    expect(d.plan.reassurance).toContain(`before your planned ${exitYear} exit`);
    expect(d.plan.reassurance).not.toContain("pencils out by");
  });

  it("flags heavy concentration and surfaces framing + a holdings note", () => {
    const d = buildDigest({ config: plan().config, snapshot: plan().snapshot, quotes, liveConcentratedPrice: 198 });
    expect(d.keepInMind.some((k) => k.includes("GOOG"))).toBe(true);
    expect(d.framing.seasonName.length).toBeGreaterThan(0);
    expect(d.holdingsNotes.some((h) => h.includes("GOOG"))).toBe(true);
  });

  it("handles missing previous closes (no market data) without throwing", () => {
    const noPrev: Record<string, QuoteLike> = {
      GOOG: { price: 180, previousClose: null, changePct: null },
      VTI: { price: 270, previousClose: null, changePct: null },
    };
    const d = buildDigest({ config: plan().config, snapshot: plan().snapshot, quotes: noPrev, liveConcentratedPrice: 180 });
    expect(d.portfolio.dayChange).toBeNull();
    expect(d.holdingsNotes[0]).toMatch(/quiet session/i);
  });

  it("renders email HTML and text without leaving unfilled placeholders", () => {
    const d = buildDigest({ config: plan().config, snapshot: plan().snapshot, quotes, liveConcentratedPrice: 198 });
    const html = renderDigestHtml(d, { appUrl: "https://example.app" });
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("investable");
    expect(html).not.toContain("undefined");
    const text = renderDigestText(d);
    expect(text).toContain("THE ROUNDUP:");
    expect(text).toContain("THE MONEY:");
    expect(text).toContain("THE MARKET & THE MONTHS AHEAD:");
    expect(text).toContain("THOUGHT FOR THE DAY:");
  });

  it("renders email-safe meter visuals (gauge, concentration split, movers) with no SVG/data-URIs", () => {
    const d = buildDigest({ config: plan().config, snapshot: plan().snapshot, quotes, liveConcentratedPrice: 198, previous: { mcSuccess: 0.9 } });
    const html = renderDigestHtml(d, { appUrl: "https://example.app" });
    // Funding-odds gauge + concentration split bar are present and labeled.
    expect(html).toContain("Funding odds");
    expect(html).toContain("Diversified");
    expect(html).toContain("Today's holding moves");
    // Email-safe: charts are table/bgcolor only — never SVG, canvas, or data: image URIs
    // (Gmail/Outlook strip those).
    expect(html).not.toMatch(/<svg|<canvas|src=["']data:/i);
    // Bars use bgcolor cells.
    expect(html).toMatch(/bgcolor=/i);
  });

  it("exposes Monte Carlo percentile bands and builds a text-free fan-chart SVG", () => {
    const d = buildDigest({ config: plan().config, snapshot: plan().snapshot, quotes, liveConcentratedPrice: 198 });
    expect(d.monteCarlo.bands.length).toBeGreaterThanOrEqual(2);
    // Bands are ordered p10 <= p50 <= p90 and dated.
    for (const b of d.monteCarlo.bands) {
      expect(b.p10).toBeLessThanOrEqual(b.p90);
      expect(b.date.length).toBeGreaterThan(0);
    }
    const chart = buildMcFanSvg(d.monteCarlo.bands);
    expect(chart).not.toBeNull();
    expect(chart!.svg).toContain("<svg");
    expect(chart!.svg).toContain("<polyline"); // median line
    expect(chart!.svg).toContain("<path");     // p10–p90 band
    // No text in the SVG → the rasterizer never needs a font installed.
    expect(chart!.svg).not.toContain("<text");
    expect(chart!.meta.endYear).toBeGreaterThanOrEqual(chart!.meta.startYear);
    // Too few bands → null (never throws).
    expect(buildMcFanSvg([])).toBeNull();
    expect(buildMcFanSvg([d.monteCarlo.bands[0]])).toBeNull();
  });

  it("renders the fan-chart image block only when a source is provided", () => {
    const d = buildDigest({ config: plan().config, snapshot: plan().snapshot, quotes, liveConcentratedPrice: 198 });
    const without = renderDigestHtml(d, { appUrl: "https://example.app" });
    expect(without).not.toContain("The range of outcomes");
    const withFan = renderDigestHtml(d, { appUrl: "https://example.app", mcFan: { src: "cid:mcfan", startYear: 2026, endYear: 2060 } });
    expect(withFan).toContain("The range of outcomes");
    expect(withFan).toContain('src="cid:mcfan"');
  });

  it("produces a roundup, a market outlook, and a daily thought", () => {
    const d = buildDigest({ config: plan().config, snapshot: plan().snapshot, quotes, liveConcentratedPrice: 198 });
    expect(d.roundup.length).toBeGreaterThan(0);
    expect(d.marketOutlook.length).toBeGreaterThan(20);
    expect(d.motivation.quote.length).toBeGreaterThan(5);
    expect(d.motivation.attribution).toBeTruthy(); // deterministic default has an attribution
  });

  it("produces an editorial lede and at least one milestone", () => {
    const d = buildDigest({ config: plan().config, snapshot: plan().snapshot, quotes, liveConcentratedPrice: 198 });
    expect(d.editorial.length).toBeGreaterThan(20);
    // Plan-intact reassurance is always present.
    expect(["on-track", "tight", "shortfall"]).toContain(d.plan.health);
    expect(d.plan.headline.length).toBeGreaterThan(0);
    expect(d.plan.reassurance.length).toBeGreaterThan(20);
    // Upside is either absent or a well-formed "you could move your date up" note.
    if (d.upside) { expect(typeof d.upside.betterFiYear).toBe("number"); expect(d.upside.note).toMatch(/upside/i); }
    expect(Array.isArray(d.milestones)).toBe(true);
    // The fixture exits in 3 years with a concentrated position → there's always
    // something to mark (a season countdown, a review window, concentration, etc.).
    expect(d.milestones.length).toBeGreaterThan(0);
  });

  it("reports a Monte Carlo number and its day-over-day change", () => {
    const { snapshot, config } = plan();
    const first = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198 });
    expect(first.monteCarlo.successRate).toBeGreaterThanOrEqual(0);
    expect(first.monteCarlo.successRate).toBeLessThanOrEqual(1);
    expect(first.monteCarlo.deltaPts).toBeNull(); // no prior → first read
    expect(typeof first.metrics.mcSuccess).toBe("number");

    // Fixed seed → re-running identical inputs gives an identical number, so a
    // "yesterday" equal to today yields a 0-pt delta (signal, not sampling noise).
    const again = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, previous: { mcSuccess: first.metrics.mcSuccess } });
    expect(again.monteCarlo.deltaPts).toBeCloseTo(0, 6);

    // A worse "yesterday" → today reads as an improvement in points.
    const improved = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, previous: { mcSuccess: first.metrics.mcSuccess - 0.02 } });
    expect(improved.monteCarlo.deltaPts!).toBeCloseTo(2, 5);
  });

  it("counts the current in-progress season (no off-by-one)", () => {
    // In autumn 2026, leaving in March 2029 → autumns remaining are 2026, 2027,
    // 2028 = THIRD-to-last (the current autumn must count, even though mid-Oct is
    // behind us).
    const { snapshot, config } = plan();
    config.career_path.exit_year = 2029;
    config.career_path.exit_month = 2; // March (0-indexed)
    const d = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, now: new Date(2026, 10, 3) }); // Nov 3, 2026
    expect(d.milestones.some((m) => /third-to-last autumn/i.test(m.headline))).toBe(true);
    expect(d.milestones.some((m) => /second-to-last autumn/i.test(m.headline))).toBe(false);
  });

  it("rotates the featured milestone by day instead of repeating one (orderMilestones)", () => {
    const mk = (kind: string, headline: string, weight: number): Milestone =>
      ({ kind, headline, note: "", weight } as Milestone);
    const ms = [mk("season", "A", 80), mk("review", "B", 74), mk("concentration", "C", 62)];
    // Same set, different days → the leader cycles through all of them.
    const leaders = new Set([0, 1, 2].map((day) => orderMilestones(ms, day)[0].headline));
    expect(leaders.size).toBe(3);
    // Stable within a day; rotates to a different one the next day.
    expect(orderMilestones(ms, 10)[0].headline).toBe(orderMilestones(ms, 10)[0].headline);
    expect(orderMilestones(ms, 10)[0].headline).not.toBe(orderMilestones(ms, 11)[0].headline);
  });

  it("knows where in the calendar season today falls (late autumn ≠ start of autumn)", () => {
    const { snapshot, config } = plan();
    // Nov 24 → late autumn, ~6 days to winter.
    const lateFall = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, now: new Date(2026, 10, 24) });
    expect(lateFall.calendarSeason.name).toBe("Autumn");
    expect(lateFall.calendarSeason.phase).toBe("late");
    expect(lateFall.calendarSeason.next).toBe("Winter");
    expect(lateFall.calendarSeason.daysToNext).toBeLessThanOrEqual(10);
    // The deterministic lede must not imply the season is just beginning in late fall.
    const lede = lateFall.editorial.toLowerCase();
    expect(lede).not.toMatch(/stepping into (the )?autumn|beginning of autumn|start of autumn|leaves (just |are )?(begin|start)/);
    // Early autumn (Sep 5) reads as early.
    const earlyFall = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, now: new Date(2026, 8, 5) });
    expect(earlyFall.calendarSeason.phase).toBe("early");
  });

  it("varies the lede day to day (no more identical morning copy)", () => {
    const { snapshot, config } = plan();
    const ledes = new Set<string>();
    for (let day = 1; day <= 6; day++) {
      ledes.add(buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, now: new Date(2026, 9, day) }).editorial);
    }
    expect(ledes.size).toBeGreaterThanOrEqual(3);
    // The stale templated line must be gone for good.
    for (const l of ledes) expect(l).not.toMatch(/marker on the calendar|number isn't the headline/i);
  });

  it("reads the market regime and doesn't fake good weather", () => {
    const { snapshot, config } = plan();
    const down = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, marketTrend: { oneMonthPct: -0.08 } });
    expect(down.marketContext.regime).toBe("drawdown");
    expect(down.marketOutlook).toMatch(/down about|pullback|drawdown/i);
    // Reassuring copy must not claim the market is cooperating/rising in a drawdown.
    if (down.upside) expect(down.upside.note).not.toMatch(/cooperat/i);

    const up = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, marketTrend: { oneMonthPct: 0.08 } });
    expect(up.marketContext.regime).toBe("risk-on");
    expect(up.marketOutlook).toMatch(/up about/i);

    // No trend data → direction-neutral, never a false "cooperating."
    const unknown = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198 });
    expect(unknown.marketContext.regime).toBe("unknown");
    if (unknown.upside) expect(unknown.upside.note).not.toMatch(/cooperat/i);
  });

  it("counts winter consistently across its Dec–Feb span (no December off-by-one)", () => {
    const { snapshot, config } = plan();
    config.career_path.exit_year = 2029;
    config.career_path.exit_month = 2; // March 2029
    // The 2026–27 winter (Dec 2026 → Feb 2027) is the same winter in all three
    // months; with winters 2026-27, 2027-28, 2028-29 remaining it's THIRD-to-last
    // in each — December must not read "fourth-to-last".
    for (const now of [new Date(2026, 11, 10), new Date(2027, 0, 10), new Date(2027, 1, 10)]) {
      const d = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, now });
      expect(d.milestones.some((m) => /third-to-last winter/i.test(m.headline))).toBe(true);
      expect(d.milestones.some((m) => /fourth-to-last winter/i.test(m.headline))).toBe(false);
    }
  });

  it("counts review seasons remaining (no off-by-one), including the current one", () => {
    const { snapshot, config } = plan();
    config.career_path.exit_year = 2029;
    config.career_path.exit_month = 2; // March
    // Late Nov 2026, in the review window → this one, 2027, 2028 = THIRD-to-last.
    const d = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, now: new Date(2026, 10, 25) });
    expect(d.milestones.some((m) => /third-to-last review season/i.test(m.headline))).toBe(true);
    expect(d.milestones.some((m) => /fourth-to-last review season/i.test(m.headline))).toBe(false);
    // January 2029, in the early-year window, exiting that March → the LAST one.
    const d2 = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, now: new Date(2029, 0, 15) });
    expect(d2.milestones.some((m) => /your last review season/i.test(m.headline))).toBe(true);
    expect(d2.milestones.some((m) => /-to-last review season/i.test(m.headline))).toBe(false);
  });

  it("surfaces a seasonal 'Nth-to-last' milestone as exit approaches", () => {
    const { snapshot, config } = plan();
    config.career_path.exit_year = YEAR + 1; // exit next year → the current season is near its last
    const d = buildDigest({ config, snapshot, quotes, liveConcentratedPrice: 198, now: new Date(YEAR, 0, 15) }); // January
    const hasCountdown = d.milestones.some((m) => /last/.test(m.headline.toLowerCase()));
    expect(hasCountdown).toBe(true);
  });
});
