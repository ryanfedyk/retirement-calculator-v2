import { describe, it, expect } from "vitest";
import {
  AMI, AWI, awiYear, awiMonth, awiWk, currentAWI, buildContext, applyPreset, computeWeek, computeStats, computeTheme,
  validateRelief, buildSummary, isPristine, isLegacyShape, DEFAULT_WIND_DOWN, migrateWindDown,
  weeksInMonth, awiDay, awiOfDate, weekStartDate, fromLegacyAWI, hasLegacyWeeks,
  overlayMarkers, computeCell, customMarkers, mostSevere, DEFAULT_LAYERS,
  type WindDownState, type WindDownLayers, type Marker, type CustomItem,
} from "@/lib/windDown/model";

const ALL_ON: WindDownLayers = { life: true, promo: true, reviews: true, vests: true };
const ALL_OFF: WindDownLayers = { life: false, promo: false, reviews: false, vests: false };

const NOW = 2026;
const EXIT = 2029;
const baseline = (): WindDownState => applyPreset("baseline", EXIT);
/** Real weeks (Mondays) in a set of years. */
const weeksIn = (years: number[]) => years.reduce((n, y) => n + Array.from({ length: 12 }, (_, m) => weeksInMonth(y, m)).reduce((a, b) => a + b, 0), 0);

describe("real calendar weeks", () => {
  it("each week starts on a Monday and belongs to the month that Monday is in", () => {
    for (const [y, m] of [[2026, 11], [2027, 0], [2027, 1], [2028, 1], [2029, 3]] as const) {
      for (let wk = 1; wk <= weeksInMonth(y, m); wk++) {
        const d = weekStartDate(AWI(y, m, wk));
        expect(d.getDay()).toBe(1);
        expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([y, m, awiDay(AWI(y, m, wk))]);
        expect([awiYear(AWI(y, m, wk)), awiMonth(AWI(y, m, wk)), awiWk(AWI(y, m, wk))]).toEqual([y, m, wk]);
      }
    }
  });
  it("months have 4 or 5 weeks and years 52 or 53, with no gaps between months", () => {
    expect(weeksInMonth(2026, 11)).toBe(4);   // Dec 2026: 7, 14, 21, 28
    expect(weeksInMonth(2029, 3)).toBe(5);    // Apr 2029: 2, 9, 16, 23, 30
    expect(weeksIn([2026])).toBe(52);
    expect(weeksIn([2029])).toBe(53);         // 2029 starts and ends on a Monday
    expect(AWI(2027, 0, 1)).toBe(AWI(2026, 11, weeksInMonth(2026, 11)) + 1);
  });
  it("is timezone-free across daylight-saving changes", () => {
    expect(awiOfDate(new Date(2027, 2, 14))).toBe(AWI(2027, 2, 2));  // DST starts that morning in the US
    expect(awiOfDate(new Date(2027, 10, 7))).toBe(AWI(2027, 10, 1)); // and ends
  });
});

describe("migrating items saved on the old 4-weeks-a-month grid", () => {
  const legacy = (y: number, m: number, wk: number) => (y * 12 + m) * 4 + (wk - 1);
  it("keeps the same month and week number", () => {
    expect(fromLegacyAWI(legacy(2027, 2, 2))).toBe(AWI(2027, 2, 2));
    expect(fromLegacyAWI(legacy(2029, 3, 4))).toBe(AWI(2029, 3, 4));
    expect(fromLegacyAWI(AWI(2027, 2, 2))).toBe(AWI(2027, 2, 2)); // already real: untouched
  });
  it("migrates stored items once, and is a no-op after", () => {
    const old = { ...baseline(), items: [{ id: "a", label: "Trip", energy: null, startAWI: legacy(2027, 6, 1), endAWI: legacy(2027, 6, 3) }] };
    expect(hasLegacyWeeks(old)).toBe(true);
    const m = migrateWindDown(old)!;
    expect(m.items[0]).toMatchObject({ startAWI: AWI(2027, 6, 1), endAWI: AWI(2027, 6, 3) });
    expect(hasLegacyWeeks(m)).toBe(false);
    expect(migrateWindDown(m)!.items).toEqual(m.items);
  });
  it("shows a not-yet-migrated item on the right weeks anyway", () => {
    const old = { ...baseline(), items: [{ id: "a", label: "Trip", energy: null, startAWI: legacy(2027, 6, 1), endAWI: legacy(2027, 6, 1) }] };
    expect(customMarkers(old, 2027, 6, 1).map((x) => x.label)).toEqual(["Trip"]);
  });
});

