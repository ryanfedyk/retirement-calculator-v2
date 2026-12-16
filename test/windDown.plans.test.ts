import { describe, it, expect, beforeEach } from "vitest";
import { applyPreset, AWI, AMI } from "@/lib/windDown/model";
import { migratePlans, samePlan, suggestPlanName, summarizePlan } from "@/lib/windDown/plans";
import { useFinancialStore } from "@/store/useFinancialStore";

const EXIT = 2029;
const NOW = new Date(2026, 11, 16);

describe("plan helpers", () => {
  it("a layer toggle doesn't count as an edit, but a timing change does", () => {
    const a = applyPreset("baseline", EXIT);
    expect(samePlan(a, { ...a, layers: { ...a.layers, promo: false } })).toBe(true);
    expect(samePlan(a, { ...a, switchAMI: AMI(2027, 5) })).toBe(false);
    expect(samePlan(a, { ...a, items: [{ id: "x", label: "Trip", energy: null, startAWI: AWI(2027, 6, 1), endAWI: AWI(2027, 6, 1) }] })).toBe(false);
  });

  it("suggests the preset's name, numbered when taken", () => {
    const a = applyPreset("baseline", EXIT);
    expect(suggestPlanName(a, [])).toBe("1-leave baseline");
    expect(suggestPlanName(a, [{ id: "1", name: "1-leave baseline", savedAt: 0, state: a }])).toBe("1-leave baseline 2");
  });

  it("drops malformed stored plans and migrates the rest", () => {
    const ok = { id: "p", name: "Mine", savedAt: 5, state: applyPreset("split", EXIT) };
    expect(migratePlans([ok, null, { id: 3 }, "x"]).map((p) => p.id)).toEqual(["p"]);
    expect(migratePlans("garbage")).toEqual([]);
  });

  it("summarizes a plan from today forward", () => {
    const s = summarizePlan(applyPreset("baseline", EXIT), EXIT, NOW);
    expect(s.ahead.protected + s.ahead.coast + s.ahead.flow + s.ahead.friction).toBe(s.aheadTotal);
    expect(s.exit).toBe("Apr 2029");
    expect(s.road[0]).toMatchObject({ month: "Dec", year: 2026 });
    expect(summarizePlan(applyPreset("ltd", EXIT), EXIT, NOW).exit).toBe("Apr 2029 · LTD");
  });

  it("an earlier team change skips a promo season: fewer friction weeks", () => {
    const base = summarizePlan(applyPreset("baseline", EXIT), EXIT, NOW);
    const early = summarizePlan(applyPreset("maxFlow", EXIT), EXIT, NOW);
    expect(early.ahead.friction).toBeLessThan(base.ahead.friction);
  });
});

describe("saving and loading plans in the store", () => {
  beforeEach(() => {
    useFinancialStore.setState({ windDown: applyPreset("baseline", EXIT), windDownPlans: [], windDownPlanId: null });
  });

  it("saves the working plan, overwrites it on Save, and adds a new one on Save as", () => {
    const s = useFinancialStore.getState();
    const id = s.saveWindDownPlan();
    expect(useFinancialStore.getState().windDownPlans).toHaveLength(1);
    expect(useFinancialStore.getState().windDownPlanId).toBe(id);

    s.setWindDown({ ...useFinancialStore.getState().windDown, switchAMI: AMI(2027, 5) });
    expect(useFinancialStore.getState().saveWindDownPlan()).toBe(id); // overwrite
    expect(useFinancialStore.getState().windDownPlans[0].state.switchAMI).toBe(AMI(2027, 5));

    const id2 = useFinancialStore.getState().saveWindDownPlan({ name: "Early change", asNew: true });
    expect(id2).not.toBe(id);
    expect(useFinancialStore.getState().windDownPlans.map((p) => p.name)).toEqual(["1-leave baseline", "Early change"]);
    expect(useFinancialStore.getState().windDownPlanId).toBe(id2);
  });

  it("loading a plan keeps the current layer toggles; saved copies aren't changed by later edits", () => {
    const s = useFinancialStore.getState();
    const id = s.saveWindDownPlan({ name: "A" });
    s.setWindDown({ ...useFinancialStore.getState().windDown, switchAMI: AMI(2028, 0), layers: { life: true, promo: false, reviews: true, vests: true } });
    expect(useFinancialStore.getState().windDownPlans[0].state.switchAMI).not.toBe(AMI(2028, 0)); // the copy is independent
    useFinancialStore.getState().loadWindDownPlan(id);
    const wd = useFinancialStore.getState().windDown;
    expect(wd.switchAMI).toBe(applyPreset("baseline", EXIT).switchAMI);
    expect(wd.layers).toEqual({ life: true, promo: false, reviews: true, vests: true });
  });

  it("renames and deletes; deleting the open plan leaves the work unsaved", () => {
    const s = useFinancialStore.getState();
    const id = s.saveWindDownPlan({ name: "A" });
    s.renameWindDownPlan(id, "  Renamed  ");
    expect(useFinancialStore.getState().windDownPlans[0].name).toBe("Renamed");
    s.renameWindDownPlan(id, "   ");
    expect(useFinancialStore.getState().windDownPlans[0].name).toBe("Renamed"); // blank names are ignored
    s.deleteWindDownPlan(id);
    expect(useFinancialStore.getState().windDownPlans).toEqual([]);
    expect(useFinancialStore.getState().windDownPlanId).toBeNull();
  });

  it("restores saved plans from the cloud", () => {
    const plan = { id: "c1", name: "From cloud", savedAt: 1, state: applyPreset("split", EXIT) };
    useFinancialStore.getState().hydrate({ windDownPlans: [plan], windDownPlanId: "c1" });
    expect(useFinancialStore.getState().windDownPlans.map((p) => p.name)).toEqual(["From cloud"]);
    expect(useFinancialStore.getState().windDownPlanId).toBe("c1");
  });
});
