import { describe, it, expect } from "vitest";
import { runSimulation, runSimulationConverged, findIndependencePoint, assessPlan, toDisplayDollars, findRetirementWindow, findCashflowFiPoint, rsuGrantSplit } from "@/engine/calculator";
import { estimateMonthlySocialSecurity } from "@/engine/social_security";
import { calculateTax } from "@/engine/tax_engine";
import type { FinancialSnapshot, SimulationConfiguration } from "@/engine/calculator";
import { DEFAULT_SIM_CONFIG, DEFAULT_SNAPSHOT } from "@/config/sharedConfig";

// Deep-clone the shared blank-slate defaults so each test can tweak freely
// without leaking state between cases.
// These tests isolate other behaviours with hand-tuned spending, so the travel
// budget (on by default) is switched off here; travel has its own tests below.
const baseConfig = (): SimulationConfiguration => {
  const c = structuredClone(DEFAULT_SIM_CONFIG);
  c.spending = { ...c.spending, travel_monthly: 0, travel_empty_nest_monthly: 0 };
  return c;
};
const baseSnap   = (): FinancialSnapshot      => structuredClone(DEFAULT_SNAPSHOT);

const YEAR = new Date().getFullYear();

describe("runSimulation — invariants", () => {
  it("is deterministic: identical inputs produce identical output", () => {
    const a = runSimulation(baseSnap(), baseConfig(), 200);
    const b = runSimulation(baseSnap(), baseConfig(), 200);
    expect(a).toEqual(b);
  });

  it("compounds a pure asset at the configured geometric rate (no income/expenses)", () => {
    const cfg = idleRetiree();
    cfg.market_assumptions.market_return_rate = 7;
    cfg.market_assumptions.volatility_drag = 0;
    cfg.market_assumptions.inflation_rate = 0; // isolate nominal == real growth

    const traj = runSimulation(idleSnap(1_000_000), cfg, 200);
    // One clean year of growth (no contributions/withdrawals) → exactly 7%.
    expect(traj[24].liquidCash / traj[12].liquidCash).toBeCloseTo(1.07, 3);
  });
});

describe("findCashflowFiPoint — survival-based FI", () => {
  it("flags an over-funded household as FI at/near the start", () => {
    const snap = baseSnap();
    snap.liquid_assets.cash_savings    = 6_000_000;
    snap.liquid_assets.vanguard_bridge = 0;
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 60;                 // age 60, ~40-year horizon
    cfg.spending.monthly_lifestyle  = 4_000;    // ~0.8% withdrawal on $6M
    cfg.spending.healthcare_premium = 0;
    cfg.spending.mortgage_payment   = 0;
    const fi = findCashflowFiPoint(snap, cfg, 200);
    expect(fi).toBeDefined();
    expect(fi!.monthIndex).toBeLessThan(24);    // FI now or within ~2 years
  });

  it("returns undefined when an immediate retirement never survives", () => {
    const snap = baseSnap();
    snap.liquid_assets.cash_savings    = 200_000;
    snap.liquid_assets.vanguard_bridge = 0;
    snap.retirement_assets = { k401: 0, traditional_ira: 0, roth_ira: 0 };
    snap.other_investments = [];
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 45;                    // long horizon to fund
    cfg.income_profile.gross_annual_salary = 0;    // no income to accumulate from
    cfg.spending.monthly_lifestyle = 9_000;        // way over what $200k supports
    expect(findCashflowFiPoint(snap, cfg, 200)).toBeUndefined();
  });

  it("reports FI only once the plan has a real cushion — not a tight, SS-rescued near-$0 plan", () => {
    // Regression: a plan that technically never hits exactly $0 only because Social
    // Security rescues a near-zero portfolio late in retirement is NOT "funded to
    // 100" — its wealth chart nose-dives toward zero. Retiring AT the reported FI
    // date must be genuinely on-track (a real reserve), not razor-thin.
    const snap = baseSnap();
    snap.liquid_assets.cash_savings    = 150_000;
    snap.liquid_assets.vanguard_bridge = 0;
    snap.retirement_assets = { k401: 800_000, traditional_ira: 0, roth_ira: 150_000 };
    snap.other_investments = [{ id: "1", name: "VTI", symbol: "VTI", shares: 1500, cost_basis: 150, current_price: 270, expected_return: 7 }];
    snap.liabilities = { ...snap.liabilities, mortgage_balance: 1_400_000, mortgage_interest_rate: 3, property_value: 2_600_000 };
    const cfg = baseConfig();
    cfg.birth_year = 1980;
    cfg.spending.housing_type = "mortgage";
    cfg.spending.monthly_lifestyle = 7_500;
    cfg.income_profile.gross_annual_salary  = 300_000;
    cfg.income_profile.monthly_rental_income = 2_000;

    const fi = findCashflowFiPoint(snap, cfg, 270);
    expect(fi).toBeDefined();
    // Rebuild the exact "retire at the reported FI date" scenario and confirm it's
    // on-track — the guarantee findCashflowFiPoint now makes.
    const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const [mo, yr] = fi!.date.split(" ");
    const atFi = {
      ...structuredClone(cfg),
      career_path: { ...cfg.career_path, exit_year: Number(yr), exit_month: MONTHS.indexOf(mo), use_sabbatical: false, use_jump: false, use_bridge: false },
    };
    expect(assessPlan(runSimulation(snap, atFi, 270)).health).toBe("on-track");
  });

  it("earliest retirement year is the on-track threshold — retire the year before and the plan is not funded", () => {
    // The exit slider's "Earliest YYYY" caption and the FI card's reached/not-reached
    // must agree: retiring AT `earliest` is on-track; retiring the year before is not,
    // so setting an exit earlier than you can afford leaves you drawing down (FI card
    // then reads "not reached").
    const snap = baseSnap();
    snap.liquid_assets.cash_savings    = 150_000;
    snap.liquid_assets.vanguard_bridge = 0;
    snap.retirement_assets = { k401: 800_000, traditional_ira: 0, roth_ira: 150_000 };
    snap.other_investments = [{ id: "1", name: "VTI", symbol: "VTI", shares: 1500, cost_basis: 150, current_price: 270, expected_return: 7 }];
    snap.liabilities = { ...snap.liabilities, mortgage_balance: 1_400_000, mortgage_interest_rate: 3, property_value: 2_600_000 };
    const cfg = baseConfig();
    cfg.birth_year = 1980;
    cfg.spending.housing_type = "mortgage";
    cfg.spending.monthly_lifestyle = 7_500;
    cfg.income_profile.gross_annual_salary = 300_000;
    cfg.career_path = { ...cfg.career_path, use_sabbatical: false, use_jump: false, use_bridge: false };

    const win = findRetirementWindow(snap, cfg, 270);
    expect(win.earliest).not.toBeNull();
    const atExit = (yr: number) => assessPlan(runSimulation(snap, { ...structuredClone(cfg), career_path: { ...cfg.career_path, exit_year: yr } }, 270)).health;
    expect(atExit(win.earliest!)).toBe("on-track");           // retiring at earliest is funded
    expect(atExit(win.earliest! - 1)).not.toBe("on-track");   // a year sooner is not
  });

  it("is independent of the Rule-of-25 heuristic — guaranteed income can make you FI below 25×", () => {
    // Rental + (eventual) Social Security cover most of a modest lifestyle, so the
    // cash-flow plan survives even though gross spending × 25 dwarfs the portfolio.
    const snap = baseSnap();
    snap.liquid_assets.cash_savings    = 900_000;
    snap.liquid_assets.vanguard_bridge = 0;
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 62;
    cfg.spending.monthly_lifestyle  = 4_500;
    cfg.spending.healthcare_premium = 0;
    cfg.spending.mortgage_payment   = 0;
    cfg.income_profile.monthly_rental_income = 3_500; // strong guaranteed offset
    const fi = findCashflowFiPoint(snap, cfg, 200);
    expect(fi).toBeDefined();
  });
});