describe("buildContext — year derivation", () => {
  it("spans the current year through the exit year", () => {
    const ctx = buildContext(EXIT, baseline(), NOW);
    expect(ctx.years).toEqual([2026, 2027, 2028, 2029]);
    expect(ctx.exitYear).toBe(2029);
  });
  it("a far-off exit still anchors at the current year", () => {
    const years = buildContext(2035, baseline(), NOW).years;
    expect(years[0]).toBe(NOW);
    expect(years[years.length - 1]).toBe(2035);
  });
  it("a near exit starts at the current year", () => {
    expect(buildContext(2027, baseline(), NOW).years).toEqual([2026, 2027]);
  });
  it("falls back when the exit year is invalid/past", () => {
    expect(buildContext(2020, baseline(), NOW).exitYear).toBe(NOW + 3);
  });
});

describe("presets (AMI event model)", () => {
  it("baseline: team change Nov E-2, new manager Apr E-2, 6-mo leave Oct E-1, clean April exit", () => {
    const st = applyPreset("baseline", EXIT);
    expect(st.switchAMI).toBe(AMI(2027, 10));
    expect(st.managerAMI).toBe(AMI(2027, 3));
    expect(st.leaveStartAMI).toBe(AMI(2028, 9));
    expect(st.leaveMonths).toBe(6);
    expect(st.reliefStartAMI).toBe(-1);
    expect(st.exitAMI).toBe(AMI(2029, 3));
    expect(st.ltd).toBe(false);
  });
  it("maxFlow moves the team change earlier (Aug E-2)", () => {
    expect(applyPreset("maxFlow", EXIT).switchAMI).toBe(AMI(2027, 7));
  });
  it("split turns on the relief leave", () => {
    expect(applyPreset("split", EXIT).reliefStartAMI).toBe(AMI(2027, 10));
  });
  it("ltd sets the LTD flag", () => {
    expect(applyPreset("ltd", EXIT).ltd).toBe(true);
  });
});

