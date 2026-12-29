import type { FinancialSnapshot, SimulationConfiguration } from "@/engine/calculator";

/** Compact money for card headers: $950, $12k, $120k, $1.2M. */
export function shortMoney(n: number): string {
  const v = Math.round(n || 0);
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(a >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (a >= 10_000) return `${sign}$${Math.round(a / 1000)}k`;
  if (a >= 1_000) return `${sign}$${(a / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${sign}$${a}`;
}

type Prices = Record<string, { price: number } | undefined>;

export interface WalletSummaries {
  income: string;
  equity: string;
  spending: string;
  events: string;
  holdings: string;
  cash: string;
  home: string;
  edu: string;
}

/**
 * The one-line figure each "Your finances" card shows in its header, so the
 * collapsed list reads as a summary of the balance sheet and cash flow.
 */
export function walletSummaries(
  snapshot: FinancialSnapshot,
  config: SimulationConfiguration,
  baseline: Pick<SimulationConfiguration, "income_profile" | "spending" | "life_events">,
  livePrices: Prices = {},
): WalletSummaries {
  const ip = baseline.income_profile;
  const sp = baseline.spending;
  const events = baseline.life_events ?? [];

  const holdings = (snapshot.other_investments ?? []).reduce((sum, inv) => {
    const price = livePrices[inv.symbol?.toUpperCase?.() ?? ""]?.price ?? inv.current_price ?? 0;
    return sum + (inv.shares || 0) * price;
  }, 0);

  const ra = snapshot.retirement_assets;
  const cash = (snapshot.liquid_assets?.cash_savings || 0) + (ra?.k401 || 0) + (ra?.roth_ira || 0) + (ra?.traditional_ira || 0);

  const li = snapshot.liabilities;
  const homeValue = li?.property_value ?? 0;
  const debt = (li?.mortgage_balance || 0) + (li?.consumer_debt || 0);
  const home = homeValue > 0
    ? `${shortMoney(Math.max(0, homeValue - (li?.mortgage_balance || 0)))} equity`
    : debt > 0 ? `${shortMoney(debt)} owed` : "None";

  const edu = (snapshot.education_assets?.accounts ?? []).reduce((s, a) => s + (a.balance || 0), 0);

  const sym = (config.concentrated_symbol ?? "").toUpperCase();
  const grants = (baseline.income_profile.rsu_grants ?? []).length;
  const equity = config.use_equity_comp
    ? [sym || "On", grants ? `${grants} grant${grants === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")
    : "Off";

  const travel = sp.travel_monthly || 0;

  return {
    income: `${shortMoney(ip.gross_annual_salary || 0)}/yr`,
    equity,
    spending: `${shortMoney(sp.monthly_lifestyle || 0)}/mo${travel > 0 ? ` + ${shortMoney(travel)} travel` : ""}`,
    events: events.length ? `${events.length} event${events.length === 1 ? "" : "s"}` : "None",
    holdings: holdings > 0 ? shortMoney(holdings) : "None",
    cash: cash > 0 ? shortMoney(cash) : "$0",
    home,
    edu: edu > 0 ? shortMoney(edu) : "$0",
  };
}
