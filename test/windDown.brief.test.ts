import { describe, it, expect } from "vitest";
import { applyPreset, AWI } from "@/lib/windDown/model";
import { buildWindDownBrief, windDownMetrics, pickMetrics, awiOfDate, weekStartDate, inWeeks } from "@/lib/windDown/brief";
import { windDownMilestones, orderMilestones, type Milestone } from "@/lib/digest/milestones";
import { buildDigest } from "@/lib/digest/buildDigest";
import { renderDigestHtml, renderDigestText } from "@/lib/digest/renderEmail";
import { DEFAULT_SIM_CONFIG, DEFAULT_SNAPSHOT } from "@/config/sharedConfig";

const EXIT = 2029;
const KIDS = [{ name: "Maya", birthDate: "2020-06-15" }, { name: "Theo", birthDate: "2017-09-10" }];
const raw = applyPreset("baseline", EXIT);
const DEC10 = new Date(2026, 11, 10); // Thu Dec 10 2026 → the week of Mon Dec 7 (Dec wk 1)
const brief = (now: Date, lookAheadDays?: number) => buildWindDownBrief({ raw, exitYear: EXIT, now, children: KIDS, lookAheadDays })!;

describe("week/date helpers", () => {
  it("phrases countdowns in weeks, never days", () => {
    expect([0, 1, 2, 11, 12, 30].map(inWeeks)).toEqual(["this week", "next week", "in 2 weeks", "in 11 weeks", "in 3 months", "in 7 months"]);
  });

  it("map dates to weeks and back", () => {
    // Real Monday–Sunday weeks: Dec 2026's Mondays are the 7th, 14th, 21st and 28th.
    expect(awiOfDate(DEC10)).toBe(AWI(2026, 11, 1));
    expect(weekStartDate(AWI(2026, 11, 3)).getDate()).toBe(21);
    expect(awiOfDate(new Date(2026, 11, 31))).toBe(AWI(2026, 11, 4)); // Thu Dec 31 → week of Mon Dec 28
    expect(awiOfDate(new Date(2027, 0, 3))).toBe(AWI(2026, 11, 4));   // Sun Jan 3 still belongs to that week
  });
});

describe("buildWindDownBrief", () => {
  it("returns null when there is no saved plan", () => {
    expect(buildWindDownBrief({ raw: undefined, exitYear: EXIT, now: DEC10 })).toBeNull();
  });

  it("describes this week from the plan", () => {
    const b = brief(DEC10);
    expect(b.thisWeek.energy).toBe("coast");
    expect(b.thisWeek.items).toContain("Steady-state coast");
    expect(b.currentBreak).toBeNull();
  });

  it("counts weeks left (vacations and leave out) and finds the next break", () => {
    const b = brief(DEC10);
    expect(b.workingWeeksLeft).toBeGreaterThan(50);
    expect(b.workingWeeksLeft).toBeLessThan(AWI(2029, 3, 5) - AWI(2026, 11, 1));
    expect(b.drainingWeeksLeft).toBeGreaterThan(0);
    expect(b.protectedWeeksLeft).toBeGreaterThan(0);
    expect(b.nextBreak).toMatchObject({ label: "Year-end wind-down", weeksAway: 2, weeks: 2 });
    expect(b.exit.when).toBe("Apr 2029");
  });

  it("lists dated moments in the look-ahead window, soonest first", () => {
    const b = brief(DEC10, 120);
    expect(b.upcoming.map((e) => e.kind)).toEqual(["promo", "manager"]);
    expect(b.upcoming[0]).toMatchObject({ label: "Promo season begins", when: "Mar 2027", weeksAway: 12 });
    expect(brief(DEC10).upcoming).toEqual([]); // default 70-day window: nothing yet
  });

  it("finds the lasts in date order", () => {
    expect(brief(DEC10).lasts.map((l) => `${l.topic}:${l.when}`)).toEqual(["review:Mar 2027", "promo:Sep 2027", "vest:Mar 2029"]);
  });

  it("works out the kids' ages at the exit and summers at home after it", () => {
    expect(brief(DEC10).kids).toEqual([
      { name: "Maya", ageAtExit: 8, gradYear: 2038, summersAfterExit: 10 },
      { name: "Theo", ageAtExit: 11, gradYear: 2035, summersAfterExit: 7 },
    ]);
  });

  it("picks up a kid's milestone and birthday when they're near", () => {
    const b = brief(new Date(2027, 4, 1)); // May 1 2027
    expect(b.upcoming.some((e) => e.kind === "kid" && e.label === "Maya turns 7")).toBe(true);
  });
});