describe("computeWeek — the energy map", () => {
  const ctx = buildContext(EXIT, baseline(), NOW);
  const st = baseline();

  it("exit week is a protected milestone", () => {
    const w = computeWeek(ctx, st, 2029, 3, weeksInMonth(2029, 3)); // Apr 2029 has five Mondays
    expect(weeksInMonth(2029, 3)).toBe(5);
    expect(w.type).toBe("protected");
    expect(w.isMilestone).toBe(true);
    expect(w.note).toMatch(/exit/i);
  });
  it("post-exit weeks are protected 'life after work'", () => {
    const w = computeWeek(ctx, st, 2029, 6, 1);
    expect(w.type).toBe("protected");
    expect(w.isRetired).toBe(true);
  });
  it("the team-change month is engaged flow", () => {
    const w = computeWeek(ctx, st, 2027, 10, 1); // Nov 2027 = switch
    expect(w.type).toBe("flow");
    expect(w.note).toMatch(/team change/i);
  });
  it("the manager transition is a 2-month coast ramp at its month", () => {
    expect(computeWeek(ctx, st, 2027, 3, 1).type).toBe("coast");           // Apr = start
    expect(computeWeek(ctx, st, 2027, 3, 1).note).toMatch(/new manager/i);
    expect(computeWeek(ctx, st, 2027, 4, 1).note).toMatch(/ramp/i);        // May = month 2
    expect(computeWeek(ctx, st, 2027, 6, 1).note).not.toMatch(/manager/i); // Jul = beyond the 2mo window
  });
  it("moving the manager event changes where the ramp lands", () => {
    const moved: WindDownState = { ...st, managerAMI: AMI(2028, 7) }; // Aug 2028 (clear of the switch ramp)
    const mctx = buildContext(EXIT, moved, NOW);
    expect(computeWeek(mctx, moved, 2028, 7, 1).note).toMatch(/new manager/i);
    expect(computeWeek(mctx, moved, 2027, 3, 1).note).not.toMatch(/new manager/i);
  });
  it("promo season (E-2 March/Sept) is friction", () => {
    expect(computeWeek(ctx, st, 2027, 2, 1).type).toBe("friction");
    expect(computeWeek(ctx, st, 2027, 8, 1).type).toBe("friction");
  });
  it("the medical leave is protected and reflects its duration", () => {
    expect(computeWeek(ctx, st, 2028, 9, 1).note).toMatch(/medical leave \(6 mo\)/i);
  });
  it("a shorter leave duration is reflected", () => {
    const short: WindDownState = { ...st, leaveMonths: 3 };
    const sctx = buildContext(EXIT, short, NOW);
    expect(computeWeek(sctx, short, 2028, 9, 1).note).toMatch(/\(3 mo\)/);
  });
  it("LTD labels the taper instead of a hard stop", () => {
    const ltd = applyPreset("ltd", EXIT);
    const lctx = buildContext(EXIT, ltd, NOW);
    expect(computeWeek(lctx, ltd, 2029, 3, 5).note).toMatch(/ltd/i);
    expect(computeWeek(lctx, ltd, 2029, 6, 1).note).toMatch(/disability/i);
  });
  it("the exit month is adjustable within the exit year", () => {
    const june: WindDownState = { ...st, exitAMI: AMI(2029, 5) };
    const jctx = buildContext(EXIT, june, NOW);
    expect(jctx.exitAMI).toBe(AMI(2029, 5));
    expect(computeWeek(jctx, june, 2029, 5, 4).note).toMatch(/exit/i);
    expect(computeWeek(jctx, june, 2029, 4, 1).type).not.toBe("protected"); // May still working-ish
  });
});

describe("computeStats", () => {
  it("counts working weeks (buckets sum to total) and excludes post-exit retirement", () => {
    const ctx = buildContext(EXIT, baseline(), NOW);
    const s = computeStats(ctx, baseline());
    expect(s.counts.protected + s.counts.coast + s.counts.flow + s.counts.friction).toBe(s.total);
    expect(s.total).toBeGreaterThan(0);
    expect(s.total).toBeLessThan(weeksIn(ctx.years)); // post-exit weeks are not counted
  });
  it("does not count retirement weeks as protected", () => {
    const ctx = buildContext(EXIT, baseline(), NOW);
    const full = weeksIn(ctx.years);
    const s = computeStats(ctx, baseline());
    // the ~8 post-exit months of the exit year (May–Dec) are excluded
    expect(full - s.total).toBeGreaterThanOrEqual(28);
  });
});

