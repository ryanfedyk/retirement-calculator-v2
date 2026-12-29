import { describe, it, expect } from "vitest";
import { shortMoney, walletSummaries } from "@/lib/walletSummary";
import { DEFAULT_SIM_CONFIG, DEFAULT_SNAPSHOT } from "@/config/sharedConfig";

describe("shortMoney", () => {
  it("compacts amounts", () => {
    expect(shortMoney(950)).toBe("$950");
    expect(shortMoney(2500)).toBe("$2.5k");
    expect(shortMoney(5000)).toBe("$5k");
    expect(shortMoney(120000)).toBe("$120k");
    expect(shortMoney(1_250_000)).toBe("$1.3M");
    expect(shortMoney(12_000_000)).toBe("$12M");
  });
});

describe("walletSummaries", () => {
  it("summarizes each card", () => {
    const config = { ...DEFAULT_SIM_CONFIG, use_equity_comp: false };
    const baseline = {
      ...config,
      income_profile: { ...config.income_profile, gross_annual_salary: 120000 },
      spending: { ...config.spending, monthly_lifestyle: 5000, travel_monthly: 2000 },
      life_events: [{ name: "Trip", year: 2030, cost: 10000 }],
    };
    const snapshot = {
      ...DEFAULT_SNAPSHOT,
      other_investments: [{ id: "a", name: "VTI", symbol: "VTI", shares: 10, cost_basis: 0, current_price: 100 }],
      liquid_assets: { ...DEFAULT_SNAPSHOT.liquid_assets, cash_savings: 20000 },
      retirement_assets: { ...DEFAULT_SNAPSHOT.retirement_assets, k401: 100000, roth_ira: 0, traditional_ira: 0 },
    };
    const s = walletSummaries(snapshot, config, baseline, { VTI: { price: 200 } });
    expect(s.income).toBe("$120k/yr");
    expect(s.equity).toBe("Off");
    expect(s.spending).toBe("$5k/mo + $2k travel");
    expect(s.events).toBe("1 event");
    expect(s.holdings).toBe("$2k"); // live price wins over the stored one
    expect(s.cash).toBe("$120k");
  });
});