describe("the week strip and the road to the exit", () => {
  it("shows this week and the next 11, months marked on their first week", () => {
    const { nextWeeks } = brief(DEC10);
    expect(nextWeeks).toHaveLength(12);
    expect(nextWeeks[0]).toMatchObject({ current: true, month: "Dec" });
    expect(nextWeeks.filter((w) => w.current)).toHaveLength(1);
    expect(nextWeeks.map((w) => w.month).filter(Boolean)).toEqual(["Dec", "Jan", "Feb"]); // Dec 7 → Feb 22
    expect(nextWeeks[2].energy).toBe("protected"); // year-end wind-down
  });

  it("runs month by month from now to the exit month", () => {
    const { road } = brief(DEC10);
    expect(road[0]).toMatchObject({ month: "Dec", year: 2026 });
    expect(road[road.length - 1]).toMatchObject({ month: "Apr", year: 2029 });
    expect(road).toHaveLength(29);
    for (const m of road) expect(["protected", "coast", "flow", "friction"]).toContain(m.energy);
  });
});

describe("rotating metrics", () => {
  it("never counts in days, and keeps values short", () => {
    for (const m of windDownMetrics(brief(DEC10))) {
      expect(`${m.label} ${m.value} ${m.unit ?? ""} ${m.note}`).not.toMatch(/\bdays?\b/i);
      expect(m.value.length).toBeLessThanOrEqual(6);
    }
  });

  const pool = windDownMetrics(brief(DEC10));
  it("builds a varied pool", () => {
    const keys = pool.map((m) => m.key);
    expect(keys).toEqual(expect.arrayContaining(["working", "draining", "break", "protected", "last", "exit", "summers-Maya", "kids-at-exit"]));
  });
  it("shows three a day and leads with different numbers on consecutive days", () => {
    const a = pickMetrics(pool, 100), b = pickMetrics(pool, 101);
    expect(a).toHaveLength(3);
    expect(new Set(a.map((m) => m.key)).size).toBe(3);
    expect(a[0].key).not.toBe(b[0].key);
  });
});

describe("wind-down milestones", () => {
  it("flags a break that's days away", () => {
    const ms = windDownMilestones(brief(DEC10));
    expect(ms.map((m) => m.headline)).toContain("Year-end wind-down in 2 weeks");
  });
  it("pins 'this is your last promo season' ahead of the evergreen rotation", () => {
    const ms = windDownMilestones(brief(new Date(2027, 8, 25))); // inside the final promo season (Sep 2027)
    const last = ms.find((m) => m.kind === "last");
    expect(last).toMatchObject({ headline: "This is your last promo season", urgent: true });
    const evergreen: Milestone[] = [{ kind: "season", headline: "x", note: "", weight: 95 }, { kind: "fi", headline: "y", note: "", weight: 99 }];
    for (const day of [1, 2, 3]) expect(orderMilestones([...evergreen, ...ms], day)[0].headline).toBe("This is your last promo season");
  });
});

describe("lasts cover the whole final season", () => {
  it("reads as 'this is your last' from the season's first week, and counts to its start before then", () => {
    expect(brief(new Date(2027, 8, 8)).lasts.find((l) => l.topic === "promo")).toMatchObject({ thisWeek: true, weeksAway: 0 });
    expect(brief(new Date(2027, 7, 23)).lasts.find((l) => l.topic === "promo")).toMatchObject({ thisWeek: false, weeksAway: 2, when: "Sep 2027" });
  });
});

describe("the Morning Glide with a wind-down plan", () => {
  const config = structuredClone(DEFAULT_SIM_CONFIG);
  config.career_path.exit_year = EXIT;
  const snapshot = structuredClone(DEFAULT_SNAPSHOT);

  it("adds this week, coming up and three rotating numbers", () => {
    const d = buildDigest({ config, snapshot, quotes: {}, now: DEC10, windDown: raw, children: KIDS, monteCarloRuns: 50 });
    expect(d.windDown?.thisWeek.items.length).toBeGreaterThan(0);
    expect(d.headlineMetrics).toHaveLength(3);
    const html = renderDigestHtml(d);
    expect(html).toContain("By the numbers");
    expect(html).toContain("This week at work");
    expect(renderDigestText(d)).toContain("BY THE NUMBERS:");
  });

  it("is unchanged when there's no plan (or a malformed one)", () => {
    for (const wd of [undefined, "garbage", 42]) {
      const d = buildDigest({ config, snapshot, quotes: {}, now: DEC10, windDown: wd, monteCarloRuns: 50 });
      expect(d.windDown).toBeNull();
      expect(d.headlineMetrics).toEqual([]);
      expect(renderDigestHtml(d)).not.toContain("By the numbers");
    }
  });
});

describe("the fallback lede", () => {
  it("leads with an urgent wind-down milestone", () => {
    const config = structuredClone(DEFAULT_SIM_CONFIG);
    config.career_path.exit_year = EXIT;
    const d = buildDigest({ config, snapshot: structuredClone(DEFAULT_SNAPSHOT), quotes: {}, now: new Date(2027, 8, 25), windDown: raw, children: KIDS, monteCarloRuns: 50 });
    expect(d.milestones[0].headline).toBe("This is your last promo season");
    expect(d.editorial).toContain("this is your last promo season");
  });
});