describe("ACA subsidy: coverage-year MAGI via convergence", () => {
  function acaScenario() {
    const snap = baseSnap();
    snap.liquid_assets.cash_savings    = 500_000;
    snap.liquid_assets.vanguard_bridge = 0;
    snap.retirement_assets = { k401: 400_000, traditional_ira: 0, roth_ira: 900_000 };
    snap.other_investments = [{ id: "1", name: "VTI", symbol: "VTI", shares: 3000, cost_basis: 150, current_price: 270, expected_return: 7 }];
    snap.liabilities = { ...snap.liabilities, mortgage_balance: 0, consumer_debt: 0, property_value: 0 };
    const cfg = baseConfig();
    cfg.birth_year = 1975;                       // pre-65 through early retirement
    cfg.spending.housing_type = "rent";
    cfg.spending.monthly_lifestyle  = 5_000;
    cfg.spending.healthcare_premium = 2_000;     // unsubsidized $2k/mo
    cfg.income_profile.gross_annual_salary = 400_000; // high wages while working
    // Exit TWO years out, not one, so there's a FULL working calendar year in the
    // simulation before retirement regardless of what month the sim starts. With a
    // one-year gap a sim that starts late in the year (e.g. December) only models a
    // stub prior year (~1 month of wages), which understates the prior-year MAGI
    // proxy and wrongly grants the single-pass run a subsidy too — making this a
    // date-fragile fixture. The two-year gap pins the "prior year had high wages"
    // premise the test depends on.
    cfg.career_path = { ...cfg.career_path, exit_year: YEAR + 2, use_sabbatical: false, use_jump: false, use_bridge: false };
    return { snap, cfg };
  }
  const firstRetired = (t: ReturnType<typeof runSimulation>) => t.find((p) => p.currentPhase === "RETIRED")!;

  it("applies the first-retirement-year subsidy that a prior-year (high-wage) proxy denies", () => {
    const { snap, cfg } = acaScenario();
    const single = runSimulation(snap, cfg, 270);           // prior-year proxy: still sees $400k wages
    const conv   = runSimulationConverged(snap, cfg, 270);  // same-year MAGI: living off assets, low
    expect(firstRetired(conv).healthcareCost).toBeLessThan(firstRetired(single).healthcareCost * 0.85);
  });

  it("converges to the single-pass result in steady-state (prior-year ≈ same-year once retired)", () => {
    const { snap, cfg } = acaScenario();
    const single = runSimulation(snap, cfg, 270);
    const conv   = runSimulationConverged(snap, cfg, 270);
    const retired = (t: ReturnType<typeof runSimulation>) => t.filter((p) => p.currentPhase === "RETIRED");
    // ~3 years into retirement, wages are long gone so both bases agree.
    expect(retired(conv)[40].healthcareCost).toBeCloseTo(retired(single)[40].healthcareCost, -2);
  });

  it("is deterministic", () => {
    const { snap, cfg } = acaScenario();
    expect(runSimulationConverged(snap, cfg, 270)).toEqual(runSimulationConverged(snap, cfg, 270));
  });
});

describe("balance-sheet reconciliation", () => {
  function reconSnap(): FinancialSnapshot {
    const snap = baseSnap();
    snap.liquid_assets.cash_savings    = 45_000;
    snap.liquid_assets.vanguard_bridge = 0;
    snap.retirement_assets.k401            = 600_000;
    snap.retirement_assets.traditional_ira = 27_338;
    snap.retirement_assets.roth_ira        = 40_000;
    snap.education_assets = { total_529: 94_817, accounts: [{ id: "a", name: "529", balance: 94_817 }] };
    snap.other_investments = [
      { id: "1", name: "Vanguard", symbol: "VTI",  shares: 1000, cost_basis: 100, current_price: 300, expected_return: 7 },
      { id: "2", name: "Google",   symbol: "GOOG", shares: 500,  cost_basis: 40,  current_price: 180, expected_return: 8 },
    ];
    snap.liabilities = { ...snap.liabilities, mortgage_balance: 0, consumer_debt: 0, property_value: 0 };
    return snap;
  }
  function reconCfg(): SimulationConfiguration {
    const cfg = baseConfig();
    cfg.use_equity_comp     = true;
    cfg.concentrated_symbol = "GOOG";
    return cfg;
  }

  // The core invariant, checkable from the point's own fields with no hardcoded
  // amounts: net worth (excl. home) = gross investable + 529 − consumer debt. With
  // consumer debt zeroed it collapses to a clean equality that must hold EVERY
  // month, not just month 0.
  it("net worth = gross investable + 529 (consumer debt zeroed), every month", () => {
    const traj = runSimulation(reconSnap(), reconCfg(), 180);
    for (const p of traj) {
      expect(p.totalNetWorth).toBeCloseTo(p.investableAssets + p.educationAssets, -1);
    }
  });

  // The specific bug behind the ~$39k mismatch flagged in review: vested RSU shares
  // held OUTSIDE other_investments (via share_counts.google_shares) ARE part of
  // gross investable, so the report must itemize them. Prove they're counted by
  // toggling only those shares and confirming gross investable moves by ~their value.
  it("counts vested RSU shares held outside the portfolio (share_counts)", () => {
    const withRsu = reconSnap();
    withRsu.share_counts = { ...withRsu.share_counts, google_shares: 200, cost_basis: 40, live_stock_price: 180 };
    const without = reconSnap();
    without.share_counts = { ...without.share_counts, google_shares: 0, cost_basis: 40, live_stock_price: 180 };

    const a = runSimulation(withRsu, reconCfg(), 180)[0];
    const b = runSimulation(without, reconCfg(), 180)[0];
    // 200 extra shares near $180 ≈ $36k of gross investable (allow month-0 drift).
    expect(a.investableAssets - b.investableAssets).toBeGreaterThan(33_000);
    expect(a.investableAssets - b.investableAssets).toBeLessThan(37_000);
  });
});

describe("dated RSU grants vest from their OWN grant date (not N years from today)", () => {
  // Isolate RSU vesting as the only income and keep prices flat, so a point's
  // grossIncome is exactly the RSU vest value: shares/(vy*12) per month × 12 × price.
  function grantCfg(): SimulationConfiguration {
    const cfg = baseConfig();
    cfg.use_equity_comp = true;
    cfg.concentrated_symbol = "GOOG";
    cfg.career_path.exit_year = YEAR + 30;   // stay in the working (GOOGLE) phase throughout
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.income_profile.gross_annual_salary = 0;
    cfg.income_profile.target_bonus_rate = 0;
    cfg.income_profile.annual_equity_grant = 0;
    cfg.income_profile.monthly_rental_income = 0;
    cfg.income_profile.monthly_parttime_income = 0;
    cfg.income_profile.use_partner_income = false;
    cfg.income_profile.initial_unvested_shares = 0;
    cfg.income_profile.income_growth_rate = 0;
    cfg.market_assumptions.goog_growth_rate = 0; // flat price → units map cleanly to $
    cfg.market_assumptions.inflation_rate = 0;   // nominal == real
    return cfg;
  }
  function grantSnap(): FinancialSnapshot {
    const snap = baseSnap();
    snap.share_counts = { ...snap.share_counts, google_shares: 0, cost_basis: 40, live_stock_price: 100 };
    return snap;
  }

  it("a 2-year-old 4-year grant finishes vesting ~2 years out, not 4", () => {
    const cfg = grantCfg();
    // 480 shares over 4y = 10 sh/mo × $100 × 12 = $12,000/yr while inside the window.
    cfg.income_profile.rsu_grants = [{ id: "g1", grant_date: `${YEAR - 2}-01`, shares: 480, vesting_years: 4 }];
    const traj = runSimulation(grantSnap(), cfg, 72);
    // salaryAndEquityNet is RSU-only here (salary zeroed), net of FICA/tax → < $12k gross.
    expect(traj[6].salaryAndEquityNet).toBeGreaterThan(5_000);   // still mid-vest early on (net of tax on ~$12k gross)
    expect(traj[6].salaryAndEquityNet).toBeLessThan(10_000);
    // Granted 2y before today → its 4y schedule ends ~2y out, so it's DONE by month 30.
    expect(traj[30].salaryAndEquityNet).toBeLessThan(500);
  });

  it("grants REPLACE the aggregate initial_unvested_shares when present", () => {
    // Aggregate lump: 480 shares over 4y FROM TODAY → still vesting at month 30.
    const agg = grantCfg();
    agg.income_profile.initial_unvested_shares = 480;
    agg.income_profile.vesting_years = 4;
    expect(runSimulation(grantSnap(), agg, 72)[30].salaryAndEquityNet).toBeGreaterThan(5_000);

    // Same 480 shares as a grant dated 2y ago → finished by month 30. The aggregate
    // fields are set too, to prove the grant list overrides them.
    const grant = grantCfg();
    grant.income_profile.initial_unvested_shares = 480;
    grant.income_profile.vesting_years = 4;
    grant.income_profile.rsu_grants = [{ id: "g", grant_date: `${YEAR - 2}-01`, shares: 480, vesting_years: 4 }];
    expect(runSimulation(grantSnap(), grant, 72)[30].salaryAndEquityNet).toBeLessThan(500);
  });

  it("autosale routes vested RSUs to cash/brokerage, not the concentrated position", () => {
    const mk = (auto: boolean) => {
      const c = grantCfg();
      c.spending.monthly_lifestyle = 0;                 // no deficit → nothing is force-sold
      c.market_assumptions.market_return_rate = 0;      // isolate routing: no differential growth
      c.income_profile.rsu_grants = [{ id: "g", grant_date: `${YEAR}-01`, shares: 480, vesting_years: 4 }];
      c.auto_sell_rsus = auto;
      return c;
    };
    const snapWithCash = () => { const s = grantSnap(); s.liquid_assets.cash_savings = 100_000; return s; };
    const hold = runSimulation(snapWithCash(), mk(false), 24);
    const sell = runSimulation(snapWithCash(), mk(true), 24);
    const m = 12;
    // Held → after-tax shares pile up in the concentrated position; autosale → ~nothing there.
    expect(hold[m].googValue).toBeGreaterThan(1_500);
    expect(sell[m].googValue).toBeLessThan(500);
    // Autosale puts the after-tax proceeds in cash/brokerage instead.
    expect(sell[m].liquidCash).toBeGreaterThan(hold[m].liquidCash + 1_500);
    // Same after-tax value, just a different bucket → total net worth barely moves.
    expect(Math.abs(sell[m].totalNetWorth - hold[m].totalNetWorth)).toBeLessThan(1_000);
  });
});

