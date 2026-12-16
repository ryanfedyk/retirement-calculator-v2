// ── Saved Wind-Down plans ─────────────────────────────────────────────────────
// The Studio always auto-saves the plan you're editing. On top of that you can
// keep named copies ("1-leave baseline", "Early team change") and compare them
// side by side. Pure and server-safe.

import {
  buildContext, computeStats, currentAWI, migrateWindDown, formatAMI, PRESETS,
  type WindDownState, type EnergyState,
} from "./model";
import { buildWindDownBrief, type BriefMonth } from "./brief";

export interface SavedWindDownPlan { id: string; name: string; savedAt: number; state: WindDownState }

/** Normalise stored plans (drops malformed ones, migrates each plan's state). */
export function migratePlans(raw: unknown): SavedWindDownPlan[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedWindDownPlan[] = [];
  for (const p of raw) {
    if (!p || typeof p !== "object") continue;
    const r = p as Partial<SavedWindDownPlan>;
    const state = migrateWindDown(r.state);
    if (!state || typeof r.id !== "string") continue;
    out.push({ id: r.id, name: typeof r.name === "string" && r.name.trim() ? r.name : "Untitled plan", savedAt: typeof r.savedAt === "number" ? r.savedAt : 0, state });
  }
  return out;
}

/** The parts of a plan that define it. View preferences (layers) and the preset
 *  label don't count, so toggling a layer never marks a plan as edited. */
const planKey = (s: WindDownState) => JSON.stringify({
  switchAMI: s.switchAMI, managerAMI: s.managerAMI, leaveStartAMI: s.leaveStartAMI, leaveMonths: s.leaveMonths,
  reliefStartAMI: s.reliefStartAMI, exitAMI: s.exitAMI, ltd: s.ltd,
  items: (s.items ?? []).map((it) => [it.label, it.energy ?? null, it.startAWI, it.endAWI]),
  themes: s.themes ?? {},
});
export const samePlan = (a: WindDownState, b: WindDownState) => planKey(a) === planKey(b);

/** A sensible default name for a new saved plan. */
export function suggestPlanName(state: WindDownState, existing: SavedWindDownPlan[]): string {
  const base = PRESETS.find((p) => p.key === state.activePreset)?.label ?? "My plan";
  const taken = new Set(existing.map((p) => p.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}

export interface PlanSummary {
  /** Weeks still ahead (this week included), by energy. */
  ahead: Record<EnergyState, number>;
  aheadTotal: number;
  workingWeeksLeft: number;
  teamChange: string; manager: string; leave: string; relief: string; exit: string;
  items: number;
  road: BriefMonth[];
}

/** Everything the compare view shows for one plan, from today forward. */
export function summarizePlan(state: WindDownState, exitYear: number, now: Date = new Date()): PlanSummary {
  const ctx = buildContext(exitYear, state, now.getFullYear(), currentAWI(now));
  const stats = computeStats(ctx, state, state.layers);
  const brief = buildWindDownBrief({ raw: state, exitYear, now });
  return {
    ahead: stats.counts,
    aheadTotal: stats.total,
    workingWeeksLeft: brief?.workingWeeksLeft ?? 0,
    teamChange: formatAMI(state.switchAMI),
    manager: formatAMI(state.managerAMI),
    leave: state.leaveStartAMI >= 0 ? `${formatAMI(state.leaveStartAMI)} · ${state.leaveMonths} mo` : "Off",
    relief: formatAMI(state.reliefStartAMI),
    exit: `${formatAMI(ctx.exitAMI)}${ctx.ltd ? " · LTD" : ""}`,
    items: (state.items ?? []).length,
    road: brief?.road ?? [],
  };
}
