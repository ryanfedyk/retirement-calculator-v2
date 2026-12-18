import { describe, it, expect, beforeEach } from "vitest";
import { applyPreset, AMI, buildContext, DEFAULT_WIND_DOWN } from "@/lib/windDown/model";
import { migratePlans, summarizePlan } from "@/lib/windDown/plans";
import { tradeoffs, formatTradeoff } from "@/lib/windDown/tradeoff";
import { buildWindDownBrief } from "@/lib/windDown/brief";
import { selectPrimaryPlan } from "@/lib/digest/selectPrimaryPlan";
import { buildScenarioReport } from "@/lib/scenarioReport";
import { useFinancialStore, adoptWindDown, type Scenario } from "@/store/useFinancialStore";
import { DEFAULT_SIM_CONFIG, DEFAULT_SNAPSHOT } from "@/config/sharedConfig";

const EXIT = 2029;
const NOW = new Date(2026, 11, 18);
const cfg = (exitMonth: number) => {
  const c = structuredClone(DEFAULT_SIM_CONFIG);
  c.career_path = { ...c.career_path, exit_year: EXIT, exit_month: exitMonth };
  return c;
};

describe("the scenario's leave-work date is the wind-down's exit", () => {
  it("buildContext takes the exit month from the scenario when given", () => {
    const st = applyPreset("baseline", EXIT); // its own stored exit is April
    expect(buildContext(EXIT, st, 2026).exitAMI).toBe(AMI(EXIT, 3));
    expect(buildContext(EXIT, st, 2026, undefined, 2).exitAMI).toBe(AMI(EXIT, 2));
  });
  it("the brief and the summary follow it too", () => {
    const st = applyPreset("baseline", EXIT);
    expect(buildWindDownBrief({ raw: st, exitYear: EXIT, exitMonth: 2, now: NOW })!.exit.when).toBe("Mar 2029");
    const may = summarizePlan(st, EXIT, NOW, 4), mar = summarizePlan(st, EXIT, NOW, 2);
    expect(may.exit).toBe("May 2029");
    expect(may.workingWeeksLeft).toBeGreaterThan(mar.workingWeeksLeft); // two more months at work
  });
});

describe("summaries and stored-plan migration", () => {
  it("drops malformed stored plans and migrates the rest", () => {
    const ok = { id: "p", name: "Mine", savedAt: 5, state: applyPreset("split", EXIT) };
    expect(migratePlans([ok, null, { id: 3 }, "x"]).map((p) => p.id)).toEqual(["p"]);
    expect(migratePlans("garbage")).toEqual([]);
  });
  it("an earlier team change skips a promo season: fewer friction weeks", () => {
    const base = summarizePlan(applyPreset("baseline", EXIT), EXIT, NOW, 3);
    const early = summarizePlan(applyPreset("maxFlow", EXIT), EXIT, NOW, 3);
    expect(early.ahead.friction).toBeLessThan(base.ahead.friction);
    expect(summarizePlan(applyPreset("ltd", EXIT), EXIT, NOW, 3).exit).toBe("Apr 2029 · LTD");
  });
});

describe("the trade between working weeks and net worth", () => {
  it("measures each scenario against the one with the fewest working weeks", () => {
    const t = tradeoffs([
      { id: "early", workingWeeks: 80, netWorth: 3_000_000 },
      { id: "late", workingWeeks: 92, netWorth: 3_180_000 },
      { id: "same", workingWeeks: 80, netWorth: 3_050_000 },
    ]);
    expect(t.early).toEqual({ kind: "reference" });
    expect(t.late).toMatchObject({ kind: "trade", extraWeeks: 12, extraNetWorth: 180_000, perWeek: 15_000 });
    expect(t.same).toEqual({ kind: "same" });
    expect(formatTradeoff(t.late)).toBe("+12 wks · +$180k ($15k/wk)");
    expect(formatTradeoff(t.early)).toBe("Fewest working weeks");
  });
  it("has nothing to say with a single scenario or no projections", () => {
    expect(tradeoffs([{ id: "a", workingWeeks: 1, netWorth: 1 }]).a).toBeNull();
    expect(tradeoffs([{ id: "a", workingWeeks: 1, netWorth: null }, { id: "b", workingWeeks: 2, netWorth: 5 }]).a).toBeNull();
  });
});