describe("rsuGrantSplit — vested-to-date is day-aware", () => {
  const g = (grant_date: string, shares = 480, vesting_years = 4) => ({ id: "g", grant_date, shares, vesting_years });

  it("splits a part-vested grant into vested / still-to-vest shares", () => {
    const s = rsuGrantSplit(g("2024-03-15"), new Date(2026, 8, 26)); // 30 of 48 monthly tranches in
    expect(s.total).toBe(480);
    expect(s.vested).toBe(300);
    expect(s.unvested).toBe(180);
  });

  it("the grant-date DAY decides whether this month's tranche has vested yet", () => {
    const before = rsuGrantSplit(g("2024-03-15"), new Date(2026, 8, 10)); // before the 15th
    const after  = rsuGrantSplit(g("2024-03-15"), new Date(2026, 8, 20)); // after the 15th
    expect(after.vested - before.vested).toBe(10); // exactly one more monthly tranche (480 / 48)
  });

  it("a fully-vested grant is all vested, nothing left", () => {
    const s = rsuGrantSplit(g("2019-01-01"), new Date(2026, 8, 26));
    expect(s.vested).toBe(480);
    expect(s.unvested).toBe(0);
  });

  it("a future grant has vested nothing yet", () => {
    const s = rsuGrantSplit(g("2030-01-01"), new Date(2026, 8, 26));
    expect(s.vested).toBe(0);
    expect(s.unvested).toBe(480);
  });
});

describe("RSU vest day is independent of the grant date (e.g. Google's 25th)", () => {
  const g = (grant_date: string, shares = 480, vesting_years = 4) => ({ id: "g", grant_date, shares, vesting_years });

  it("vests on the given day-of-month, not the grant date's day", () => {
    // Granted mid-March 2024; vests on the 25th. As of 2026-09-27 the Sept-25 vest has landed.
    const s = rsuGrantSplit(g("2024-03-14"), new Date(2026, 8, 27), 25);
    expect(s.vested).toBe(310);   // 31 of 48 monthly tranches
    expect(s.unvested).toBe(170);
  });

  it("today's tranche counts only once the vest day has passed", () => {
    const before = rsuGrantSplit(g("2024-03-14"), new Date(2026, 8, 20), 25); // before the 25th
    const after  = rsuGrantSplit(g("2024-03-14"), new Date(2026, 8, 26), 25); // after the 25th
    expect(after.vested - before.vested).toBe(10); // one more monthly tranche (480 / 48)
  });

  it("a grant dated after the vest day starts one month later", () => {
    const early = rsuGrantSplit(g("2024-03-10"), new Date(2026, 8, 27), 25); // before the 25th → first vest in March
    const late  = rsuGrantSplit(g("2024-03-28"), new Date(2026, 8, 27), 25); // after the 25th → first vest in April
    expect(early.vested - late.vested).toBe(10);   // exactly one tranche apart
  });
});

// A retired, no-income, no-spend household whose only dynamic is asset growth —
// used to test compounding cleanly (no salary, 401k, backdoor Roth, SS, or spend).
function idleRetiree(): SimulationConfiguration {
  const cfg = baseConfig();
  cfg.birth_year = YEAR - 50;
  cfg.career_path.exit_year = YEAR;
  cfg.career_path.use_sabbatical = false;
  cfg.career_path.use_jump = false;
  cfg.career_path.use_bridge = false;
  cfg.income_profile.gross_annual_salary = 0;
  cfg.spending.monthly_lifestyle = 0;
  cfg.spending.healthcare_premium = 0;
  cfg.medicare.monthly_premium = 0;
  cfg.social_security.social_security_linked = false;
  cfg.social_security.monthly_amount = 0;
  cfg.market_assumptions.taxable_dividend_drag = 0; // isolate pure compounding
  return cfg;
}
function idleSnap(cash: number): FinancialSnapshot {
  const snap = baseSnap();
  snap.liquid_assets.cash_savings = cash;
  return snap;
}

describe("inheritance — per-scenario one-time windfall", () => {
  it("credits the amount to net worth in January of its year; the path before is untouched", () => {
    const cfg = idleRetiree();
    cfg.market_assumptions.market_return_rate = 0;
    cfg.market_assumptions.volatility_drag = 0;
    cfg.market_assumptions.inflation_rate = 0; // flat path → the jump is exactly the amount
    const withInh = structuredClone(cfg);
    withInh.inheritance = { enabled: true, year: YEAR + 2, amount: 300_000 };

    const base = runSimulation(idleSnap(1_000_000), cfg, 0);
    const inh  = runSimulation(idleSnap(1_000_000), withInh, 0);

    const janIdx = inh.findIndex((p) => p.date === `Jan ${YEAR + 2}`);
    expect(janIdx).toBeGreaterThan(0);
    expect(inh[janIdx - 1].totalNetWorth).toBeCloseTo(base[janIdx - 1].totalNetWorth, 3);
    expect(inh[janIdx].totalNetWorth - base[janIdx].totalNetWorth).toBeCloseTo(300_000, 0);
  });

  it("a disabled inheritance changes nothing", () => {
    const off = idleRetiree();
    off.inheritance = { enabled: false, year: YEAR + 2, amount: 300_000 };
    expect(runSimulation(idleSnap(1_000_000), off, 0)).toEqual(runSimulation(idleSnap(1_000_000), idleRetiree(), 0));
  });
});

describe("findRetirementWindow — earliest fundable & recommended exit years", () => {
  it("returns ordered years (recommended no earlier than earliest) for a fundable plan", () => {
    const win = findRetirementWindow(idleSnap(5_000_000), baseConfig(), 0);
    expect(win.earliest).not.toBeNull();
    if (win.earliest != null && win.recommended != null) {
      expect(win.recommended).toBeGreaterThanOrEqual(win.earliest);
    }
  });

  it("never returns a year before the current year", () => {
    const win = findRetirementWindow(idleSnap(5_000_000), baseConfig(), 0);
    if (win.earliest != null) expect(win.earliest).toBeGreaterThanOrEqual(YEAR);
  });
});