describe("finished / current weeks (the 'now' boundary)", () => {
  it("currentAWI maps a date to its real Monday–Sunday week", () => {
    expect(currentAWI(new Date(2026, 11, 11))).toBe(AWI(2026, 11, 1)); // Fri Dec 11 → week of Mon Dec 7
    expect(currentAWI(new Date(2026, 0, 1))).toBe(AWI(2025, 11, 5));   // Thu Jan 1 → week of Mon Dec 29, 2025
    expect(currentAWI(new Date(2026, 5, 28))).toBe(AWI(2026, 5, 4));   // Sun Jun 28 → week of Mon Jun 22
  });

  it("without a nowAWI, nothing reads as finished (back-compat)", () => {
    const ctx = buildContext(EXIT, baseline(), NOW);
    const s = computeStats(ctx, baseline());
    expect(s.finished).toBe(0);
    expect(s.counts.protected + s.counts.coast + s.counts.flow + s.counts.friction).toBe(s.total);
  });

  it("marks past working weeks finished and the current week current", () => {
    const now = AWI(2027, 5, 2); // Jun 2027 wk2
    const ctx = buildContext(EXIT, baseline(), NOW, now);
    const st = baseline();
    expect(computeCell(ctx, st, DEFAULT_LAYERS, 2027, 0, 1).finished).toBe(true);  // Jan 2027 — behind
    expect(computeCell(ctx, st, DEFAULT_LAYERS, 2027, 0, 1).current).toBe(false);
    expect(computeCell(ctx, st, DEFAULT_LAYERS, 2027, 5, 2).current).toBe(true);   // the now week
    expect(computeCell(ctx, st, DEFAULT_LAYERS, 2027, 5, 2).finished).toBe(false);
    expect(computeCell(ctx, st, DEFAULT_LAYERS, 2028, 0, 1).finished).toBe(false); // ahead
  });

  it("the overview is forward-looking: finished weeks are excluded from counts/total", () => {
    const now = AWI(2027, 5, 2);
    const ahead = buildContext(EXIT, baseline(), NOW, now);
    const sAhead = computeStats(ahead, baseline());
    const sFull = computeStats(buildContext(EXIT, baseline(), NOW), baseline()); // no finished weeks
    expect(sAhead.finished).toBeGreaterThan(0);
    // counts/total cover only the weeks still ahead (current week included)
    expect(sAhead.counts.protected + sAhead.counts.coast + sAhead.counts.flow + sAhead.counts.friction).toBe(sAhead.total);
    // excluding the past shrinks the forward total; the whole plan is finished + total
    expect(sAhead.total).toBeLessThan(sFull.total);
    expect(sAhead.finished + sAhead.total).toBe(sFull.total);
  });

  it("post-exit retirement weeks are never finished or current", () => {
    const now = AWI(2029, 11, 4); // December 2029, past the April 2029 exit
    const ctx = buildContext(EXIT, baseline(), NOW, now);
    const cell = computeCell(ctx, baseline(), DEFAULT_LAYERS, 2029, 6, 1); // July 2029, post-exit
    expect(cell.retired).toBe(true);
    expect(cell.finished).toBe(false);
    expect(cell.current).toBe(false);
  });
});

describe("computeStats — per-year filter", () => {
  it("tallies a single year, and the years sum to the whole window", () => {
    const ctx = buildContext(EXIT, baseline(), NOW);
    const whole = computeStats(ctx, baseline());
    const perYear = ctx.years.map((y) => computeStats(ctx, baseline(), DEFAULT_LAYERS, y));
    const sum = perYear.reduce((n, s) => n + s.total, 0);
    expect(sum).toBe(whole.total);
    for (const s of perYear) {
      expect(s.counts.protected + s.counts.coast + s.counts.flow + s.counts.friction).toBe(s.total);
      expect(s.total).toBeLessThanOrEqual(53); // at most one real year of weeks
    }
  });
});

describe("validateRelief — 180-day reset", () => {
  it("inactive when relief is off", () => {
    expect(validateRelief(buildContext(EXIT, baseline(), NOW), baseline()).active).toBe(false);
  });
  it("split gives 243 active days (valid, +63 buffer)", () => {
    const st = applyPreset("split", EXIT);
    const v = validateRelief(buildContext(EXIT, st, NOW), st);
    expect(v).toMatchObject({ active: true, valid: true, activeDays: 243, buffer: 63 });
  });
  it("flags an overlap when the leaves collide", () => {
    const st: WindDownState = { ...applyPreset("split", EXIT), reliefStartAMI: AMI(2028, 8), leaveStartAMI: AMI(2028, 9) };
    const v = validateRelief(buildContext(EXIT, st, NOW), st);
    expect(v.valid).toBe(false);
    expect(v.message).toMatch(/overlap/i);
  });
});

