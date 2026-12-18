// ── Saved Wind-Down plans ─────────────────────────────────────────────────────
// Each financial scenario now owns its wind-down plan. Named plans saved before
// that (SavedWindDownPlan) are converted into scenarios on load; this module
// keeps their shape + migration, and the per-plan summary the compare views use.

import {
  buildContext, computeStats, currentAWI, migrateWindDown, formatAMI,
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
export function summarizePlan(state: WindDownState, exitYear: number, now: Date = new Date(), exitMonth?: number): PlanSummary {
  const ctx = buildContext(exitYear, state, now.getFullYear(), currentAWI(now), exitMonth);
  const stats = computeStats(ctx, state, state.layers);
  const brief = buildWindDownBrief({ raw: state, exitYear, now, exitMonth });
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