describe("assessPlan — solvency is separate from the FI flag", () => {
  it("flags a retiree who outspends modest assets as a shortfall (runs out of money)", () => {
    const cfg = idleRetiree();
    cfg.spending.monthly_lifestyle = 8_000; // ~$96k/yr with no income to cover it
    const traj = runSimulation(idleSnap(300_000), cfg, 0);
    const a = assessPlan(traj);
    expect(a.health).toBe("shortfall");
    expect(a.depletion).toBeDefined();
  });

  it("does not flag a comfortably-funded retiree as a shortfall", () => {
    const cfg = idleRetiree();
    cfg.spending.monthly_lifestyle = 2_000; // ~$24k/yr against a large balance
    const traj = runSimulation(idleSnap(5_000_000), cfg, 0);
    expect(assessPlan(traj).health).not.toBe("shortfall");
  });
});

describe("rental income growth is user-configurable", () => {
  function rentalAfter10y(rate: number): number {
    const cfg = baseConfig();
    cfg.income_profile.monthly_rental_income = 1_000;
    cfg.income_profile.rental_income_growth_rate = rate;
    cfg.market_assumptions.inflation_rate = 0; // compare the nominal rate directly (real == nominal)
    const traj = runSimulation(baseSnap(), cfg, 200);
    return traj[120].rentalIncome; // annualized gross rental at exactly 10 years
  }

  it("holds rental flat when growth is 0%", () => {
    expect(rentalAfter10y(0)).toBeCloseTo(12_000, 0);
  });

  it("grows rental faster at a higher configured rate", () => {
    const slow = rentalAfter10y(2);
    const fast = rentalAfter10y(8);
    expect(fast).toBeGreaterThan(slow);
    // 8%/yr for 10 yrs ≈ 2.16× the starting $12k.
    expect(fast).toBeGreaterThan(12_000 * 2);
  });
});

describe("mortgage payments stop once the balance is paid off", () => {
  it("does not keep charging the payment after the loan is gone", () => {
    const snap = baseSnap();
    snap.liabilities.mortgage_balance = 60_000;
    snap.liabilities.mortgage_interest_rate = 3.5;
    snap.liabilities.mortgage_payoff_date = `${YEAR + 30}-01-01`;
    const cfg = baseConfig();
    cfg.spending.mortgage_payment = 5_000; // pays off ~60k in ~12-13 months

    const traj = runSimulation(snap, cfg, 200);
    // Well after the balance is gone but long before the nominal payoff date,
    // there should be no mortgage outflow.
    const late = traj[48];
    expect(late.mortgagePayment).toBe(0);
  });
});

describe("home equity is reported SEPARATELY, never in the headline net worth or FI assets", () => {
  function homeSnap(propertyValue: number, mortgage = 400_000): FinancialSnapshot {
    const snap = baseSnap();
    snap.liabilities.mortgage_balance = mortgage;
    snap.liabilities.mortgage_interest_rate = 3;
    snap.liabilities.property_value = propertyValue;
    return snap;
  }
  function homeCfg(): SimulationConfiguration {
    const cfg = baseConfig();
    cfg.spending.housing_type = "mortgage";
    return cfg;
  }

  it("keeps home equity OUT of the headline net worth (same figure with or without a home value)", () => {
    const withHome = runSimulation(homeSnap(1_000_000), homeCfg(), 200)[0];
    const noValue  = runSimulation(homeSnap(0), homeCfg(), 200)[0];
    // Equity is computed and reported, but the headline net worth is identical.
    expect(withHome.homeEquity).toBeCloseTo(600_000, -3);
    expect(withHome.propertyValue).toBe(1_000_000);
    expect(withHome.totalNetWorth).toBeCloseTo(noValue.totalNetWorth, -1);
    // The full-picture figure adds equity on top, as a separate number.
    expect(withHome.netWorthWithHome - withHome.totalNetWorth).toBeCloseTo(600_000, -3);
  });

  it("does NOT let home equity leak into spendable/FI assets", () => {
    const withHome = runSimulation(homeSnap(1_000_000), homeCfg(), 200)[0];
    const noValue  = runSimulation(homeSnap(0), homeCfg(), 200)[0];
    expect(withHome.investableAfterTax).toBe(noValue.investableAfterTax);
    expect(withHome.swrTarget).toBe(noValue.swrTarget);
  });

  it("grows the separately-reported equity over time as the mortgage amortizes / inflates away", () => {
    const cfg = homeCfg();
    cfg.spending.mortgage_payment = 3_000;
    const traj = runSimulation(homeSnap(1_000_000), cfg, 200);
    expect(traj[120].homeEquity).toBeGreaterThan(traj[0].homeEquity);
    expect(traj[120].netWorthWithHome).toBeGreaterThan(traj[120].totalNetWorth);
  });
});

describe("sell / downsize the home", () => {
  function sellCfg(sell: boolean): SimulationConfiguration {
    const cfg = baseConfig();
    cfg.spending.housing_type = "mortgage";
    cfg.spending.mortgage_payment = 4_000;
    cfg.income_profile.monthly_rental_income = 2_000; // an income-producing unit
    if (sell) cfg.home_plan = { type: "sell", year: YEAR + 3, rent_after: 2_500 };
    return cfg;
  }
  function sellSnap(): FinancialSnapshot {
    const snap = baseSnap();
    snap.liabilities.mortgage_balance = 500_000;
    snap.liabilities.mortgage_interest_rate = 3;
    snap.liabilities.property_value = 1_200_000;
    snap.liabilities.property_cost_basis = 1_000_000;
    return snap;
  }

  it("converts equity to spendable cash, clears the mortgage, and stops rental income", () => {
    const traj = runSimulation(sellSnap(), sellCfg(true), 200);
    const before = traj.find((p) => p.date.endsWith(String(YEAR + 1)))!;
    const after  = traj.find((p) => p.date.endsWith(String(YEAR + 4)))!;
    // Pre-sale: home equity present, rental income flowing.
    expect(before.homeEquity).toBeGreaterThan(0);
    expect(before.rentalIncome).toBeGreaterThan(0);
    // Post-sale: home is gone (equity 0), mortgage cleared, rental income stopped,
    // and the freed equity shows up as spendable assets (a jump vs. not selling).
    expect(after.homeEquity).toBe(0);
    expect(after.propertyValue).toBe(0);
    expect(after.rentalIncome).toBe(0);
    const noSell = runSimulation(sellSnap(), sellCfg(false), 200).find((p) => p.date.endsWith(String(YEAR + 4)))!;
    expect(after.investableAfterTax).toBeGreaterThan(noSell.investableAfterTax);
  });

  it("does nothing when no sale year is set", () => {
    const traj = runSimulation(sellSnap(), sellCfg(false), 200);
    const late = traj.find((p) => p.date.endsWith(String(YEAR + 4)))!;
    expect(late.homeEquity).toBeGreaterThan(0);   // still owns the home
    expect(late.rentalIncome).toBeGreaterThan(0); // still collecting rent
  });

  it("legacy shared sell fields still work when home_plan is absent (old saved configs)", () => {
    const legacy = sellCfg(false);
    delete legacy.home_plan; // an old config predating the per-scenario section
    legacy.spending.sell_home_year = YEAR + 3;
    legacy.spending.rent_after_sale = 2_500;
    expect(runSimulation(sellSnap(), legacy, 200)).toEqual(runSimulation(sellSnap(), sellCfg(true), 200));
  });

  it("rent out: keeps the home + equity, adds collected rent to rental income, charges rent paid elsewhere", () => {
    const rentOut = sellCfg(false);
    rentOut.home_plan = { type: "rent_out", year: YEAR + 3, rent_out_monthly: 4_000, rent_after: 3_000 };
    const freeRent = structuredClone(rentOut);
    freeRent.home_plan = { ...freeRent.home_plan!, rent_after: 0 };

    const at = (cfg: SimulationConfiguration) =>
      runSimulation(sellSnap(), cfg, 200).find((p) => p.date.endsWith(String(YEAR + 4)))!;
    const kept = at(sellCfg(false));
    const let_ = at(rentOut);
    const free = at(freeRent);
    // Unlike a sale, the home stays on the books and keeps building equity…
    expect(let_.homeEquity).toBeGreaterThan(0);
    expect(let_.propertyValue).toBeGreaterThan(0);
    // …the collected rent joins the rental-income stream…
    expect(let_.rentalIncome).toBeGreaterThan(kept.rentalIncome);
    // …and the rent the household pays elsewhere is a real cost (a rent-free
    // variant of the same plan ends up wealthier).
    expect(free.investableAfterTax).toBeGreaterThan(let_.investableAfterTax);
  });
});