describe("state helpers", () => {
  it("DEFAULT_WIND_DOWN is pristine", () => {
    expect(isPristine(DEFAULT_WIND_DOWN)).toBe(true);
  });
  it("a seeded preset is not pristine", () => {
    expect(isPristine(baseline())).toBe(false);
  });
  it("detects the legacy (pre-AMI) shape", () => {
    expect(isLegacyShape({ primaryLeave: "primary" } as never)).toBe(true);
    expect(isLegacyShape({ exitTarget: "clean" } as never)).toBe(true);
    expect(isLegacyShape(baseline() as never)).toBe(false);
  });
});

describe("overlayMarkers — multiple events per week", () => {
  const ctx = buildContext(EXIT, baseline(), NOW);
  const st = baseline();
  const labels = (ms: Marker[]) => ms.map((m) => m.label);

  it("March (E-2) carries promo + perf review together", () => {
    const ms = overlayMarkers(ctx, st, ALL_ON, 2027, 2, 1);
    expect(labels(ms)).toEqual(expect.arrayContaining(["Promo season", "Perf calibration"]));
  });
  it("layers off → no rhythm markers", () => {
    expect(overlayMarkers(ctx, st, ALL_OFF, 2027, 2, 1)).toHaveLength(0);
  });
  it("a manager transition timed in a promo month shows alongside promo", () => {
    const mgrMar: WindDownState = { ...st, managerAMI: AMI(2027, 2) };
    const mctx = buildContext(EXIT, mgrMar, NOW);
    const ms = overlayMarkers(mctx, mgrMar, ALL_ON, 2027, 2, 1);
    expect(labels(ms)).toEqual(expect.arrayContaining(["Manager transition", "Promo season"]));
  });
  it("no overlays during a vacation, leave, or after exit", () => {
    expect(overlayMarkers(ctx, st, ALL_ON, 2027, 5, 1)).toHaveLength(0);  // summer break
    expect(overlayMarkers(ctx, st, ALL_ON, 2028, 10, 1)).toHaveLength(0); // on medical leave (Oct E-1)
    expect(overlayMarkers(ctx, st, ALL_ON, 2029, 6, 1)).toHaveLength(0);  // post-exit
  });
});

describe("computeCell — base + stacked markers", () => {
  const ctx = buildContext(EXIT, baseline(), NOW);
  const st = baseline();

  it("stacks the primary note plus distinct overlays, de-duped by topic", () => {
    const cell = computeCell(ctx, st, ALL_ON, 2027, 2, 1); // March wk1 = promo
    expect(cell.base).toBe("friction");
    expect(cell.markers[0].label).toBe("Promo season");
    expect(cell.markers[0].editable).toBeFalsy(); // the auto baseline note is not user-editable
    // the promo overlay is de-duped against the identical primary; perf review remains
    expect(cell.markers.map((m) => m.label)).toContain("Perf calibration");
    expect(cell.markers.filter((m) => m.label === "Promo season")).toHaveLength(1);
  });
  it("appends life-event markers passed in as extras", () => {
    const life: Marker[] = [{ key: "b", label: "Maya turns 12", icon: "🎂", energy: "life" }];
    const cell = computeCell(ctx, st, ALL_ON, 2027, 6, 2, life); // a quiet summer-ish week
    expect(cell.markers.some((m) => m.energy === "life" && m.label === "Maya turns 12")).toBe(true);
  });
  it("a single quiet week still yields exactly one (primary) marker", () => {
    const cell = computeCell(ctx, st, ALL_OFF, 2027, 9, 1); // Oct wk1, layers off
    expect(cell.markers).toHaveLength(1);
  });
});

