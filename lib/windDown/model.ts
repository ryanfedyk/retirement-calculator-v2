// ── Wind-Down Studio model ────────────────────────────────────────────────
// A visualization-only engine for mapping the final years of work as a weekly
// "energy map". Four states (Protected / Coast / Engaged Flow / Friction) let you
// see where the draining work lives, model a role change to protect energy, place
// medical leave, and map vacations across the off-ramp.
//
// This is a generalization of a hand-built prototype: the year range is DERIVED
// from the live retirement model (exit year), and the event calendar is anchored
// to the exit year E (promo cycles, strategy windows, medical leave, vacations,
// the exit itself), so the whole picture shifts correctly if the exit date moves.
// Nothing here touches the financial engine — it is a planning / energy layer.

// ── Energy states ──────────────────────────────────────────────────────────
export type EnergyState = "protected" | "coast" | "flow" | "friction";

export interface EnergyMeta {
  key: EnergyState;
  label: string;   // full legend label
  short: string;   // KPI / chip label
  mark: string;    // saturated accent (dot / border / bar) — validated CVD-safe set
  tint: string;    // soft cell background
  ink: string;     // readable text on the tint
  border: string;  // cell border
  desc: string;    // legend description
}

// Palette validated with the dataviz skill's validate_palette.js (light, --pairs
// all): lightness band PASS, chroma floor PASS, normal-vision floor PASS (worst
// 18.7). The green↔red CVD pair sits in the 6–8 floor band — legal here because
// every cell carries a text note + colored dot + legend, so identity is never
// color-alone.
export const ENERGY_META: Record<EnergyState, EnergyMeta> = {
  protected: {
    key: "protected", label: "Protected / Off-Ramp", short: "Protected",
    mark: "#2f9e6e", tint: "#e8f5ee", ink: "#1b6b49", border: "#bfe3d0",
    desc: "Medical leave, vacations, holidays, and life after the exit",
  },
  coast: {
    key: "coast", label: "Low-Friction Coast", short: "Coast",
    mark: "#3b7fd4", tint: "#e9f0fb", ink: "#2b5aa0", border: "#c4d8f2",
    desc: "Steady maintenance — present, but nothing is pulling at you",
  },
  flow: {
    key: "flow", label: "Engaged Flow", short: "Engaged Flow",
    mark: "#d99514", tint: "#fbf1dd", ink: "#8f6410", border: "#eed9a6",
    desc: "Good hard work — strategy, craft, the role change you actually want",
  },
  friction: {
    key: "friction", label: "Bureaucratic Friction", short: "Friction",
    mark: "#d4443a", tint: "#fbe9e7", ink: "#a5302a", border: "#f2cac6",
    desc: "The draining work — promo, perf calibration, political drag",
  },
};

// Cycle order when clicking a cell's dot.
export const ENERGY_ORDER: EnergyState[] = ["protected", "coast", "flow", "friction"];

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

// ── Persisted user choices ───────────────────────────────────────────────────
// Only the user's CHOICES live here (cloud-synced). The year range, leave windows
// and exit month are derived live from the plan + these choices, never stored.
export type PrimaryLeave = "primary" | "primaryLate" | "none";
export type ExitTarget = "clean" | "extended" | "ltd";

export interface WindDownState {
  activePreset: string;                 // preset key, or "custom"
  switchAMI: number;                    // absolute month index of the role switch; -1 = none
  primaryLeave: PrimaryLeave;
  reliefLeave: boolean;
  exitTarget: ExitTarget;
  overrides: Record<string, { type: EnergyState; note: string }>; // key `${y}-${m}-${wk}`
  themes: Record<string, string>;        // key `${y}-${m}`
}

// ── Absolute-month-index helpers (timezone-free) ────────────────────────────
export const AMI = (year: number, monthIdx: number) => year * 12 + monthIdx;
export const amiYear = (a: number) => Math.floor(a / 12);
export const amiMonth = (a: number) => ((a % 12) + 12) % 12;
export const formatAMI = (a: number) => (a < 0 ? "None" : `${MONTHS[amiMonth(a)]} ${amiYear(a)}`);

