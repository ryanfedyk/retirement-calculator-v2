import { describe, it, expect } from "vitest";
import { runSimulation, travelCurveFactor, travelMonthlyAt, type SimulationConfiguration } from "@/engine/calculator";
import { DEFAULT_SIM_CONFIG, DEFAULT_SNAPSHOT } from "@/config/sharedConfig";

const sp = (over: Partial<SimulationConfiguration["spending"]> = {}): SimulationConfiguration["spending"] =>
  ({ ...DEFAULT_SIM_CONFIG.spending, ...over });

describe("the travel curve", () => {
  it("is full before the peak, boosted through the peak, then tapers to the late-life level", () => {
    const s = sp();
    expect(travelCurveFactor(s, 45)).toBe(1);
    expect(travelCurveFactor(s, 50)).toBe(1.25);
    expect(travelCurveFactor(s, 59)).toBe(1.25);
    expect(travelCurveFactor(s, 70)).toBe(0.25);
    expect(travelCurveFactor(s, 85)).toBe(0.25);
    const mid = travelCurveFactor(s, 64.5);       // halfway down the taper
    expect(mid).toBeCloseTo(0.75, 5);
    expect(travelCurveFactor(s, 65)).toBeLessThan(travelCurveFactor(s, 62));
  });
  it("is flat when the curve is off", () => {
    expect(travelCurveFactor(sp({ travel_curve: false }), 75)).toBe(1);
  });
  it("uses the empty-nest amount once the nest empties, on the same curve", () => {
    const s = sp();
    expect(travelMonthlyAt(s, 45, false)).toBe(2000);
    expect(travelMonthlyAt(s, 45, true)).toBe(1000);
    expect(travelMonthlyAt(s, 55, true)).toBe(1250);
    expect(travelMonthlyAt(sp({ travel_empty_nest_monthly: undefined }), 45, true)).toBe(2000); // falls back to the budget
    expect(travelMonthlyAt(sp({ travel_monthly: 0, travel_empty_nest_monthly: 0 }), 55, false)).toBe(0);
  });
});

describe("travel in the projection", () => {
  const cfg = (travel: number) => {
    const c = structuredClone(DEFAULT_SIM_CONFIG);
    c.spending = { ...c.spending, travel_monthly: travel, travel_empty_nest_monthly: travel / 2 };
    return c;
  };

  it("adds its own expense, separate from monthly spend", () => {
    const with2k = runSimulation(DEFAULT_SNAPSHOT, cfg(2000), 0);
    const none = runSimulation(DEFAULT_SNAPSHOT, cfg(0), 0);
    expect(with2k[12].lifestyleExpense).toBe(none[12].lifestyleExpense); // monthly spend untouched
    expect(with2k[12].travelExpense).toBeGreaterThan(0);
    expect(none[12].travelExpense).toBe(0);
    const last = with2k.length - 1;
    expect(with2k[last].totalNetWorth).toBeLessThanOrEqual(none[last].totalNetWorth);
  });

  it("follows the age curve over the years", () => {
    const c = cfg(2000);
    const pts = runSimulation(DEFAULT_SNAPSHOT, c, 0);
    const at = (age: number) => pts.find((p) => Number(String(p.date).split(" ").pop()) === c.birth_year + age);
    const peak = at(55)!.travelExpense, late = at(75)!.travelExpense;
    expect(late).toBeLessThan(peak);
  });

  it("raises the FI number", () => {
    const with2k = runSimulation(DEFAULT_SNAPSHOT, cfg(2000), 0);
    const none = runSimulation(DEFAULT_SNAPSHOT, cfg(0), 0);
    expect(with2k[1].swrTarget).toBeGreaterThan(none[1].swrTarget);
  });
});