describe("manager → IC role change drops the promo/review treadmill", () => {
  const labels = (ms: Marker[]) => ms.map((m) => m.label);

  it("after the switch, later years carry no promo or review overlays", () => {
    const st = baseline(); // switch = Nov 2027, so all of 2028 is post-IC
    const ctx = buildContext(EXIT, st, NOW);
    expect(labels(overlayMarkers(ctx, st, ALL_ON, 2028, 2, 1))).not.toContain("Promo season");
    expect(labels(overlayMarkers(ctx, st, ALL_ON, 2028, 2, 1))).not.toContain("Perf calibration");
    expect(labels(overlayMarkers(ctx, st, ALL_ON, 2028, 0, 2))).not.toContain("Annual review");
  });

  it("after the switch, the March cadence coasts instead of promo friction", () => {
    const st = baseline();
    const ctx = buildContext(EXIT, st, NOW);
    expect(computeWeek(ctx, st, 2028, 2, 2).type).toBe("coast");       // Mar E-1 bonus week
    expect(computeWeek(ctx, st, 2028, 2, 2).note).toMatch(/IC coast/i);
  });

  it("an early switch drops the promo season in the same wind-down year", () => {
    const early: WindDownState = { ...baseline(), switchAMI: AMI(2027, 0) }; // Jan 2027
    const ctx = buildContext(EXIT, early, NOW);
    expect(computeWeek(ctx, early, 2027, 8, 1).type).not.toBe("friction"); // Sep E-2, post-IC
    expect(labels(overlayMarkers(ctx, early, ALL_ON, 2027, 8, 1))).not.toContain("Promo season");
    expect(computeTheme(ctx, early, 2027, 8)).not.toMatch(/promo/i);
  });

  it("before the switch, the promo cycle and reviews still apply", () => {
    const st = baseline(); // switch = Nov 2027
    const ctx = buildContext(EXIT, st, NOW);
    expect(computeWeek(ctx, st, 2027, 2, 1).type).toBe("friction");       // Mar E-2, pre-IC
    expect(labels(overlayMarkers(ctx, st, ALL_ON, 2027, 2, 1))).toEqual(
      expect.arrayContaining(["Promo season", "Perf calibration"]),
    );
  });

  it("with no role change, the promo/review treadmill persists to the end", () => {
    const noSwitch: WindDownState = { ...baseline(), switchAMI: -1 };
    const ctx = buildContext(EXIT, noSwitch, NOW);
    expect(labels(overlayMarkers(ctx, noSwitch, ALL_ON, 2028, 2, 1))).toEqual(
      expect.arrayContaining(["Promo season", "Perf calibration"]),
    );
    expect(computeWeek(ctx, noSwitch, 2028, 8, 2).note).toMatch(/perf|promo/i); // Sep perf/promo cycle
  });
});

describe("absolute week index helpers", () => {
  it("round-trips year/month/week", () => {
    const w = AWI(2028, 9, 3);
    expect(awiYear(w)).toBe(2028);
    expect(awiMonth(w)).toBe(9);
    expect(awiWk(w)).toBe(3);
  });
  it("orders weeks within a month", () => {
    expect(AWI(2028, 9, 1) < AWI(2028, 9, 4)).toBe(true);
    expect(AWI(2028, 9, 4) < AWI(2028, 10, 1)).toBe(true);
  });
});

describe("mostSevere", () => {
  it("ranks friction > flow > coast > protected", () => {
    expect(mostSevere(["protected", "coast", "friction", "flow"])).toBe("friction");
    expect(mostSevere(["protected", "coast"])).toBe("coast");
    expect(mostSevere(["protected"])).toBe("protected");
  });
});