// ── Derived context from the live plan ──────────────────────────────────────
export interface WindDownContext {
  startYear: number;
  exitYear: number;
  years: number[];
  exitAMI: number;        // week-4 of this month = the exit
  stdStart: number;       // primary medical leave first month (AMI)
  stdEnd: number;         // primary medical leave last month (AMI)
  reliefStart: number;    // relief leave first month (AMI)
  reliefEnd: number;      // relief leave last month (AMI)
  primaryActive: boolean;
  reliefActive: boolean;
  switchAMI: number;
}

export const DEFAULT_WIND_DOWN: WindDownState = {
  activePreset: "baseline",
  switchAMI: -1,
  primaryLeave: "none",
  reliefLeave: false,
  exitTarget: "clean",
  overrides: {},
  themes: {},
};

/** Resolve the exit month (AMI) from the plan's exit year + the chosen target. */
export function resolveExitAMI(exitYear: number, st: Pick<WindDownState, "exitTarget" | "primaryLeave">): number {
  if (st.exitTarget === "extended") return AMI(exitYear, 5);          // June — extra bonus runway
  if (st.primaryLeave === "primaryLate" && st.exitTarget === "clean") return AMI(exitYear, 4); // May return
  return AMI(exitYear, 3);                                            // April (clean & LTD)
}

/** Build the derived context: the grid span + leave/exit windows, from the plan. */
export function buildContext(exitYear: number, st: WindDownState, nowYear: number): WindDownContext {
  const safeExit = Number.isFinite(exitYear) && exitYear > nowYear ? exitYear : nowYear + 3;
  // Show the FINAL stretch only — up to three years ending at the exit. A far-off
  // exit shouldn't render a decade of grids: the week-by-week map is about the
  // wind-down years, while the season roadmap band above still shows the full arc.
  // (Near exits start at the current year so "now" is always visible.)
  const startYear = Math.max(nowYear, safeExit - 2);
  const years: number[] = [];
  for (let y = startYear; y <= safeExit; y++) years.push(y);

  const exitAMI = resolveExitAMI(safeExit, st);

  // Primary 6-month medical leave: Oct (E-1) → Mar (E), or one month later.
  const primaryActive = st.primaryLeave !== "none";
  const stdStart = st.primaryLeave === "primaryLate" ? AMI(safeExit - 1, 10) : AMI(safeExit - 1, 9);
  const stdEnd = st.primaryLeave === "primaryLate" ? AMI(safeExit, 3) : AMI(safeExit, 2);

  // Optional winter relief leave: Nov (E-2) → Jan (E-1).
  const reliefStart = AMI(safeExit - 2, 10);
  const reliefEnd = AMI(safeExit - 1, 0);

  return {
    startYear, exitYear: safeExit, years, exitAMI,
    stdStart, stdEnd, reliefStart, reliefEnd,
    primaryActive, reliefActive: st.reliefLeave,
    switchAMI: st.switchAMI,
  };
}

// ── Modeling ────────────────────────────────────────────────────────────────
export interface WeekModel {
  type: EnergyState;
  note: string;
  isMilestone?: boolean;
  isRetired?: boolean;
  isOverride?: boolean;
}

/** 5-month engaged-flow envelope around a role switch: 1m prep + switch + 3m ramp. */
function switchPhase(ctx: WindDownContext, a: number): "prep" | "switch" | "ramp1" | "ramp2" | "ramp3" | null {
  if (ctx.switchAMI < 0) return null;
  const diff = a - ctx.switchAMI;
  if (diff === -1) return "prep";
  if (diff === 0) return "switch";
  if (diff === 1) return "ramp1";
  if (diff === 2) return "ramp2";
  if (diff === 3) return "ramp3";
  return null;
}

const icActive = (ctx: WindDownContext, a: number) => ctx.switchAMI >= 0 && a >= ctx.switchAMI;