describe("each scenario owns its wind-down", () => {
  const sc = (id: string, windDown?: Scenario["windDown"]): Scenario => ({ id, name: id, config: cfg(2), unlinked: [], windDown });

  it("adoptWindDown gives every scenario a plan and turns saved plans into scenarios, once", () => {
    const shared = applyPreset("baseline", EXIT);
    const legacy = [{ id: "p1", name: "Two leaves", savedAt: 1, state: { ...applyPreset("split", EXIT), exitAMI: AMI(EXIT, 5) } }];
    const first = adoptWindDown({ scenarios: [sc("a"), sc("b", applyPreset("ltd", EXIT))], activeScenarioId: "a", primaryScenarioId: "a", windDown: shared, windDownPlans: legacy });
    expect(first.scenarios.map((s) => s.name)).toEqual(["a", "b", "Two leaves"]);
    expect(first.scenarios[0].windDown).toEqual(shared);
    expect(first.scenarios[1].windDown!.ltd).toBe(true);                     // kept its own
    const converted = first.scenarios[2];
    expect(converted.id).toBe("wd-p1");
    expect(converted.windDown!.reliefStartAMI).toBe(legacy[0].state.reliefStartAMI);
    expect(converted.config.career_path.exit_month).toBe(5);                 // the plan's exit month carries over
    expect(first.windDown).toEqual(shared);                                  // the active scenario's plan
    const again = adoptWindDown({ scenarios: first.scenarios, activeScenarioId: "a", primaryScenarioId: "a", windDown: shared, windDownPlans: legacy });
    expect(again.scenarios).toHaveLength(3);                                  // idempotent
  });

  beforeEach(() => {
    const a = sc("a", applyPreset("baseline", EXIT)), b = sc("b", applyPreset("ltd", EXIT));
    useFinancialStore.setState({ scenarios: [a, b], activeScenarioId: "a", primaryScenarioId: "a", config: a.config, windDown: a.windDown!, windDownPlans: [], windDownPlanId: null });
  });

  it("edits go to the active scenario; switching scenarios switches the plan", () => {
    const s = useFinancialStore.getState();
    s.setWindDown({ ...s.windDown, switchAMI: AMI(2027, 5) });
    expect(useFinancialStore.getState().scenarios[0].windDown!.switchAMI).toBe(AMI(2027, 5));
    expect(useFinancialStore.getState().scenarios[1].windDown!.switchAMI).not.toBe(AMI(2027, 5));
    useFinancialStore.getState().setActiveScenario("b");
    expect(useFinancialStore.getState().windDown.ltd).toBe(true);
    useFinancialStore.getState().setActiveScenario("a");
    expect(useFinancialStore.getState().windDown.switchAMI).toBe(AMI(2027, 5));
  });

  it("a variation copies the wind-down, and the copy is independent", () => {
    useFinancialStore.getState().duplicateScenario("Variation");
    const st = useFinancialStore.getState();
    expect(st.scenarios).toHaveLength(3);
    expect(st.activeScenarioId).toBe(st.scenarios[2].id);
    st.setWindDown({ ...st.windDown, ltd: true });
    expect(useFinancialStore.getState().scenarios[2].windDown!.ltd).toBe(true);
    expect(useFinancialStore.getState().scenarios[0].windDown!.ltd).toBe(false);
  });

  it("loading from the cloud converts legacy saved plans and clears them", () => {
    const legacy = [{ id: "p9", name: "Cloud plan", savedAt: 1, state: applyPreset("maxFlow", EXIT) }];
    const a = sc("a");
    useFinancialStore.getState().hydrate({ scenarios: [a], activeScenarioId: "a", primaryScenarioId: "a", windDown: DEFAULT_WIND_DOWN, windDownPlans: legacy });
    const st = useFinancialStore.getState();
    expect(st.scenarios.map((s) => s.name)).toEqual(["a", "Cloud plan"]);
    expect(st.windDownPlans).toEqual([]);
    expect(st.scenarios.every((s) => s.windDown)).toBe(true);
  });
});

describe("the daily brief and the export use the scenario's own plan", () => {
  it("selectPrimaryPlan returns the primary scenario's wind-down (falling back to the shared one)", () => {
    const own = applyPreset("ltd", EXIT), shared = applyPreset("baseline", EXIT);
    const doc = { snapshot: DEFAULT_SNAPSHOT, primaryScenarioId: "b", windDown: shared, scenarios: [{ id: "a", config: cfg(2) }, { id: "b", config: cfg(2), windDown: own }] };
    expect(selectPrimaryPlan(doc)!.windDown).toBe(own);
    expect(selectPrimaryPlan({ ...doc, primaryScenarioId: "a" })!.windDown).toBe(shared);
  });

  it("the LLM export includes the week-by-week wind-down and a yearly trajectory", () => {
    const text = buildScenarioReport({
      scenarioName: "Test", snapshot: DEFAULT_SNAPSHOT, config: cfg(2), includeMonteCarlo: false,
      generatedAt: NOW.toISOString(), windDown: { ...applyPreset("baseline", EXIT), items: [{ id: "i", label: "Work travel", energy: null, startAWI: 2973, endAWI: 2973 }] },
    });
    expect(text).toContain("## 13. Wind-down plan");
    expect(text).toContain("- **Exit:** Mar 2029");
    expect(text).toContain("| Work travel |");
    expect(text).toContain("(this week)");
    expect(text).toContain("### Net-worth trajectory (yearly, today's dollars)");
    expect(text).toContain("## 14. Known simplifications");
    expect(buildScenarioReport({ scenarioName: "T", snapshot: DEFAULT_SNAPSHOT, config: cfg(2), includeMonteCarlo: false })).toContain("## 13. Known simplifications");
  });
});