describe("decumulation draws down the taxable brokerage", () => {
  it("spends a diversified brokerage in retirement instead of leaving it untouched", () => {
    const snap = baseSnap();
    // A retiree whose wealth is almost entirely a broad-market brokerage.
    snap.other_investments = [{
      id: "vti", name: "Total Market", symbol: "VTI",
      shares: 10_000, cost_basis: 100, current_price: 100, expected_return: 4,
    }];
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 60;          // already retired
    cfg.career_path.exit_year = YEAR;    // no earned income
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 0;
    cfg.spending.monthly_lifestyle = 12_000; // outspends the 4% return → real drawdown

    const traj = runSimulation(snap, cfg, 200);
    const start = traj[0].investableAssets;
    const tenYears = traj[120].investableAssets;
    // Spending must erode the brokerage (real drawdown)...
    expect(tenYears).toBeLessThan(start);
    // ...without the old artifact of driving the (empty) 401k/IRA negative to
    // absorb the deficit. Retirement and cash balances must never go negative.
    for (const p of traj) {
      expect(p.retirement).toBeGreaterThanOrEqual(-1);
      expect(p.liquidCash).toBeGreaterThanOrEqual(-1);
    }
  });
});

describe("FI test uses after-tax spendable assets, not gross balances", () => {
  // A pre-retiree with a single asset bucket and simple expenses, used to
  // isolate the tax-haircut behavior.
  function retireeConfig(): SimulationConfiguration {
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 60;        // age 60: retired, pre-Medicare, pre-SS
    cfg.career_path.exit_year = YEAR;
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 0;
    cfg.spending.monthly_lifestyle = 3_000;
    cfg.spending.healthcare_premium = 0;
    cfg.spending.mortgage_payment = 0;
    cfg.medicare.monthly_premium = 0;
    return cfg;
  }
  function snapWith(bucket: "cash" | "roth" | "trad", amount: number): FinancialSnapshot {
    const snap = baseSnap();
    if (bucket === "cash") snap.liquid_assets.cash_savings = amount;
    if (bucket === "roth") snap.retirement_assets.roth_ira = amount;
    if (bucket === "trad") snap.retirement_assets.k401 = amount;
    return snap;
  }

  it("does not haircut cash or Roth (after-tax == gross)", () => {
    const traj = runSimulation(snapWith("cash", 1_000_000), retireeConfig(), 200);
    expect(traj[0].investableAfterTax).toBe(traj[0].investableAssets);
  });

  it("haircuts pre-tax balances (after-tax < gross)", () => {
    const traj = runSimulation(snapWith("trad", 1_000_000), retireeConfig(), 200);
    expect(traj[0].investableAfterTax).toBeLessThan(traj[0].investableAssets);
  });

  it("reaches FI on Roth dollars but not the same gross balance held pre-tax", () => {
    // $930k vs a $900k FI number ($36k/yr need ÷ 4%): Roth clears it after-tax,
    // but the same balance in a 401k does not once the withdrawal tax is netted.
    const roth = runSimulation(snapWith("roth", 930_000), retireeConfig(), 200);
    const trad = runSimulation(snapWith("trad", 930_000), retireeConfig(), 200);
    expect(roth[0].swrTarget).toBeCloseTo(900_000, -3);
    expect(roth[0].isIndependent).toBe(true);
    expect(trad[0].isIndependent).toBe(false);
  });

  it("adds the remaining mortgage balance to the FI number (payoff, not a capitalized payment)", () => {
    const cfg = retireeConfig();
    cfg.market_assumptions.inflation_rate = 0; // today's-$ balance ≈ nominal at t0
    cfg.spending.mortgage_payment = 2_000;     // a real payment → finite payoff
    const snap = snapWith("roth", 930_000);
    snap.liabilities.mortgage_balance = 150_000;
    snap.liabilities.mortgage_interest_rate = 5;
    const traj = runSimulation(snap, cfg, 200);
    // 36k/yr ÷ 4% = 900k, PLUS the ~150k still owed (less the first month's
    // principal). The $2k/mo payment is NOT capitalized at 25× (that'd be +600k).
    expect(traj[0].swrTarget).toBeGreaterThan(900_000 + 145_000);
    expect(traj[0].swrTarget).toBeLessThan(900_000 + 150_000);
  });

  it("treats rent as a perpetual expense capitalized into the FI number (no payoff)", () => {
    const cfg = retireeConfig();
    cfg.spending.housing_type = "rent";
    cfg.spending.mortgage_payment = 2_000; // rent, not a mortgage
    const traj = runSimulation(snapWith("roth", 930_000), cfg, 200);
    // (3k lifestyle + 2k rent) × 12 ÷ 4% = 1.5M; rent is capitalized, nothing to pay off.
    expect(traj[0].swrTarget).toBeCloseTo(1_500_000, -3);
  });

  it("floors pre-65 self-paid healthcare so a low-MAGI retiree isn't modeled at $0", () => {
    const cfg = retireeConfig();
    cfg.birth_year = YEAR - 60;              // pre-65, buying own coverage
    cfg.spending.healthcare_premium = 1_000; // ~$12k/yr unsubsidized (single)
    // Living off Roth → MAGI ≈ 0 → ACA would otherwise drive the premium to ~$0.
    const traj = runSimulation(snapWith("roth", 2_000_000), cfg, 0);
    const hc = traj[12].healthcareCost; // ~1 year in
    expect(hc).toBeGreaterThan(4_000);   // floored, not collapsed to ~$0
    expect(hc).toBeLessThan(12_000);     // still below the full unsubsidized premium
  });
});

describe("employer 401k match", () => {
  // A working, sub-50 saver with all growth/inflation zeroed so net-worth deltas
  // equal exactly one year of employer match.
  function matchCfg() {
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 40;
    cfg.income_profile.gross_annual_salary = 200_000;
    cfg.income_profile.annual_401k_contribution = 23_500;
    cfg.income_profile.income_growth_rate = 0;
    cfg.market_assumptions.market_return_rate = 0;
    cfg.market_assumptions.volatility_drag = 0;
    cfg.market_assumptions.inflation_rate = 0;
    cfg.market_assumptions.taxable_dividend_drag = 0;
    return cfg;
  }
  const deltaAt12 = (cfg: SimulationConfiguration) => {
    const none = structuredClone(cfg); none.income_profile.employer_match_rate_pct = 0;
    const a = runSimulation(baseSnap(), none, 0);
    const b = runSimulation(baseSnap(), cfg, 0);
    return b[11].totalNetWorth - a[11].totalNetWorth;
  };

  it("matches a % of ALL contributions when no salary cap is set (Google: 50% of all)", () => {
    const cfg = matchCfg();
    cfg.income_profile.employer_match_rate_pct = 50;
    cfg.income_profile.employer_match_limit_pct = 0; // all contributions
    // 50% of the $23.5k deferral = $11,750/yr.
    expect(deltaAt12(cfg)).toBeCloseTo(11_750, -2);
  });

  it("limits the match to the first N% of salary you contribute when a cap is set", () => {
    const cfg = matchCfg();
    cfg.income_profile.employer_match_rate_pct = 50;
    cfg.income_profile.employer_match_limit_pct = 6; // first 6% of $200k = $12k matched base
    // 50% × min($23.5k, $12k) = $6,000/yr.
    expect(deltaAt12(cfg)).toBeCloseTo(6_000, -2);
  });

  it("caps deferral + employer match at the IRS combined (415c) limit", () => {
    const cfg = matchCfg();
    cfg.income_profile.employer_match_rate_pct = 300; // absurd rate to blow past the cap
    cfg.income_profile.employer_match_limit_pct = 0;
    // 300% × $23.5k = $70.5k, clamped to the 2026 415(c) limit: $72k − $23.5k = $48.5k.
    expect(deltaAt12(cfg)).toBeCloseTo(48_500, -2);
  });
});

