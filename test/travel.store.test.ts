import { describe, it, expect } from "vitest";
import { seedTravelBudget, useFinancialStore, type Scenario } from "@/store/useFinancialStore";
import { DEFAULT_SIM_CONFIG } from "@/config/sharedConfig";

/** A config as saved before the travel budget existed. */
const oldConfig = () => {
  const c = structuredClone(DEFAULT_SIM_CONFIG);
  const sp = c.spending as Record<string, unknown>;
  for (const k of Object.keys(sp)) if (k.startsWith("travel_")) delete sp[k];
  return c;
};
const baselineOf = (c: typeof DEFAULT_SIM_CONFIG) => ({
  income_profile: c.income_profile, market_assumptions: c.market_assumptions, spending: c.spending, tax_assumptions: c.tax_assumptions,
  social_security: c.social_security, medicare: c.medicare, life_events: c.life_events,
});

describe("seeding the travel budget on older plans", () => {
  it("gives plans without one the default $2,000 / $1,000 budget and curve", () => {
    const c = oldConfig();
    const sc: Scenario = { id: "a", name: "a", config: c, unlinked: [] };
    const out = seedTravelBudget({ baseline: baselineOf(c), scenarios: [sc], config: c });
    for (const sp of [out.baseline.spending, out.scenarios[0].config.spending, out.config.spending]) {
      expect(sp.travel_monthly).toBe(2000);
      expect(sp.travel_empty_nest_monthly).toBe(1000);
      expect(sp.travel_curve).toBe(true);
    }
    expect(out.baseline.spending.monthly_lifestyle).toBe(c.spending.monthly_lifestyle); // nothing else changes
  });

  it("leaves a budget you've set alone, even $0", () => {
    const c = structuredClone(DEFAULT_SIM_CONFIG);
    c.spending = { ...c.spending, travel_monthly: 0 };
    const input = { baseline: baselineOf(c), scenarios: [{ id: "a", name: "a", config: c, unlinked: [] }], config: c };
    expect(seedTravelBudget(input)).toBe(input);
  });

  it("runs when an older plan loads from the cloud", () => {
    const c = oldConfig();
    useFinancialStore.getState().hydrate({ baseline: baselineOf(c), scenarios: [{ id: "a", name: "a", config: c, unlinked: [] }], activeScenarioId: "a" });
    const st = useFinancialStore.getState();
    expect(st.baseline.spending.travel_monthly).toBe(2000);
    expect(st.config.spending.travel_monthly).toBe(2000);
  });
});
