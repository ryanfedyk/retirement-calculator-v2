import { describe, it, expect } from "vitest";
import {
  AMI, buildContext, applyPreset, computeWeek, computeStats, computeTheme,
  validateRelief, buildSummary, resolveExitAMI, switchOptions, DEFAULT_WIND_DOWN,
  type WindDownState,
} from "@/lib/windDown/model";

// Anchor the tests to a concrete plan: now = 2026, exit = 2029.
const NOW = 2026;
const EXIT = 2029;

const baseline = (): WindDownState => applyPreset("baseline", EXIT);

describe("buildContext — year derivation", () => {
  it("shows the final three years through the exit year", () => {
    const ctx = buildContext(EXIT, baseline(), NOW);
    expect(ctx.years).toEqual([2027, 2028, 2029]);
    expect(ctx.startYear).toBe(2027);
    expect(ctx.exitYear).toBe(2029);
  });

  it("a far-off exit shows only its final stretch, not a decade of grids", () => {
    const ctx = buildContext(2035, baseline(), NOW);
    expect(ctx.exitYear).toBe(2035);
    expect(ctx.years).toEqual([2033, 2034, 2035]);
  });

  it("a near exit starts at the current year so 'now' is visible", () => {
    const ctx = buildContext(2027, baseline(), NOW);
    expect(ctx.years).toEqual([2026, 2027]);
  });

  it("falls back when the exit year is in the past / invalid", () => {
    const ctx = buildContext(2020, baseline(), NOW);
    expect(ctx.exitYear).toBe(NOW + 3); // 2029
  });
});

describe("resolveExitAMI", () => {
  it("clean exit → April", () => {
    expect(resolveExitAMI(EXIT, { exitTarget: "clean", primaryLeave: "primary" })).toBe(AMI(2029, 3));
  });
  it("extended → June", () => {
    expect(resolveExitAMI(EXIT, { exitTarget: "extended", primaryLeave: "primary" })).toBe(AMI(2029, 5));
  });
  it("late primary leave shifts a clean exit to May", () => {
    expect(resolveExitAMI(EXIT, { exitTarget: "clean", primaryLeave: "primaryLate" })).toBe(AMI(2029, 4));
  });
  it("LTD still exits in April", () => {
    expect(resolveExitAMI(EXIT, { exitTarget: "ltd", primaryLeave: "primary" })).toBe(AMI(2029, 3));
  });
});

describe("presets", () => {
  it("baseline: role switch Nov E-2, 6-month leave, clean exit", () => {
    const st = applyPreset("baseline", EXIT);
    expect(st.switchAMI).toBe(AMI(2027, 10));
    expect(st.primaryLeave).toBe("primary");
    expect(st.reliefLeave).toBe(false);
    expect(st.exitTarget).toBe("clean");
    expect(st.activePreset).toBe("baseline");
  });
  it("maxFlow switches early (Aug E-2) to skip the fall promo", () => {
    expect(applyPreset("maxFlow", EXIT).switchAMI).toBe(AMI(2027, 7));
  });
  it("split enables the winter relief leave", () => {
    expect(applyPreset("split", EXIT).reliefLeave).toBe(true);
  });
  it("ltd sets the LTD exit target", () => {
    expect(applyPreset("ltd", EXIT).exitTarget).toBe("ltd");
  });
  it("applying a preset clears prior edits", () => {
    const edited: WindDownState = { ...baseline(), overrides: { "2027-2-1": { type: "flow", note: "x" } }, themes: { "2027-0": "y" } };
    const reset = applyPreset("baseline", EXIT);
    expect(Object.keys(reset.overrides)).toHaveLength(0);
    expect(Object.keys(reset.themes)).toHaveLength(0);
    expect(edited.overrides["2027-2-1"]).toBeDefined(); // original untouched
  });
});