/** The computed (default) state of one week, before/under user overrides. */
export function computeWeek(ctx: WindDownContext, st: WindDownState, y: number, m: number, wk: number): WeekModel {
  const key = `${y}-${m}-${wk}`;
  const ov = st.overrides[key];
  if (ov) return { ...ov, isOverride: true };

  const E = ctx.exitYear;
  const a = AMI(y, m);

  // 1. Exit + everything after → Protected.
  if (a > ctx.exitAMI || (a === ctx.exitAMI && wk === 4)) {
    if (st.exitTarget === "ltd") {
      if (a === ctx.exitAMI && wk === 4) return { type: "protected", note: "LTD taper begins (65%)", isMilestone: true };
      return { type: "protected", note: "Long-term disability taper", isRetired: true };
    }
    if (a === ctx.exitAMI && wk === 4) return { type: "protected", note: "Exit — financial independence", isMilestone: true };
    return { type: "protected", note: "Life after work", isRetired: true };
  }

  // 2. Fixed vacations + holiday closure → Protected.
  if (m === 1 && wk === 3) return { type: "protected", note: "Winter break" };
  if (m === 3 && wk === 4) return { type: "protected", note: "Spring break" };
  if (m === 5 && wk <= 3) return { type: "protected", note: "Summer break" };
  if (m === 11 && wk === 4) return { type: "protected", note: "Holiday closure" };

  // 3. Optional winter relief leave → Protected.
  if (ctx.reliefActive && a >= ctx.reliefStart && a <= ctx.reliefEnd) {
    const first = a === ctx.reliefStart && wk === 1;
    return { type: "protected", note: first ? "Relief leave (3 mo)" : "Winter relief leave", isMilestone: first };
  }

  // 4. Primary medical leave → Protected (with comp milestones).
  if (ctx.primaryActive && a >= ctx.stdStart && a <= ctx.stdEnd) {
    if (m === 2 && (wk === 2 || wk === 3)) {
      return { type: "protected", note: wk === 2 ? "On leave + final bonus" : "On leave + RSU vest", isMilestone: true };
    }
    const first = a === ctx.stdStart && wk === 1;
    return { type: "protected", note: first ? "Medical leave (6 mo)" : "Medical leave", isMilestone: first };
  }

  // 5. Role-switch engaged-flow envelope → Flow.
  const fp = switchPhase(ctx, a);
  if (fp) {
    if (m === 2 && (wk === 2 || wk === 3)) {
      return { type: "flow", note: wk === 2 ? "Bonus + new-role ramp" : "RSU vest + new-role ramp", isMilestone: true };
    }
    if (fp === "prep") return { type: "flow", note: wk <= 2 ? "Switch prep & scoping" : "Clean role handoff" };
    if (fp === "switch") return wk === 1
      ? { type: "flow", note: "Role switch — new craft", isMilestone: true }
      : { type: "flow", note: "New craft & strategy" };
    if (fp === "ramp1") {
      if (m === 11 && wk === 3) return { type: "protected", note: "Year-end wind-down" };
      return { type: "flow", note: "New role — onboarding (mo 1)" };
    }
    if (fp === "ramp2") return { type: "flow", note: "New role — ramp (mo 2)" };
    if (fp === "ramp3") return { type: "flow", note: "New role — ramp (mo 3)" };
  }

  // 6. Year-specific cadence. The first real wind-down year (E-2) still carries
  //    full promo/perf friction + a strategy window; later years coast once the
  //    low-overhead role is active.
  if (y <= E - 2) {
    if (m === 0) return { type: "coast", note: "Skip-level interim" };
    if (m === 1 && (wk === 1 || wk === 2)) return { type: "coast", note: "Comp calibration" };
    if (m === 2) {
      if (wk === 2) return { type: "friction", note: "Promo & bonus", isMilestone: true };
      if (wk === 3) return { type: "friction", note: "March RSU vest", isMilestone: true };
      return { type: "friction", note: "Promo season" };
    }
    if (m === 3 || m === 4) return { type: "coast", note: "New-manager ramp" };
    if (m === 5) return { type: "flow", note: wk <= 2 ? "Defining strategy" : "Vision & roadmap", isMilestone: wk === 1 };
    if (m === 7 && wk === 2) return { type: "coast", note: "Mathematical FI hit", isMilestone: true };
    if (m === 8) return { type: "friction", note: wk <= 2 ? "Promo season" : "Promo calibration", isMilestone: wk === 1 };
    if (m === 11 && wk === 3) return { type: "protected", note: "Year-end wind-down" };
  } else {
    const ic = icActive(ctx, a);
    if (m === 2 && (wk === 2 || wk === 3)) {
      return { type: ic ? "coast" : "friction", note: wk === 2 ? (ic ? "Bonus + IC coast" : "Bonus + promo") : "March RSU vest", isMilestone: true };
    }
    if (m === 5 && (wk === 1 || wk === 2)) return { type: "flow", note: "H2 product strategy" };
    if (m === 8 && (wk === 2 || wk === 3) && !ic) return { type: "friction", note: "Perf / promo cycle" };
  }

  if (a === ctx.exitAMI && wk < 4) return { type: "coast", note: "Wrap-up & clean exit" };

  return { type: "coast", note: icActive(ctx, a) ? "Steady IC coast" : "Steady-state coast" };
}