describe("exit month (month-precise retirement date)", () => {
  it("keeps you working and earning later within the exit year", () => {
    const base = baseConfig();
    base.birth_year = YEAR - 45;
    base.career_path.exit_year = YEAR + 3;
    base.income_profile.gross_annual_salary = 300_000; // clearly net-positive saver
    base.spending.monthly_lifestyle = 3_000;
    const jan = structuredClone(base); jan.career_path.exit_month = 0;  // leave Jan 1
    const dec = structuredClone(base); dec.career_path.exit_month = 11; // work through November
    const a = runSimulation(baseSnap(), jan, 0);
    const b = runSimulation(baseSnap(), dec, 0);
    // ~11 extra working months in the exit year → more accumulated net worth later.
    expect(b[60].totalNetWorth).toBeGreaterThan(a[60].totalNetWorth);
  });
});

describe("FI target is retirement-based, not inflated by your current salary", () => {
  it("nets rental income at a retirement tax rate, so the FI number doesn't balloon while working", () => {
    const targetFor = (working: boolean) => {
      const cfg = baseConfig();
      cfg.birth_year = YEAR - 55;
      cfg.career_path.exit_year = working ? YEAR + 10 : YEAR; // still working vs already retired
      cfg.income_profile.gross_annual_salary = working ? 400_000 : 0;
      cfg.income_profile.monthly_rental_income = 5_000; // taxed high at a salary, low in retirement
      cfg.spending.monthly_lifestyle = 6_000;
      return runSimulation(baseSnap(), cfg, 0)[0].swrTarget;
    };
    // The FI number should describe retirement — a big current salary must not
    // inflate it by taxing rental at the working marginal rate.
    expect(Math.abs(targetFor(true) - targetFor(false))).toBeLessThan(targetFor(false) * 0.02);
  });
});

describe("real-dollar model (today's purchasing power)", () => {
  it("grows assets at the REAL return (nominal minus inflation)", () => {
    const cfg = idleRetiree();
    cfg.market_assumptions.market_return_rate = 7;
    cfg.market_assumptions.inflation_rate = 3;
    cfg.market_assumptions.volatility_drag = 0;

    const traj = runSimulation(idleSnap(1_000_000), cfg, 200);
    // Real return = 1.07 / 1.03 − 1 ≈ 3.883%/yr over one clean year.
    expect(traj[24].liquidCash / traj[12].liquidCash).toBeCloseTo(1.07 / 1.03, 3);
  });

  it("keeps lifestyle spending flat in real terms (no inflation ramp)", () => {
    const cfg = baseConfig();
    cfg.spending.monthly_lifestyle = 5_000;
    cfg.market_assumptions.inflation_rate = 3;
    const traj = runSimulation(baseSnap(), cfg, 200);
    expect(traj[120].lifestyleExpense).toBe(traj[12].lifestyleExpense);
    expect(traj[12].lifestyleExpense).toBe(5_000 * 12);
  });

  it("shows no bracket-creep: a salary that just tracks inflation has a flat real net", () => {
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 35;
    cfg.career_path.exit_year = YEAR + 30;     // working the whole window
    cfg.income_profile.gross_annual_salary = 200_000;
    cfg.income_profile.income_growth_rate = 3; // nominal raise == inflation
    cfg.market_assumptions.inflation_rate = 3; // → 0% real growth
    const traj = runSimulation(baseSnap(), cfg, 200);
    // Same month-of-year 14 years apart (both non-bonus months) → identical real
    // take-home. Under the old frozen-bracket model this drifted down as nominal
    // pay climbed into higher brackets.
    const ratio = traj[180].salaryAndEquityNet / traj[12].salaryAndEquityNet;
    expect(ratio).toBeCloseTo(1, 2);
  });
});

describe("required minimum distributions (RMDs)", () => {
  // A retiree with a pre-tax balance and no growth/spending, to isolate the
  // forced withdrawal: zero returns, no expenses, no other income.
  function rmdScenario(birthOffset: number) {
    const cfg = baseConfig();
    cfg.birth_year = YEAR - birthOffset;
    cfg.career_path.exit_year = YEAR;
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 0;
    cfg.spending.monthly_lifestyle = 0;
    cfg.spending.healthcare_premium = 0;
    cfg.spending.mortgage_payment = 0;
    cfg.medicare.monthly_premium = 0;
    cfg.social_security.social_security_linked = false;
    cfg.social_security.monthly_amount = 0;
    cfg.market_assumptions.market_return_rate = 0;
    cfg.market_assumptions.inflation_rate = 0;
    cfg.market_assumptions.volatility_drag = 0;
    const snap = baseSnap();
    snap.retirement_assets.k401 = 1_000_000;
    return { snap, cfg };
  }

  it("forces the pre-tax balance down once past the RMD age", () => {
    const { snap, cfg } = rmdScenario(80); // age 80 → well past 75
    const traj = runSimulation(snap, cfg, 200);
    // With zero growth and no spending, the only thing moving the 401k is the RMD.
    expect(traj[24].retirement).toBeLessThan(traj[0].retirement);
    // ...and the after-tax proceeds accumulate in cash.
    expect(traj[24].liquidCash).toBeGreaterThan(traj[0].liquidCash);
  });

  it("does not withdraw before the RMD age", () => {
    const { snap, cfg } = rmdScenario(68); // age 68 → below 73/75
    const traj = runSimulation(snap, cfg, 200);
    // No growth, no RMD yet → the pre-tax balance is untouched for years.
    expect(traj[24].retirement).toBeCloseTo(traj[0].retirement, -1);
  });
});

describe("Social Security taxation & early-retiree benefit", () => {
  function ssRetiree(annualRental: number) {
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 68;          // age 68, already claiming
    cfg.career_path.exit_year = YEAR;
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 120_000; // career earnings → PIA
    cfg.income_profile.monthly_rental_income = annualRental / 12;
    cfg.social_security.start_age = 67;
    cfg.spending.monthly_lifestyle = 0;
    cfg.spending.healthcare_premium = 0;
    cfg.spending.mortgage_payment = 0;
    cfg.medicare.monthly_premium = 0;
    return runSimulation(baseSnap(), cfg, 200);
  }

  it("taxes less of the benefit when other income is low (provisional income)", () => {
    const lowIncome = ssRetiree(0)[0].socialSecurityNet;
    const highIncome = ssRetiree(80_000)[0].socialSecurityNet;
    // Same gross benefit; the low-income retiree keeps more of it (≈ untaxed),
    // the high-income retiree has up to 85% of it pulled into taxable income.
    expect(lowIncome).toBeGreaterThan(highIncome);
    expect(lowIncome).toBeGreaterThan(40_000); // essentially untaxed at this income
  });
});

describe("early-retiree Social Security benefit (AIME)", () => {
  it("scales the benefit down for a shorter earnings record", () => {
    const full = estimateMonthlySocialSecurity(120_000, 67, 35);
    const short = estimateMonthlySocialSecurity(120_000, 67, 20);
    // Meaningfully reduced, but not strictly proportional — the progressive PIA
    // bend points give a higher replacement rate on the (now lower) AIME.
    expect(short).toBeLessThan(full * 0.85);
    expect(short).toBeGreaterThan(full * 0.5);
  });

  it("does not boost the benefit beyond a full 35-year record", () => {
    const full = estimateMonthlySocialSecurity(120_000, 67, 35);
    const over = estimateMonthlySocialSecurity(120_000, 67, 45);
    expect(over).toBe(full);
  });
});