describe("computeWeek — the energy map", () => {
  const ctx = buildContext(EXIT, baseline(), NOW);
  const st = baseline();

  it("the exit week is a protected milestone", () => {
    const w = computeWeek(ctx, st, 2029, 3, 4); // Apr 2029 wk4
    expect(w.type).toBe("protected");
    expect(w.isMilestone).toBe(true);
    expect(w.note).toMatch(/exit/i);
  });

  it("post-exit weeks are protected 'life after work'", () => {
    const w = computeWeek(ctx, st, 2029, 6, 1); // Jul 2029
    expect(w.type).toBe("protected");
    expect(w.isRetired).toBe(true);
  });

  it("the role-switch month is engaged flow", () => {
    const w = computeWeek(ctx, st, 2027, 10, 1); // Nov 2027 wk1 = switch
    expect(w.type).toBe("flow");
    expect(w.isMilestone).toBe(true);
    expect(w.note).toMatch(/switch/i);
  });

  it("promo season (E-2 March) is friction", () => {
    expect(computeWeek(ctx, st, 2027, 2, 1).type).toBe("friction"); // Mar 2027 wk1
    expect(computeWeek(ctx, st, 2027, 8, 1).type).toBe("friction"); // Sep 2027 wk1
  });

  it("the 6-month medical leave is protected", () => {
    const w = computeWeek(ctx, st, 2028, 9, 1); // Oct 2028 wk1 = leave start
    expect(w.type).toBe("protected");
    expect(w.note).toMatch(/medical leave/i);
  });

  it("summer break weeks are protected", () => {
    expect(computeWeek(ctx, st, 2028, 5, 1).type).toBe("protected"); // Jun
  });

  it("an override wins over the computed state and is flagged", () => {
    const edited: WindDownState = { ...st, overrides: { "2028-5-1": { type: "friction", note: "crunch" } } };
    const w = computeWeek(buildContext(EXIT, edited, NOW), edited, 2028, 5, 1);
    expect(w.type).toBe("friction");
    expect(w.note).toBe("crunch");
    expect(w.isOverride).toBe(true);
  });

  it("LTD exit labels the taper instead of a hard stop", () => {
    const ltd = applyPreset("ltd", EXIT);
    const lctx = buildContext(EXIT, ltd, NOW);
    expect(computeWeek(lctx, ltd, 2029, 3, 4).note).toMatch(/ltd/i);
    expect(computeWeek(lctx, ltd, 2029, 6, 1).note).toMatch(/disability/i);
  });
});

describe("computeStats", () => {
  it("counts every rendered week and the buckets sum to the total", () => {
    const ctx = buildContext(EXIT, baseline(), NOW);
    const s = computeStats(ctx, baseline());
    expect(s.total).toBe(ctx.years.length * 48);
    expect(s.counts.protected + s.counts.coast + s.counts.flow + s.counts.friction).toBe(s.total);
    expect(s.pct.protected).toBeGreaterThan(0);
  });
});

describe("validateRelief — 180-day reset", () => {
  it("is inactive when the relief leave is off", () => {
    expect(validateRelief(buildContext(EXIT, baseline(), NOW), baseline()).active).toBe(false);
  });
  it("split scenario gives 243 active days (valid, +63 buffer)", () => {
    const st = applyPreset("split", EXIT);
    const v = validateRelief(buildContext(EXIT, st, NOW), st);
    expect(v.active).toBe(true);
    expect(v.valid).toBe(true);
    expect(v.activeDays).toBe(243);
    expect(v.buffer).toBe(63);
  });
  it("relief with no primary leave is valid and says so", () => {
    const st: WindDownState = { ...applyPreset("split", EXIT), primaryLeave: "none" };
    const v = validateRelief(buildContext(EXIT, st, NOW), st);
    expect(v.valid).toBe(true);
    expect(v.message).toMatch(/no primary leave/i);
  });
});

describe("computeTheme + summary", () => {
  it("a theme override is returned verbatim", () => {
    const st: WindDownState = { ...baseline(), themes: { "2027-0": "My custom focus" } };
    expect(computeTheme(buildContext(EXIT, st, NOW), st, 2027, 0)).toBe("My custom focus");
  });
  it("summary includes the header and every year", () => {
    const ctx = buildContext(EXIT, baseline(), NOW);
    const text = buildSummary(ctx, baseline());
    expect(text).toMatch(/WIND-DOWN ENERGY MAP/);
    for (const y of ctx.years) expect(text).toContain(`=== ${y} ===`);
  });
});

describe("switchOptions", () => {
  it("offers None plus months anchored to the exit year", () => {
    const opts = switchOptions(EXIT);
    expect(opts[0].value).toBe(-1);
    expect(opts.some((o) => o.value === AMI(2027, 7))).toBe(true);
  });
});

describe("defaults", () => {
  it("DEFAULT_WIND_DOWN is pristine (empty map)", () => {
    expect(DEFAULT_WIND_DOWN.switchAMI).toBe(-1);
    expect(DEFAULT_WIND_DOWN.primaryLeave).toBe("none");
    expect(Object.keys(DEFAULT_WIND_DOWN.overrides)).toHaveLength(0);
  });
});