/** The default "Focus" label for a month (one line summarizing the month). */
export function computeTheme(ctx: WindDownContext, st: WindDownState, y: number, m: number): string {
  const tk = `${y}-${m}`;
  if (Object.prototype.hasOwnProperty.call(st.themes, tk)) return st.themes[tk];

  const E = ctx.exitYear;
  const a = AMI(y, m);

  if (a > ctx.exitAMI) return st.exitTarget === "ltd" ? "LTD taper" : "Life after work";
  if (a === ctx.exitAMI) return st.exitTarget === "ltd" ? "Transition to LTD" : "Wrap-up & clean exit";
  if (ctx.reliefActive && a >= ctx.reliefStart && a <= ctx.reliefEnd) return "Winter relief leave (3 mo)";
  if (ctx.primaryActive && a >= ctx.stdStart && a <= ctx.stdEnd) return "Medical leave";

  const fp = switchPhase(ctx, a);
  if (fp === "prep") return "Role-switch prep & handoff";
  if (fp === "switch") return "Role switch — engaged flow";
  if (fp === "ramp1") return "New craft & ramp (1/3)";
  if (fp === "ramp2") return "New craft & ramp (2/3)";
  if (fp === "ramp3") return "New craft & ramp (3/3)";

  if (y <= E - 2) {
    const early = ["Skip-level interim", "Comp window", "Promo & RSU vest", "New-manager ramp", "Steady coast",
      "Defining strategy", "Summer break", "Mathematical FI hit", "Promo season", "Q4 steady coast", "Q4 steady coast", "Year-end wind-down"];
    return early[m];
  }
  const ic = icActive(ctx, a);
  const late = ["Low-intensity Q1", "Winter break", ic ? "Bonus & RSU (coast)" : "Bonus & promo cycle", "Spring break",
    ic ? "IC steady coast" : "Q2 execution", "H2 product strategy", "Summer break", "Late-summer coast",
    ic ? "IC coast (no perf drag)" : "Perf / promo cycle", "Q4 coast / handoff", "Holiday ramp-down", "Year-end closure"];
  return late[m];
}

// ── Stats ─────────────────────────────────────────────────────────────────
export interface WindDownStats {
  counts: Record<EnergyState, number>;
  total: number;
  pct: Record<EnergyState, number>;
}

export function computeStats(ctx: WindDownContext, st: WindDownState): WindDownStats {
  const counts: Record<EnergyState, number> = { protected: 0, coast: 0, flow: 0, friction: 0 };
  for (const y of ctx.years) {
    for (let m = 0; m < 12; m++) {
      for (let wk = 1; wk <= 4; wk++) {
        counts[computeWeek(ctx, st, y, m, wk).type]++;
      }
    }
  }
  const total = ctx.years.length * 48;
  const pct: Record<EnergyState, number> = {
    protected: total ? Math.round((counts.protected / total) * 100) : 0,
    coast: total ? Math.round((counts.coast / total) * 100) : 0,
    flow: total ? Math.round((counts.flow / total) * 100) : 0,
    friction: total ? Math.round((counts.friction / total) * 100) : 0,
  };
  return { counts, total, pct };
}

// ── 180-day reset validator ─────────────────────────────────────────────────
// When stacking a short winter relief leave before the primary 6-month leave,
// most short-term disability plans require a reset of active service (~180 days)
// between claims. Returns active days back at work between the two.
export interface ReliefValidation { active: boolean; valid: boolean; activeDays: number; buffer: number; message: string; }

export function validateRelief(ctx: WindDownContext, st: WindDownState): ReliefValidation {
  if (!st.reliefLeave) return { active: false, valid: true, activeDays: 0, buffer: 0, message: "" };
  if (st.primaryLeave === "none") {
    return { active: true, valid: true, activeDays: 0, buffer: 0, message: "Single 3-month relief leave — no primary leave to reset against." };
  }
  // Return from relief leave ≈ Feb 1 (E-1); primary leave starts on the 1st of stdStart.
  const returnDate = new Date(ctx.exitYear - 1, 1, 1);
  const primaryStart = new Date(amiYear(ctx.stdStart), amiMonth(ctx.stdStart), 1);
  const activeDays = Math.round((primaryStart.getTime() - returnDate.getTime()) / 86_400_000);
  const buffer = activeDays - 180;
  const valid = buffer >= 0;
  return {
    active: true, valid, activeDays, buffer,
    message: valid
      ? `180-day reset valid: ${activeDays} active days before the 6-month leave (+${buffer}d buffer).`
      : `Too tight: only ${activeDays} active days before the 6-month leave (${buffer}d short of the 180-day reset).`,
  };
}