describe("spousal Social Security (non-working partner)", () => {
  // A partner with no earnings record still draws SS on the primary's record
  // (up to 50% of the primary's PIA). Build a household with a $0-income partner
  // both already past the claim age and confirm SS exceeds the primary alone.
  function household(partnerSalary: number): SimulationConfiguration {
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 67;          // primary already claiming
    cfg.career_path.exit_year = YEAR - 1;
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 150_000;
    cfg.income_profile.use_partner_income = true;
    cfg.income_profile.partner_gross_annual_salary = partnerSalary;
    cfg.income_profile.partner_birth_year = YEAR - 67; // partner also claiming
    cfg.social_security.start_age = 67;
    return cfg;
  }

  it("pays a non-working partner a spousal benefit (≈50% of primary)", () => {
    const single = runSimulation(baseSnap(), { ...household(0), income_profile: { ...household(0).income_profile, use_partner_income: false } }, 200);
    const couple = runSimulation(baseSnap(), household(0), 200);
    const at = (t: ReturnType<typeof runSimulation>) => t.find(p => p.socialSecurityNet > 0)?.socialSecurityNet ?? 0;
    // The non-working partner adds a spousal benefit on top of the primary's.
    expect(at(couple)).toBeGreaterThan(at(single));
  });

  it("uses the partner's own benefit when it exceeds the spousal amount", () => {
    const lowEarner = runSimulation(baseSnap(), household(0), 200);
    const highEarner = runSimulation(baseSnap(), household(150_000), 200);
    const at = (t: ReturnType<typeof runSimulation>) => t.find(p => p.socialSecurityNet > 0)?.socialSecurityNet ?? 0;
    // A partner who out-earned the 50% spousal floor draws their own (larger) benefit.
    expect(at(highEarner)).toBeGreaterThan(at(lowEarner));
  });
});

describe("healthcare cost realism (medical inflation + LTC)", () => {
  function healthRetiree(): SimulationConfiguration {
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 66;        // retired, on Medicare
    cfg.career_path.exit_year = YEAR;
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 0;
    cfg.spending.monthly_lifestyle = 0;
    cfg.spending.healthcare_premium = 1_200;
    cfg.spending.mortgage_payment = 0;
    cfg.medicare.monthly_premium = 185;
    return cfg;
  }

  it("escalates healthcare faster than general inflation (real growth)", () => {
    const cfg = healthRetiree();
    cfg.market_assumptions.healthcare_inflation_premium = 2;
    const traj = runSimulation(baseSnap(), cfg, 200);
    // healthcareCost is in real dollars; with a +2% real premium it must climb.
    expect(traj[120].healthcareCost).toBeGreaterThan(traj[0].healthcareCost * 1.15);
  });

  it("holds healthcare flat in real terms when the premium is 0", () => {
    const cfg = healthRetiree();
    cfg.market_assumptions.healthcare_inflation_premium = 0;
    const traj = runSimulation(baseSnap(), cfg, 200);
    expect(traj[120].healthcareCost).toBeCloseTo(traj[0].healthcareCost, -1);
  });

  it("adds a long-term-care cost only within the configured window", () => {
    const cfg = healthRetiree();
    cfg.birth_year = YEAR - 70;
    cfg.market_assumptions.healthcare_inflation_premium = 0; // isolate the LTC step
    cfg.spending.ltc_annual_cost = 120_000;
    cfg.spending.ltc_start_age = 82;
    cfg.spending.ltc_years = 3;
    const traj = runSimulation(baseSnap(), cfg, 200);
    const at = (age: number) => traj.find(p => p.date.includes(String(YEAR + (age - 70))))!;
    const before = at(80).healthcareCost; // age 80, pre-LTC
    const during = at(83).healthcareCost; // age 83, mid-LTC
    const after  = at(86).healthcareCost; // age 86, post-LTC
    expect(during).toBeGreaterThan(before + 100_000); // ~+120k/yr while in care
    expect(after).toBeCloseTo(before, -2);             // back to baseline afterward
  });
});

describe("Phase 4 polish: dividend drag & marginal bonus", () => {
  it("drags taxable accounts below sheltered ones at the same return", () => {
    // Equal cash (taxable) and Roth (sheltered) balances, no income/spend, growth on.
    const cfg = idleRetiree();
    cfg.market_assumptions.market_return_rate = 7;
    cfg.market_assumptions.volatility_drag = 0;
    cfg.market_assumptions.inflation_rate = 0;
    cfg.market_assumptions.taxable_dividend_drag = 0.4;
    const snap = baseSnap();
    snap.liquid_assets.cash_savings = 1_000_000; // taxable
    snap.retirement_assets.roth_ira = 1_000_000; // sheltered
    const traj = runSimulation(snap, cfg, 200);
    // After a year the Roth (no drag) is worth more than the taxable cash.
    expect(traj[12].rothBalance).toBeGreaterThan(traj[12].liquidCash);
  });

  it("taxes a bonus at the marginal rate, which exceeds the effective rate at high income", () => {
    // The premise behind netting the bonus at marginal, not effective.
    const t = calculateTax({
      filingStatus: "single", state: "NONE",
      grossIncome: 400_000, longTermCapitalGains: 0, shortTermCapitalGains: 0,
    });
    expect(t.marginalRate).toBeGreaterThan(t.ordinaryEffectiveRate);
  });
});

describe("federal LTCG stacking (0 / 15 / 20% on top of ordinary income)", () => {
  const mfj = (ordinary: number, ltcg: number) => calculateTax({
    filingStatus: "married_joint", state: "NONE",
    grossIncome: ordinary, longTermCapitalGains: ltcg, shortTermCapitalGains: 0,
  });

  it("taxes gains in the 0% bracket when total taxable income is low", () => {
    // $40k ordinary (well under the std deduction + 0% LTCG top) + $40k LTCG stays
    // inside the $96,700 MFJ 0% bracket → ~no federal cap-gains tax.
    expect(mfj(40_000, 40_000).capitalGainsTax).toBeLessThan(500);
  });

  it("taxes gains at ~15% once ordinary income has filled the 0% bracket", () => {
    // $200k ordinary + $50k LTCG: above the 0% top, MAGI $250k = NIIT threshold
    // (no NIIT), below the 20% breakpoint → a clean 15%.
    const rate = mfj(200_000, 50_000).capitalGainsTax / 50_000;
    expect(rate).toBeGreaterThan(0.14);
    expect(rate).toBeLessThan(0.17);
  });

  it("reaches 20% (+ NIIT) for very high incomes", () => {
    // $700k ordinary is past the $600,050 MFJ 20% breakpoint; MAGI far over the
    // NIIT threshold → 20% + 3.8%.
    const rate = mfj(700_000, 100_000).capitalGainsTax / 100_000;
    expect(rate).toBeGreaterThan(0.20);
  });

  it("the same gain is taxed far less than ordinary income at low retiree income", () => {
    // The point of the drawdown fix: $60k of LTCG for a low-income retiree costs
    // much less than $60k of ordinary income would.
    const asGains    = mfj(30_000, 60_000).totalTax - mfj(30_000, 0).totalTax;
    const asOrdinary = mfj(90_000, 0).totalTax    - mfj(30_000, 0).totalTax;
    expect(asGains).toBeLessThan(asOrdinary);
  });
});

describe("Medicare IRMAA surcharge (MAGI-based)", () => {
  function medicareRetiree(annualRental: number): SimulationConfiguration {
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 66;          // age 66, on Medicare
    cfg.career_path.exit_year = YEAR;
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 0;
    cfg.income_profile.monthly_rental_income = annualRental / 12;
    cfg.income_profile.rental_income_growth_rate = 0;
    cfg.spending.monthly_lifestyle = 0;
    cfg.spending.healthcare_premium = 0;   // isolate Medicare premium + IRMAA
    cfg.spending.mortgage_payment = 0;
    cfg.medicare.monthly_premium = 185;
    cfg.market_assumptions.inflation_rate = 0;
    cfg.market_assumptions.healthcare_inflation_premium = 0;
    cfg.social_security.social_security_linked = false;
    cfg.social_security.monthly_amount = 0;
    return cfg;
  }

  it("charges a high-income retiree more for Medicare than a low-income one", () => {
    const hi = runSimulation(baseSnap(), medicareRetiree(300_000), 200);
    const lo = runSimulation(baseSnap(), medicareRetiree(0), 200);
    // By year 3+ the 2-years-prior MAGI is established. The high earner pays the
    // base premium plus a sizable IRMAA surcharge; the low earner pays only base.
    expect(hi[40].healthcareCost).toBeGreaterThan(lo[40].healthcareCost + 3_000);
    // Low earner: just the standard premium ($185/mo ≈ $2,220/yr), no surcharge.
    expect(lo[40].healthcareCost).toBeCloseTo(185 * 12, -2);
  });
});

