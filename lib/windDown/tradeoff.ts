// ── Trading working weeks for money ───────────────────────────────────────────
// Compares scenarios against the one with the fewest working weeks left: how
// many extra weeks at work each of the others asks for, and what they buy in
// net worth (at a common age, so the comparison is like for like).

export interface TradeoffInput { id: string; workingWeeks: number; netWorth: number | null }
export type Tradeoff =
  | { kind: "reference" }
  | { kind: "same" }
  | { kind: "trade"; extraWeeks: number; extraNetWorth: number; perWeek: number };

export function tradeoffs(items: TradeoffInput[]): Record<string, Tradeoff | null> {
  const out: Record<string, Tradeoff | null> = {};
  const valid = items.filter((i) => i.netWorth != null);
  if (items.length < 2 || valid.length < 2) {
    for (const i of items) out[i.id] = null;
    return out;
  }
  const ref = valid.reduce((a, b) => (b.workingWeeks < a.workingWeeks ? b : a));
  for (const i of items) {
    if (i.netWorth == null) { out[i.id] = null; continue; }
    if (i.id === ref.id) { out[i.id] = { kind: "reference" }; continue; }
    const extraWeeks = i.workingWeeks - ref.workingWeeks;
    const extraNetWorth = i.netWorth - (ref.netWorth as number);
    out[i.id] = extraWeeks === 0
      ? { kind: "same" }
      : { kind: "trade", extraWeeks, extraNetWorth, perWeek: extraNetWorth / extraWeeks };
  }
  return out;
}

const money = (n: number) => {
  const a = Math.abs(n);
  const body = a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : `${Math.round(a / 1000)}k`;
  return `${n < 0 ? "−" : "+"}$${body}`;
};

/** "+12 wks · +$180k ($15k/wk)", or a short label for the reference plan. */
export function formatTradeoff(t: Tradeoff | null, refName?: string): string {
  if (!t) return "—";
  if (t.kind === "reference") return "Fewest working weeks";
  if (t.kind === "same") return `Same weeks as ${refName ?? "the earliest"}`;
  const n = Math.abs(t.extraWeeks);
  const weeks = `${t.extraWeeks > 0 ? "+" : "−"}${n} wk${n === 1 ? "" : "s"}`;
  const per = `${t.perWeek < 0 ? "−" : ""}$${Math.round(Math.abs(t.perWeek) / 1000)}k/wk`;
  return `${weeks} · ${money(t.extraNetWorth)} (${per})`;
}