// ── Presets ──────────────────────────────────────────────────────────────────
export interface Preset { key: string; label: string; blurb: string; }
export const PRESETS: Preset[] = [
  { key: "baseline", label: "1-leave baseline", blurb: "One 6-month medical leave, a protected role switch, clean exit." },
  { key: "maxFlow", label: "Max engaged flow", blurb: "Switch early to skip a promo season and maximize good work." },
  { key: "split", label: "2-leave relief valve", blurb: "A 3-month winter leave + a 6-month leave, with the 180-day reset checked." },
  { key: "ltd", label: "Extended LTD taper", blurb: "End on a long-term disability taper instead of a hard stop." },
];

/** Apply a preset's choices, anchored to the plan's exit year. Clears overrides. */
export function applyPreset(key: string, exitYear: number): WindDownState {
  const E = Number.isFinite(exitYear) && exitYear > new Date().getFullYear() ? exitYear : new Date().getFullYear() + 3;
  const base: WindDownState = { ...DEFAULT_WIND_DOWN, activePreset: key, overrides: {}, themes: {} };
  switch (key) {
    case "maxFlow":
      return { ...base, switchAMI: AMI(E - 2, 7), primaryLeave: "primary", reliefLeave: false, exitTarget: "clean" };
    case "split":
      return { ...base, switchAMI: AMI(E - 1, 1), primaryLeave: "primary", reliefLeave: true, exitTarget: "clean" };
    case "ltd":
      return { ...base, switchAMI: AMI(E - 2, 10), primaryLeave: "primary", reliefLeave: false, exitTarget: "ltd" };
    case "baseline":
    default:
      return { ...base, switchAMI: AMI(E - 2, 10), primaryLeave: "primary", reliefLeave: false, exitTarget: "clean" };
  }
}

/** Role-switch dropdown options, anchored to the exit year E. */
export function switchOptions(exitYear: number): { value: number; label: string }[] {
  const E = exitYear;
  return [
    { value: -1, label: "None (stay on current team)" },
    { value: AMI(E - 2, 7), label: `${MONTHS[7]} ${E - 2} (skips fall promo)` },
    { value: AMI(E - 2, 8), label: `${MONTHS[8]} ${E - 2}` },
    { value: AMI(E - 2, 9), label: `${MONTHS[9]} ${E - 2}` },
    { value: AMI(E - 2, 10), label: `${MONTHS[10]} ${E - 2}` },
    { value: AMI(E - 1, 1), label: `${MONTHS[1]} ${E - 1}` },
    { value: AMI(E - 1, 5), label: `${MONTHS[5]} ${E - 1}` },
  ];
}

// ── Summary export ────────────────────────────────────────────────────────────
export function buildSummary(ctx: WindDownContext, st: WindDownState): string {
  const stats = computeStats(ctx, st);
  const lines: string[] = [
    `WIND-DOWN ENERGY MAP — ${ctx.years[0]}–${ctx.exitYear}`,
    `Role switch: ${formatAMI(st.switchAMI)} | Medical leave: ${st.primaryLeave} | Relief leave: ${st.reliefLeave ? "yes" : "no"} | Exit: ${formatAMI(ctx.exitAMI)}`,
    `Protected ${stats.pct.protected}% · Engaged flow ${stats.pct.flow}% · Friction ${stats.pct.friction}% · Coast ${stats.pct.coast}%`,
    "",
  ];
  for (const y of ctx.years) {
    lines.push(`=== ${y} ===`);
    for (let m = 0; m < 12; m++) {
      const wk = [1, 2, 3, 4].map((w) => {
        const d = computeWeek(ctx, st, y, m, w);
        return `W${w}: ${d.note} [${d.type}]`;
      }).join(" | ");
      lines.push(`${MONTHS[m]} (${computeTheme(ctx, st, y, m)}): ${wk}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