describe("custom multi-week items", () => {
  const mkItem = (over: Partial<CustomItem> = {}): CustomItem => ({ id: "x", label: "Big project", energy: "friction", startAWI: AWI(2027, 6, 1), endAWI: AWI(2027, 6, 3), ...over });

  it("covers every week in its span and no others", () => {
    const st: WindDownState = { ...baseline(), items: [mkItem()] };
    expect(customMarkers(st, 2027, 6, 1).map((m) => m.label)).toContain("Big project");
    expect(customMarkers(st, 2027, 6, 3).map((m) => m.label)).toContain("Big project");
    expect(customMarkers(st, 2027, 6, 4)).toHaveLength(0); // beyond the span
    expect(customMarkers(st, 2027, 5, 1)).toHaveLength(0); // before the span
  });

  it("a week takes the most-severe grading among its markers", () => {
    const st: WindDownState = { ...baseline(), items: [mkItem({ energy: "friction" })] };
    const ctx = buildContext(EXIT, st, NOW);
    // Jul 2027 wk1 is a plain coast week; the friction item makes the cell friction.
    expect(computeWeek(ctx, st, 2027, 6, 1).type).toBe("coast");
    expect(computeCell(ctx, st, ALL_OFF, 2027, 6, 1).base).toBe("friction");
  });

  it("even nudges a protected week up to a more-severe item", () => {
    const st: WindDownState = { ...baseline(), items: [{ id: "c", label: "On-call", energy: "coast", startAWI: AWI(2027, 5, 1), endAWI: AWI(2027, 5, 1) }] };
    const ctx = buildContext(EXIT, st, NOW);
    expect(computeWeek(ctx, st, 2027, 5, 1).type).toBe("protected"); // summer break
    expect(computeCell(ctx, st, ALL_OFF, 2027, 5, 1).base).toBe("coast");
  });

  it("a user item suppresses the auto baseline note on its week (no duplicate)", () => {
    const base = baseline();
    const ctx = buildContext(EXIT, base, NOW);
    // Mar 2027 wk1 has an auto "Promo season" note; adding an item there hides it.
    expect(computeCell(ctx, base, ALL_OFF, 2027, 2, 1).markers.some((m) => m.key === "primary")).toBe(true);
    const st: WindDownState = { ...base, items: [{ id: "p", label: "Mine", energy: "coast", startAWI: AWI(2027, 2, 1), endAWI: AWI(2027, 2, 1) }] };
    const withItem = computeCell(buildContext(EXIT, st, NOW), st, ALL_OFF, 2027, 2, 1);
    expect(withItem.markers.some((m) => m.key === "primary")).toBe(false);
    expect(withItem.markers.map((m) => m.itemId)).toContain("p");
  });

  it("a single-week item (start == end) relabels and recolours just that week", () => {
    const st: WindDownState = { ...baseline(), items: [{ id: "s", label: "Launch day", energy: "friction", startAWI: AWI(2027, 6, 2), endAWI: AWI(2027, 6, 2) }] };
    const ctx = buildContext(EXIT, st, NOW);
    const cell = computeCell(ctx, st, ALL_OFF, 2027, 6, 2);
    expect(cell.base).toBe("friction");
    const item = cell.markers.find((m) => m.itemId === "s");
    expect(item).toMatchObject({ label: "Launch day", editable: true });
    // the adjacent week is untouched
    expect(computeCell(ctx, st, ALL_OFF, 2027, 6, 3).markers.some((m) => m.itemId === "s")).toBe(false);
  });

  it("an ungraded note shows on its weeks without changing the grade or hiding the baseline", () => {
    const base = baseline();
    const note: CustomItem = { id: "n", label: "Work travel", energy: null, startAWI: AWI(2027, 2, 1), endAWI: AWI(2027, 6, 1) };
    const st: WindDownState = { ...base, items: [note] };
    const ctx = buildContext(EXIT, st, NOW);
    for (const [m, wk] of [[2, 1], [6, 1], [5, 1]] as const) {
      const before = computeCell(buildContext(EXIT, base, NOW), base, ALL_OFF, 2027, m, wk);
      const after = computeCell(ctx, st, ALL_OFF, 2027, m, wk);
      expect(after.base).toBe(before.base); // a note never recolours the week
      expect(after.markers.some((mk) => mk.key === "primary")).toBe(before.markers.some((mk) => mk.key === "primary"));
    }
    const mk = computeCell(ctx, st, ALL_OFF, 2027, 2, 1).markers.find((x) => x.itemId === "n");
    expect(mk).toMatchObject({ label: "Work travel", energy: "note", editable: true });
  });

  it("a note alongside a graded item: the graded item still sets the colour", () => {
    const st: WindDownState = { ...baseline(), items: [
      { id: "n", label: "Solo childcare", energy: null, startAWI: AWI(2027, 6, 1), endAWI: AWI(2027, 6, 1) },
      mkItem({ id: "g", energy: "friction" }),
    ] };
    const cell = computeCell(buildContext(EXIT, st, NOW), st, ALL_OFF, 2027, 6, 1);
    expect(cell.base).toBe("friction");
    expect(cell.markers.map((m) => m.itemId).filter(Boolean)).toEqual(["n", "g"]);
  });

  it("a stored item with no energy field is read as a note", () => {
    const st = migrateWindDown({ ...baseline(), items: [{ id: "old", label: "Trip", startAWI: AWI(2027, 6, 1), endAWI: AWI(2027, 6, 1) }] })!;
    expect(customMarkers(st, 2027, 6, 1)[0].energy).toBe("note");
  });

  it("items survive a preset switch is a UI concern; model applyPreset clears them", () => {
    expect(applyPreset("baseline", EXIT).items).toEqual([]);
  });
});

