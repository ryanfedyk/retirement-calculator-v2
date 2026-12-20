import { describe, it, expect } from "vitest";
import { configDifferences, buildScenarioFacts, renderCompareFacts } from "@/lib/compareFacts";
import { applyPreset } from "@/lib/windDown/model";
import { DEFAULT_SIM_CONFIG, DEFAULT_SNAPSHOT } from "@/config/sharedConfig";

const mk = (exitMonth: number, spend?: number) => {
  const c = structuredClone(DEFAULT_SIM_CONFIG);
  c.career_path = { ...c.career_path, exit_year: 2029, exit_month: exitMonth };
  if (spend != null) c.spending = { ...c.spending, monthly_lifestyle: spend };
  return c;
};

describe("what differs between scenarios", () => {
  it("lists only the settings that differ, with each scenario's value", () => {
    const d = configDifferences([mk(2), mk(8, 7000)]);
    expect(d.map((x) => x.path).sort()).toEqual(["career_path.exit_month", "spending.monthly_lifestyle"]);
    expect(d.find((x) => x.path === "career_path.exit_month")!.values).toEqual(["2", "8"]);
  });
  it("ignores identical plans, and kids / birth year that every scenario shares", () => {
    expect(configDifferences([mk(2), mk(2)])).toEqual([]);
    expect(configDifferences([mk(2)])).toEqual([]);
  });
});

describe("the fact sheet Gemini reads", () => {
  const scenarios = [
    { name: "Leave Mar 2029", config: mk(2), windDown: applyPreset("baseline", 2029) },
    { name: "Stay to Sep 2029", config: mk(8), windDown: applyPreset("maxFlow", 2029) },
  ];
  const facts = buildScenarioFacts({ scenarios, snapshot: DEFAULT_SNAPSHOT, now: new Date(2026, 11, 20), monteCarloRuns: 0 });

  it("has the money, the wind-down and the trade for each scenario", () => {
    expect(facts.map((f) => f.leaveWork)).toEqual(["Mar 2029", "Sep 2029"]);
    expect(facts[1].wd.workingWeeksLeft).toBeGreaterThan(facts[0].wd.workingWeeksLeft);
    expect(facts[0].trade).toBe("Fewest working weeks");
    expect(facts[1].trade).toMatch(/^\+\d+ wks/);
    expect(facts[0].monteCarloSuccess).toBeNull(); // skipped in this test
  });

  it("renders what differs first, then each scenario's numbers", () => {
    const text = renderCompareFacts(facts, scenarios.map((s) => s.config));
    expect(text.indexOf("## What differs")).toBe(0);
    expect(text).toContain("career_path.exit_month: Leave Mar 2029 = 2 | Stay to Sep 2029 = 8");
    expect(text).toContain("## Stay to Sep 2029");
    expect(text).toContain("Wind-down from this week to the exit:");
    expect(text).toContain("The trade (vs the scenario with the fewest working weeks");
  });
});
