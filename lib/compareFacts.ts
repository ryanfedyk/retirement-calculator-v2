// ── Scenario comparison → facts for an AI read ────────────────────────────────
// Turns the scenarios being compared into a compact, numbers-first fact sheet:
// what each one is (the settings that differ), what the engine says about the
// money (FI date, net worth, Monte-Carlo odds), what the wind-down looks like,
// and the trade between extra working weeks and net worth. Pure and
// server-safe, so the route can build it and tests can check it.

import {
  runSimulation, findIndependencePoint,
  type FinancialSnapshot, type SimulationConfiguration, type TrajectoryPoint,
} from "@/engine/calculator";
import { runMonteCarlo } from "@/engine/montecarlo";
import { DEFAULT_WIND_DOWN, MONTHS, migrateWindDown } from "@/lib/windDown/model";
import { summarizePlan, type PlanSummary } from "@/lib/windDown/plans";
import { tradeoffs, formatTradeoff } from "@/lib/windDown/tradeoff";

/** What the "Analyze with Gemini" button returns. */
export interface CompareInsights {
  headline: string;
  verdict: string;
  scenarios: { name: string; take: string; bestIf: string }[];
  tradeoffs: string[];
  watchouts: string[];
  questions: string[];
}

export interface CompareScenarioInput { name: string; config: SimulationConfiguration; windDown?: unknown }

export interface ScenarioFacts {
  name: string;
  leaveWork: string;
  fiDate: string | null;
  netWorthAtExit: number | null;
  netWorthAt65: number | null;
  netWorthAt100: number | null;
  monteCarloSuccess: number | null; // 0–1, or null when skipped
  wd: PlanSummary;
  trade: string;
}

const money = (n: number | null) => (n == null ? "n/a" : `$${Math.round(n).toLocaleString("en-US")}`);
const pct = (f: number | null) => (f == null ? "n/a" : `${Math.round(f * 100)}%`);

function nwAtYear(points: TrajectoryPoint[], year: number): number | null {
  let v: number | null = null;
  for (const p of points) if (Number(String(p.date).split(" ").pop()) === year) v = p.totalNetWorth;
  return v;
}

/** Leaf settings (dotted paths) whose values differ between the scenarios. */
export function configDifferences(configs: SimulationConfiguration[], maxLen = 160): { path: string; values: string[] }[] {
  if (configs.length < 2) return [];
  const IGNORE = new Set(["birth_year", "children"]);
  const flat = (o: unknown, prefix = "", out: Record<string, string> = {}) => {
    if (o && typeof o === "object" && !Array.isArray(o)) {
      for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
        if (!prefix && IGNORE.has(k)) continue;
        flat(v, prefix ? `${prefix}.${k}` : k, out);
      }
    } else {
      const s = JSON.stringify(o) ?? "undefined";
      out[prefix] = s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
    }
    return out;
  };
  const flats = configs.map((c) => flat(c));
  const keys = [...new Set(flats.flatMap((f) => Object.keys(f)))].sort();
  return keys
    .map((path) => ({ path, values: flats.map((f) => f[path] ?? "unset") }))
    .filter((d) => new Set(d.values).size > 1);
}

export function buildScenarioFacts(opts: {
  scenarios: CompareScenarioInput[]; snapshot: FinancialSnapshot; liveGoogPrice?: number;
  now?: Date; monteCarloRuns?: number;
}): ScenarioFacts[] {
  const now = opts.now ?? new Date();
  const live = opts.liveGoogPrice ?? 0;
  const base = opts.scenarios.map((sc) => {
    const cp = sc.config.career_path;
    const points = runSimulation(opts.snapshot, sc.config, live);
    const fi = findIndependencePoint(points);
    const birth = sc.config.birth_year || 1985;
    let mc: number | null = null;
    if (opts.monteCarloRuns !== 0) {
      try { mc = runMonteCarlo(opts.snapshot, sc.config, live, { runs: opts.monteCarloRuns ?? 600 }).successRate; } catch { mc = null; }
    }
    const wd = summarizePlan(migrateWindDown(sc.windDown) ?? DEFAULT_WIND_DOWN, cp.exit_year, now, cp.exit_month ?? 0);
    return {
      name: sc.name,
      leaveWork: `${MONTHS[cp.exit_month ?? 0]} ${cp.exit_year}`,
      fiDate: fi?.date ?? null,
      netWorthAtExit: nwAtYear(points, cp.exit_year),
      netWorthAt65: nwAtYear(points, birth + 65),
      netWorthAt100: points[points.length - 1]?.totalNetWorth ?? null,
      monteCarloSuccess: mc,
      wd,
    };
  });
  const t = tradeoffs(base.map((b, i) => ({ id: String(i), workingWeeks: b.wd.workingWeeksLeft, netWorth: b.netWorthAt65 })));
  const refName = base.find((_, i) => t[String(i)]?.kind === "reference")?.name;
  return base.map((b, i) => ({ ...b, trade: formatTradeoff(t[String(i)] ?? null, refName) }));
}

/** The fact sheet the model reads: what differs, then each scenario's numbers. */
export function renderCompareFacts(facts: ScenarioFacts[], configs: SimulationConfiguration[]): string {
  const L: string[] = [];
  const diffs = configDifferences(configs);
  L.push(`## What differs between the scenarios`);
  if (!diffs.length) L.push(`- No financial settings differ; the scenarios differ only in their wind-down plans.`);
  for (const d of diffs) L.push(`- ${d.path}: ${d.values.map((v, i) => `${facts[i]?.name ?? `#${i + 1}`} = ${v}`).join(" | ")}`);
  L.push("");
  for (const f of facts) {
    L.push(`## ${f.name}`);
    L.push(`- Leave work: ${f.leaveWork}`);
    L.push(`- Financial independence reached: ${f.fiDate ?? "not reached"}`);
    L.push(`- Net worth (today's dollars): at exit ${money(f.netWorthAtExit)}, at 65 ${money(f.netWorthAt65)}, at 100 ${money(f.netWorthAt100)}`);
    L.push(`- Monte Carlo odds of funding the plan to 100: ${pct(f.monteCarloSuccess)}`);
    L.push(`- Wind-down from this week to the exit: ${f.wd.workingWeeksLeft} working weeks; ${f.wd.ahead.protected} protected (leave, breaks, holidays), ${f.wd.ahead.flow} engaged flow, ${f.wd.ahead.friction} friction (draining), ${f.wd.ahead.coast} coast`);
    L.push(`- Wind-down dates: team change ${f.wd.teamChange}; manager transition ${f.wd.manager}; medical leave ${f.wd.leave}; relief leave ${f.wd.relief}; exit ${f.wd.exit}; ${f.wd.items} items added by hand`);
    L.push(`- The trade (vs the scenario with the fewest working weeks, net worth at 65): ${f.trade}`);
    L.push("");
  }
  return L.join("\n");
}