describe("layers default", () => {
  it("life off, work rhythm on", () => {
    expect(DEFAULT_LAYERS).toEqual({ life: false, promo: true, reviews: true, vests: true });
    expect(DEFAULT_WIND_DOWN.layers).toEqual(DEFAULT_LAYERS);
  });
});

describe("migrateWindDown — one item type", () => {
  it("converts legacy per-week overrides into single-week items", () => {
    const legacy = {
      ...baseline(),
      overrides: {
        "2027-5-2": { type: "friction", note: "Crunch week" },
        "2028-0-1": { type: "protected", note: "Sabbatical" },
        "2027-3-3": { type: "coast", note: "—" }, // empty placeholder — dropped
      },
    };
    const m = migrateWindDown(legacy)!;
    expect("overrides" in m).toBe(false);
    const labels = m.items.map((it) => it.label);
    expect(labels).toEqual(expect.arrayContaining(["Crunch week", "Sabbatical"]));
    expect(labels).not.toContain("—");
    const crunch = m.items.find((it) => it.label === "Crunch week")!;
    expect(crunch).toMatchObject({ energy: "friction", startAWI: AWI(2027, 5, 2), endAWI: AWI(2027, 5, 2) });
  });
  it("keeps any existing items and merges layers/defaults", () => {
    const item: CustomItem = { id: "keep", label: "Trip", energy: "protected", startAWI: AWI(2027, 6, 1), endAWI: AWI(2027, 6, 3) };
    const m = migrateWindDown({ ...baseline(), items: [item], overrides: { "2027-5-2": { type: "coast", note: "x" } } })!;
    expect(m.items.some((it) => it.id === "keep")).toBe(true);
    expect(m.items.length).toBe(2);
    expect(m.layers).toEqual(expect.objectContaining(DEFAULT_LAYERS));
  });
  it("returns null for non-object input", () => {
    expect(migrateWindDown(null)).toBeNull();
    expect(migrateWindDown(undefined)).toBeNull();
  });
});

describe("summary + theme", () => {
  it("theme override returned verbatim", () => {
    const st: WindDownState = { ...baseline(), themes: { "2027-0": "Custom" } };
    expect(computeTheme(buildContext(EXIT, st, NOW), st, 2027, 0)).toBe("Custom");
  });
  it("summary lists the header, events and every year", () => {
    const ctx = buildContext(EXIT, baseline(), NOW);
    const text = buildSummary(ctx, baseline());
    expect(text).toMatch(/WIND-DOWN ENERGY MAP/);
    expect(text).toMatch(/Manager transition/);
    for (const y of ctx.years) expect(text).toContain(`=== ${y} ===`);
  });
});