describe("ACA subsidy in early retirement (#11)", () => {
  function earlyRetiree(annualRental: number, cash: number): { snap: FinancialSnapshot; cfg: SimulationConfiguration } {
    const cfg = baseConfig();
    cfg.birth_year = YEAR - 60;            // age 60: retired, pre-Medicare
    cfg.career_path.exit_year = YEAR;
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 0;
    cfg.income_profile.monthly_rental_income = annualRental / 12;
    cfg.income_profile.rental_income_growth_rate = 0;
    cfg.spending.monthly_lifestyle = 3_000;
    cfg.spending.healthcare_premium = 1_000;  // a real premium to subsidize
    cfg.spending.mortgage_payment = 0;
    cfg.market_assumptions.inflation_rate = 0;
    cfg.market_assumptions.healthcare_inflation_premium = 0;
    const snap = baseSnap();
    snap.liquid_assets.cash_savings = cash;
    return { snap, cfg };
  }

  it("subsidizes a modest-MAGI early retiree but cuts off a high-MAGI one (400% FPL cliff)", () => {
    const low  = earlyRetiree(0, 700_000);          // small taxable base → modest MAGI
    const high = earlyRetiree(200_000, 0);          // big rental → MAGI well over 400% FPL
    const lowT  = runSimulation(low.snap, low.cfg, 200);
    const highT = runSimulation(high.snap, high.cfg, 200);
    const fullPremium = 1_000 * 12; // healthcare_premium, no inflation → unsubsidized annual
    // By year 3 the prior-year MAGI is established and drives the subsidy.
    expect(lowT[36].healthcareCost).toBeLessThan(highT[36].healthcareCost);
    // The high earner is over 400% FPL → subsidy cliff → pays ~the full premium.
    expect(highT[36].healthcareCost).toBeGreaterThan(fullPremium * 0.9);
    // The modest earner still gets a real subsidy off that full premium.
    expect(lowT[36].healthcareCost).toBeLessThan(fullPremium * 0.7);
  });

  it("sizes healthcare by the real household, not a static aca_family_size", () => {
    // A married couple + 2 kids, all pre-Medicare, paying their own coverage.
    // The premium is the full-household figure, so the unsubsidized cost should
    // equal that premium — NOT premium × headcount (the old aca_family_size=1
    // bug divided by 1 and then multiplied by 4).
    const cfg = baseConfig();
    cfg.tax_assumptions.filing_status = "married_joint";
    cfg.birth_year = YEAR - 60;
    cfg.income_profile.partner_birth_year = YEAR - 60;
    cfg.career_path.exit_year = YEAR;
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 0;
    cfg.spending.monthly_lifestyle = 3_000;
    cfg.spending.mortgage_payment = 0;
    cfg.spending.healthcare_premium = 2_000;       // full-household monthly premium
    cfg.market_assumptions.inflation_rate = 0;
    cfg.market_assumptions.healthcare_inflation_premium = 0;
    cfg.tax_optimization.enable_aca_optimization = false; // isolate the per-capita math
    cfg.children = [{ birthYear: YEAR - 8 }, { birthYear: YEAR - 10 }];
    const snap = baseSnap();
    snap.liquid_assets.cash_savings = 3_000_000;
    const t = runSimulation(snap, cfg, 200);
    // Annualized: ~$2,000/mo × 12 = $24,000, not $96,000.
    expect(t[12].healthcareCost).toBeGreaterThan(23_000);
    expect(t[12].healthcareCost).toBeLessThan(25_000);
  });
});

describe("survivor transition for couples (#14)", () => {
  it("drops to one SS benefit and lower spending after the first death", () => {
    const cfg = baseConfig();
    cfg.tax_assumptions.filing_status = "married_joint";
    cfg.birth_year = YEAR - 65;          // both 65, retired and claiming
    cfg.career_path.exit_year = YEAR;
    cfg.career_path.use_sabbatical = false;
    cfg.career_path.use_jump = false;
    cfg.career_path.use_bridge = false;
    cfg.income_profile.gross_annual_salary = 120_000;       // career earnings → PIA
    cfg.income_profile.use_partner_income = true;
    cfg.income_profile.partner_gross_annual_salary = 120_000;
    cfg.income_profile.partner_birth_year = YEAR - 65;
    cfg.social_security.start_age = 65;
    cfg.spending.monthly_lifestyle = 5_000;
    cfg.spending.healthcare_premium = 0;
    cfg.spending.mortgage_payment = 0;
    cfg.medicare.monthly_premium = 0;
    cfg.market_assumptions.inflation_rate = 0;
    cfg.mortality = { first_death_age: 75, survivor_spending_factor: 0.75 };

    const traj = runSimulation(baseSnap(), cfg, 200);
    const at = (yr: number) => traj.find(p => p.date.includes(String(yr)))!;
    const before = at(YEAR + 5);   // age 70, both alive
    const after  = at(YEAR + 13);  // age 78, survivor

    // Spending falls to the survivor factor (0.75).
    expect(after.lifestyleExpense).toBeCloseTo(before.lifestyleExpense * 0.75, -2);
    // Two roughly-equal benefits collapse to one → survivor SS is well below the couple's.
    expect(after.socialSecurityNet).toBeLessThan(before.socialSecurityNet * 0.7);
  });

  it("leaves a single filer unaffected by the mortality setting", () => {
    const cfg = baseConfig();
    cfg.tax_assumptions.filing_status = "single";
    cfg.birth_year = YEAR - 65;
    cfg.career_path.exit_year = YEAR;
    cfg.spending.monthly_lifestyle = 5_000;
    cfg.market_assumptions.inflation_rate = 0;
    cfg.mortality = { first_death_age: 75, survivor_spending_factor: 0.75 };
    const traj = runSimulation(baseSnap(), cfg, 200);
    const at = (yr: number) => traj.find(p => p.date.includes(String(yr)))!;
    // No couple → no survivor transition → spending unchanged across age 75.
    expect(at(YEAR + 13).lifestyleExpense).toBeCloseTo(at(YEAR + 5).lifestyleExpense, -1);
  });
});

describe("toDisplayDollars — today's vs future dollars", () => {
  it("'today' mode is a no-op (engine already runs in real dollars)", () => {
    const traj = runSimulation(baseSnap(), baseConfig(), 200);
    expect(toDisplayDollars(traj, "today", 3)).toBe(traj);
  });

  it("zero inflation is a no-op even in 'future' mode", () => {
    const traj = runSimulation(baseSnap(), baseConfig(), 200);
    expect(toDisplayDollars(traj, "future", 0)).toBe(traj);
  });

  it("'future' mode leaves month 0 untouched and re-inflates by CPI over time", () => {
    const cfg = baseConfig();
    cfg.market_assumptions.inflation_rate = 3;
    const real = runSimulation(baseSnap(), cfg, 200);
    const nominal = toDisplayDollars(real, "future", 3);

    // Month 0 (today) is unchanged.
    expect(nominal[0].totalNetWorth).toBeCloseTo(real[0].totalNetWorth, 6);

    // After exactly 10 years, every dollar field is scaled by 1.03^10.
    const i = real.findIndex(p => p.monthIndex === 120);
    const f = Math.pow(1.03, 10);
    expect(nominal[i].totalNetWorth).toBeCloseTo(real[i].totalNetWorth * f, 4);
    expect(nominal[i].swrTarget).toBeCloseTo(real[i].swrTarget * f, 4);
  });

  it("preserves non-monetary fields (dates, phase, FI flag)", () => {
    const cfg = baseConfig();
    cfg.market_assumptions.inflation_rate = 3;
    const real = runSimulation(baseSnap(), cfg, 200);
    const nominal = toDisplayDollars(real, "future", 3);
    const i = Math.min(60, real.length - 1);
    expect(nominal[i].date).toBe(real[i].date);
    expect(nominal[i].monthIndex).toBe(real[i].monthIndex);
    expect(nominal[i].currentPhase).toBe(real[i].currentPhase);
    expect(nominal[i].isIndependent).toBe(real[i].isIndependent);
  });
});
