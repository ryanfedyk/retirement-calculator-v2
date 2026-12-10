// ── Wind-Down Studio model ────────────────────────────────────────────────
// A visualization-only engine for mapping the final years of work as a weekly
// "energy map". Four states (Protected / Coast / Engaged Flow / Friction) let you
// see where the draining work lives, model energy-protecting moves (a team/role
// change, a manager transition), place medical leave, and map vacations.
//
// Every timed event is stored as an absolute month index (AMI), so the timing of
// each one — team change, manager transition, medical leave, relief leave, exit —
// is freely adjustable. The year range is DERIVED from the live retirement model
// (the final years ending at the exit year). Nothing here touches the financial
// engine; it is a planning / energy layer only.

// ── Energy states ──────────────────────────────────────────────────────────
export type EnergyState = "protected" | "coast" | "flow" | "friction";

export interface EnergyMeta {
  key: EnergyState;
  label: string; short: string;
  mark: string; tint: string; ink: string; border: string; desc: string;
}

// Palette validated with the dataviz validate_palette.js (light, --pairs all):
// lightness PASS, chroma PASS, normal-vision floor PASS. The green↔red CVD pair
// is in the 6–8 floor band — legal because every cell carries a text note + dot +
// legend, so identity is never color-alone.
export const ENERGY_META: Record<EnergyState, EnergyMeta> = {
  protected: { key: "protected", label: "Protected / Off-Ramp", short: "Protected",
    mark: "#2f9e6e", tint: "#e8f5ee", ink: "#1b6b49", border: "#bfe3d0",
    desc: "Medical leave, vacations, holidays, and life after the exit" },
  coast: { key: "coast", label: "Low-Friction Coast", short: "Coast",
    mark: "#3b7fd4", tint: "#e9f0fb", ink: "#2b5aa0", border: "#c4d8f2",
    desc: "Steady maintenance — present, but nothing is pulling at you" },
  flow: { key: "flow", label: "Engaged Flow", short: "Engaged Flow",
    mark: "#d99514", tint: "#fbf1dd", ink: "#8f6410", border: "#eed9a6",
    desc: "Good hard work — strategy, craft, the role change you actually want" },
  friction: { key: "friction", label: "Bureaucratic Friction", short: "Friction",
    mark: "#d4443a", tint: "#fbe9e7", ink: "#a5302a", border: "#f2cac6",
    desc: "The draining work — promo, perf calibration, political drag" },
};

export const ENERGY_ORDER: EnergyState[] = ["protected", "coast", "flow", "friction"];
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

// ── Persisted user choices ───────────────────────────────────────────────────
// Only the user's CHOICES live here (cloud-synced). Every timed event is an
// absolute month index (year*12 + monthIdx), or -1 when the event is off. The
// year range and derived windows are computed live from the plan + these choices.
/** Toggleable overlay layers (which event markers the grid shows). View prefs,
 *  persisted so they stick across sessions. */
export interface WindDownLayers {
  life: boolean;      // family milestones (kids' birthdays, school transitions)
  promo: boolean;     // promo seasons
  reviews: boolean;   // annual reviews / perf calibration
  vests: boolean;     // RSU vests & bonuses
}
export const DEFAULT_LAYERS: WindDownLayers = { life: false, promo: true, reviews: true, vests: true };

/** A user-created item spanning one or more weeks, independent of the presets.
 *  This is the ONE user-facing thing on the calendar: a labelled, graded pill
 *  covering 1+ weeks. A single-week edit is just an item with startAWI == endAWI. */
export interface CustomItem { id: string; label: string; energy: EnergyState; startAWI: number; endAWI: number; }

export interface WindDownState {
  activePreset: string;      // preset key, or "custom"
  switchAMI: number;         // team / role change (engaged-flow envelope); -1 = off
  managerAMI: number;        // manager transition (new-boss ramp); -1 = off
  leaveStartAMI: number;     // primary medical leave — first month; -1 = off
  leaveMonths: number;       // primary leave duration (months)
  reliefStartAMI: number;    // winter relief leave — first month; -1 = off (3 months)
  exitAMI: number;           // exit month; -1 = derive (April of the plan's exit year)
  ltd: boolean;              // end on a long-term-disability taper rather than a hard stop
  layers: WindDownLayers;    // which overlay markers the grid shows
  items: CustomItem[];       // user items — the single editable thing on the calendar
  themes: Record<string, string>;                                  // `${y}-${m}`
}

// ── Absolute-month-index helpers (timezone-free) ────────────────────────────
export const AMI = (year: number, monthIdx: number) => year * 12 + monthIdx;
export const amiYear = (a: number) => Math.floor(a / 12);
export const amiMonth = (a: number) => ((a % 12) + 12) % 12;
export const formatAMI = (a: number) => (a < 0 ? "Off" : `${MONTHS[amiMonth(a)]} ${amiYear(a)}`);

// Absolute week index: 4 weeks per month, so multi-week items span a simple range.
export const AWI = (year: number, monthIdx: number, wk: number) => AMI(year, monthIdx) * 4 + (wk - 1);
export const awiYear = (w: number) => amiYear(Math.floor(w / 4));
export const awiMonth = (w: number) => amiMonth(Math.floor(w / 4));
export const awiWk = (w: number) => (((w % 4) + 4) % 4) + 1;
export const formatAWI = (w: number) => `${MONTHS[awiMonth(w)]} ${awiYear(w)} · wk ${awiWk(w)}`;

// Energy severity, most-severe first — a week takes the colour of its worst grading.
export const SEVERITY: Record<EnergyState, number> = { friction: 3, flow: 2, coast: 1, protected: 0 };
export function mostSevere(energies: EnergyState[]): EnergyState {
  return energies.reduce<EnergyState>((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a), energies[0] ?? "coast");
}

export const RELIEF_MONTHS = 3;
export const MANAGER_MONTHS = 2;

export const DEFAULT_WIND_DOWN: WindDownState = {
  activePreset: "baseline",
  switchAMI: -1, managerAMI: -1, leaveStartAMI: -1, leaveMonths: 6,
  reliefStartAMI: -1, exitAMI: -1, ltd: false,
  layers: { ...DEFAULT_LAYERS },
  items: [],
  themes: {},
};

/** True when a stored value predates the AMI event model (needs a reseed). */
export function isLegacyShape(st: Partial<WindDownState> & Record<string, unknown>): boolean {
  return "primaryLeave" in st || "exitTarget" in st || "reliefLeave" in st || typeof st.leaveStartAMI !== "number";
}

/** True when the studio is untouched (safe to seed the baseline scenario onto). */
export function isPristine(st: WindDownState): boolean {
  return st.switchAMI < 0 && st.managerAMI < 0 && st.leaveStartAMI < 0 && st.reliefStartAMI < 0
    && st.exitAMI < 0 && !st.ltd && (st.items?.length ?? 0) === 0
    && Object.keys(st.themes ?? {}).length === 0;
}

/** Normalise any stored shape into the current one. Converts the retired
 *  per-week `overrides` map (the old "edit text directly in a week box" type)
 *  into single-week items, so there is now a single kind of calendar item and
 *  nothing a user previously typed is lost. */
export function migrateWindDown(raw: unknown): WindDownState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<WindDownState> & { overrides?: Record<string, { type: EnergyState; note: string }> };
  const items: CustomItem[] = Array.isArray(r.items) ? [...r.items] : [];
  const legacy = r.overrides;
  if (legacy && typeof legacy === "object") {
    for (const [key, ov] of Object.entries(legacy)) {
      if (!ov || typeof ov !== "object") continue;
      const [y, m, wk] = key.split("-").map(Number);
      if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(wk)) continue;
      const awi = AWI(y, m, wk);
      const note = (ov.note ?? "").trim();
      if (!note || note === "—") continue; // empty placeholder — nothing to carry over
      items.push({ id: `mig-${key}`, label: note, energy: ov.type ?? "coast", startAWI: awi, endAWI: awi });
    }
  }
  const { overrides, ...rest } = r as WindDownState & { overrides?: unknown };
  void overrides;
  return { ...DEFAULT_WIND_DOWN, ...rest, items, layers: { ...DEFAULT_LAYERS, ...(r.layers ?? {}) }, themes: { ...(r.themes ?? {}) } };
}

// ── Derived context from the live plan ──────────────────────────────────────
export interface WindDownContext {
  startYear: number; exitYear: number; years: number[];
  exitAMI: number; ltd: boolean;
  stdStart: number; stdEnd: number; primaryActive: boolean;
  reliefStart: number; reliefEnd: number; reliefActive: boolean;
  managerStart: number; managerEnd: number; managerActive: boolean;
  switchAMI: number;
}

export function buildContext(exitYear: number, st: WindDownState, nowYear: number): WindDownContext {
  const safeExit = Number.isFinite(exitYear) && exitYear > nowYear ? exitYear : nowYear + 3;
  // Show the FINAL stretch only — up to three years ending at the exit. A far-off
  // exit shouldn't render a decade of grids; the season roadmap band above still
  // shows the full arc. (Near exits start at the current year so "now" is visible.)
  const startYear = Math.max(nowYear, safeExit - 2);
  const years: number[] = [];
  for (let y = startYear; y <= safeExit; y++) years.push(y);

  // Exit month is adjustable within the plan's exit year (default April).
  const exitMonth = st.exitAMI >= 0 && amiYear(st.exitAMI) === safeExit ? amiMonth(st.exitAMI) : 3;
  const exitAMI = AMI(safeExit, exitMonth);

  const primaryActive = st.leaveStartAMI >= 0;
  const months = Math.max(1, st.leaveMonths || 6);
  const stdStart = st.leaveStartAMI;
  const stdEnd = st.leaveStartAMI + months - 1;

  const reliefActive = st.reliefStartAMI >= 0;
  const reliefStart = st.reliefStartAMI;
  const reliefEnd = st.reliefStartAMI + RELIEF_MONTHS - 1;

  const managerActive = st.managerAMI >= 0;
  const managerStart = st.managerAMI;
  const managerEnd = st.managerAMI + MANAGER_MONTHS - 1;

  return {
    startYear, exitYear: safeExit, years, exitAMI, ltd: st.ltd,
    stdStart, stdEnd, primaryActive,
    reliefStart, reliefEnd, reliefActive,
    managerStart, managerEnd, managerActive,
    switchAMI: st.switchAMI,
  };
}

// ── Modeling ────────────────────────────────────────────────────────────────
export interface WeekModel {
  type: EnergyState; note: string;
  isMilestone?: boolean; isRetired?: boolean;
}

/** 5-month engaged-flow envelope around a team/role change: 1m prep + switch + 3m ramp. */
function switchPhase(ctx: WindDownContext, a: number): "prep" | "switch" | "ramp1" | "ramp2" | "ramp3" | null {
  if (ctx.switchAMI < 0) return null;
  const diff = a - ctx.switchAMI;
  return diff === -1 ? "prep" : diff === 0 ? "switch" : diff === 1 ? "ramp1" : diff === 2 ? "ramp2" : diff === 3 ? "ramp3" : null;
}
const icActive = (ctx: WindDownContext, a: number) => ctx.switchAMI >= 0 && a >= ctx.switchAMI;

export function computeWeek(ctx: WindDownContext, st: WindDownState, y: number, m: number, wk: number): WeekModel {
  const E = ctx.exitYear;
  const a = AMI(y, m);
  // Once the manager→IC role change has happened, the promo/perf treadmill drops
  // away: an IC is off the promo cycle and the annual-review calibration.
  const ic = icActive(ctx, a);

  // 1. Exit + after → Protected.
  if (a > ctx.exitAMI || (a === ctx.exitAMI && wk === 4)) {
    if (ctx.ltd) {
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

  // 3. Winter relief leave → Protected.
  if (ctx.reliefActive && a >= ctx.reliefStart && a <= ctx.reliefEnd) {
    const first = a === ctx.reliefStart && wk === 1;
    return { type: "protected", note: first ? "Relief leave (3 mo)" : "Winter relief leave", isMilestone: first };
  }

  // 4. Primary medical leave → Protected (with comp milestones in Feb).
  if (ctx.primaryActive && a >= ctx.stdStart && a <= ctx.stdEnd) {
    if (m === 2 && (wk === 2 || wk === 3)) {
      return { type: "protected", note: wk === 2 ? "On leave + final bonus" : "On leave + RSU vest", isMilestone: true };
    }
    const first = a === ctx.stdStart && wk === 1;
    const mo = ctx.stdEnd - ctx.stdStart + 1;
    return { type: "protected", note: first ? `Medical leave (${mo} mo)` : "Medical leave", isMilestone: first };
  }

  // 5. Team / role change → engaged-flow envelope.
  const fp = switchPhase(ctx, a);
  if (fp) {
    if (m === 2 && (wk === 2 || wk === 3)) return { type: "flow", note: wk === 2 ? "Bonus + new-role ramp" : "RSU vest + new-role ramp", isMilestone: true };
    if (fp === "prep") return { type: "flow", note: wk <= 2 ? "Switch prep & scoping" : "Clean role handoff" };
    if (fp === "switch") return wk === 1 ? { type: "flow", note: "Team change — new craft", isMilestone: true } : { type: "flow", note: "New craft & strategy" };
    if (fp === "ramp1") { if (m === 11 && wk === 3) return { type: "protected", note: "Year-end wind-down" }; return { type: "flow", note: "New role — onboarding (mo 1)" }; }
    if (fp === "ramp2") return { type: "flow", note: "New role — ramp (mo 2)" };
    if (fp === "ramp3") return { type: "flow", note: "New role — ramp (mo 3)" };
  }

  // 6. Manager transition → a short coast ramp under a new boss.
  if (ctx.managerActive && a >= ctx.managerStart && a <= ctx.managerEnd) {
    const first = a === ctx.managerStart && wk === 1;
    return { type: "coast", note: first ? "New manager" : "New-manager ramp", isMilestone: first };
  }

  // 7. Year-specific cadence. The first wind-down year (E-2) still carries full
  //    promo/perf friction + a strategy window; later years coast once the
  //    low-overhead role is active.
  if (y <= E - 2) {
    if (m === 0) return { type: "coast", note: "Skip-level interim" };
    if (m === 1 && (wk === 1 || wk === 2)) return { type: "coast", note: "Comp calibration" };
    if (m === 2) {
      // Bonus + RSU vest still land; the promo friction only applies pre-IC.
      if (wk === 2) return { type: ic ? "coast" : "friction", note: ic ? "Bonus + IC coast" : "Promo & bonus", isMilestone: true };
      if (wk === 3) return { type: ic ? "coast" : "friction", note: "March RSU vest", isMilestone: true };
      if (!ic) return { type: "friction", note: "Promo season" };
    }
    if (m === 5) return { type: "flow", note: wk <= 2 ? "Defining strategy" : "Vision & roadmap", isMilestone: wk === 1 };
    if (m === 7 && wk === 2) return { type: "coast", note: "Mathematical FI hit", isMilestone: true };
    if (m === 8 && !ic) return { type: "friction", note: wk <= 2 ? "Promo season" : "Promo calibration", isMilestone: wk === 1 };
    if (m === 11 && wk === 3) return { type: "protected", note: "Year-end wind-down" };
  } else {
    if (m === 2 && (wk === 2 || wk === 3)) return { type: ic ? "coast" : "friction", note: wk === 2 ? (ic ? "Bonus + IC coast" : "Bonus + promo") : "March RSU vest", isMilestone: true };
    if (m === 5 && (wk === 1 || wk === 2)) return { type: "flow", note: "H2 product strategy" };
    if (m === 8 && (wk === 2 || wk === 3) && !ic) return { type: "friction", note: "Perf / promo cycle" };
  }

  if (a === ctx.exitAMI && wk < 4) return { type: "coast", note: "Wrap-up & clean exit" };
  return { type: "coast", note: icActive(ctx, a) ? "Steady IC coast" : "Steady-state coast" };
}

// ── Markers (multiple events per week) ──────────────────────────────────────
// A week shows a base energy (its dominant feel) plus a stack of marker chips —
// so promo season + an annual review + a manager transition can all land on the
// same week. `computeWeek` gives the base + primary note; overlays add the rest.
export type MarkerEnergy = EnergyState | "life";
export interface Marker { key: string; label: string; icon?: string; energy: MarkerEnergy; milestone?: boolean; editable?: boolean; topic?: string; itemId?: string; }
export interface CellModel { base: EnergyState; markers: Marker[]; retired: boolean }

/** Coarse topic of a note, so an overlay doesn't repeat what the primary already says. */
function noteTopic(label: string): string | null {
  const s = label.toLowerCase();
  if (s.includes("promo")) return "promo";
  if (s.includes("rsu") || s.includes("vest") || s.includes("bonus")) return "vest";
  if (s.includes("manager")) return "manager";
  if (s.includes("review") || s.includes("calibration") || s.includes("perf")) return "review";
  return null;
}

/** Discrete work-rhythm + manager markers layered onto a working week, gated by
 *  the view layers. Vacations / leave / post-exit weeks carry none. */
export function overlayMarkers(ctx: WindDownContext, st: WindDownState, layers: WindDownLayers, y: number, m: number, wk: number): Marker[] {
  const out: Marker[] = [];
  const a = AMI(y, m);
  const onLeave = (ctx.primaryActive && a >= ctx.stdStart && a <= ctx.stdEnd) || (ctx.reliefActive && a >= ctx.reliefStart && a <= ctx.reliefEnd);
  const onVacation = (m === 1 && wk === 3) || (m === 3 && wk === 4) || (m === 5 && wk <= 3) || (m === 11 && wk === 4);
  if (a >= ctx.exitAMI || onLeave || onVacation) return out;

  const ic = ctx.switchAMI >= 0 && a >= ctx.switchAMI;

  if (ctx.managerActive && a >= ctx.managerStart && a <= ctx.managerEnd) {
    out.push({ key: "mgr", label: "Manager transition", icon: "👔", energy: "coast", topic: "manager" });
  }
  // An IC is off the promo cycle and the annual-review calibration, so neither
  // marker shows once the role change has taken effect.
  if (layers.promo && !ic && (m === 2 || m === 8)) {
    out.push({ key: "promo", label: "Promo season", icon: "📊", energy: "friction", topic: "promo" });
  }
  if (layers.reviews && !ic) {
    if (m === 0 && wk === 2) out.push({ key: "rev", label: "Annual review", icon: "📝", energy: "coast", topic: "review" });
    if (m === 2 && wk <= 2) out.push({ key: "perf", label: "Perf calibration", icon: "📝", energy: "friction", topic: "review" });
  }
  if (layers.vests) {
    if (m === 2 && wk === 3) out.push({ key: "rsu", label: "RSU vest", icon: "💰", energy: "friction", topic: "vest" });
    if (m === 1 && wk === 2) out.push({ key: "bonus", label: "Annual bonus", icon: "💰", energy: "coast", topic: "vest" });
  }
  return out;
}

/** User-created items (any energy) that cover a given week. These are the one
 *  editable thing on the grid, so each marker carries its item id + editable. */
export function customMarkers(st: WindDownState, y: number, m: number, wk: number): Marker[] {
  const w = AWI(y, m, wk);
  return (st.items ?? [])
    .filter((it) => { const lo = Math.min(it.startAWI, it.endAWI), hi = Math.max(it.startAWI, it.endAWI); return w >= lo && w <= hi; })
    .map((it) => ({ key: `item-${it.id}`, label: it.label || "Item", energy: it.energy, editable: true, itemId: it.id }));
}

/** The full cell as a flat list of uniform markers. The auto baseline note is
 *  markers[0] (key "primary") ONLY when the user has placed no item on the week;
 *  a user item replaces it, so the two never show at once. Overlay (layer) and
 *  life markers always stack. The base takes the MOST SEVERE grading among the
 *  shown energy markers (life excluded). */
export function computeCell(ctx: WindDownContext, st: WindDownState, layers: WindDownLayers, y: number, m: number, wk: number, extra: Marker[] = []): CellModel {
  const w = computeWeek(ctx, st, y, m, wk);
  const userItems = customMarkers(st, y, m, wk);
  const hasUser = userItems.length > 0;
  const markers: Marker[] = [];
  const ptopic = noteTopic(w.note);
  if (!hasUser) markers.push({ key: "primary", label: w.note, energy: w.type, milestone: w.isMilestone });
  for (const ov of overlayMarkers(ctx, st, layers, y, m, wk)) {
    if (!hasUser && ov.label === w.note) continue;
    if (!hasUser && ov.topic && ptopic && ov.topic === ptopic) continue; // don't repeat what the primary already conveys
    markers.push(ov);
  }
  for (const c of userItems) markers.push(c);
  for (const ex of extra) markers.push(ex);

  const energies = markers.filter((mk) => mk.energy !== "life").map((mk) => mk.energy as EnergyState);
  return { base: energies.length ? mostSevere(energies) : w.type, markers, retired: !!w.isRetired };
}

export function computeTheme(ctx: WindDownContext, st: WindDownState, y: number, m: number): string {
  const tk = `${y}-${m}`;
  if (Object.prototype.hasOwnProperty.call(st.themes, tk)) return st.themes[tk];

  const E = ctx.exitYear;
  const a = AMI(y, m);
  if (a > ctx.exitAMI) return ctx.ltd ? "LTD taper" : "Life after work";
  if (a === ctx.exitAMI) return ctx.ltd ? "Transition to LTD" : "Wrap-up & clean exit";
  if (ctx.reliefActive && a >= ctx.reliefStart && a <= ctx.reliefEnd) return "Winter relief leave (3 mo)";
  if (ctx.primaryActive && a >= ctx.stdStart && a <= ctx.stdEnd) return "Medical leave";

  const fp = switchPhase(ctx, a);
  if (fp === "prep") return "Team-change prep & handoff";
  if (fp === "switch") return "Team change — engaged flow";
  if (fp === "ramp1") return "New craft & ramp (1/3)";
  if (fp === "ramp2") return "New craft & ramp (2/3)";
  if (fp === "ramp3") return "New craft & ramp (3/3)";
  if (ctx.managerActive && a >= ctx.managerStart && a <= ctx.managerEnd) return "New-manager ramp";

  if (y <= E - 2) {
    const ic = icActive(ctx, a);
    const early = ["Skip-level interim", "Comp window", ic ? "Bonus & RSU (coast)" : "Promo & RSU vest", "Q2 ramp", "Steady coast",
      "Defining strategy", "Summer break", "Mathematical FI hit", ic ? "Late-summer coast" : "Promo season", "Q4 steady coast", "Q4 steady coast", "Year-end wind-down"];
    return early[m];
  }
  const ic = icActive(ctx, a);
  const late = ["Low-intensity Q1", "Winter break", ic ? "Bonus & RSU (coast)" : "Bonus & promo cycle", "Spring break",
    ic ? "IC steady coast" : "Q2 execution", "H2 product strategy", "Summer break", "Late-summer coast",
    ic ? "IC coast (no perf drag)" : "Perf / promo cycle", "Q4 coast / handoff", "Holiday ramp-down", "Year-end closure"];
  return late[m];
}

// ── Stats ─────────────────────────────────────────────────────────────────
export interface WindDownStats { counts: Record<EnergyState, number>; total: number; pct: Record<EnergyState, number>; }
export function computeStats(ctx: WindDownContext, st: WindDownState, layers: WindDownLayers = DEFAULT_LAYERS): WindDownStats {
  const counts: Record<EnergyState, number> = { protected: 0, coast: 0, flow: 0, friction: 0 };
  let total = 0;
  // Count only working-window weeks (up to and including the exit). Post-exit
  // retirement weeks are "life after work", not protected off-ramp time, so they
  // don't inflate the Protected tally or the denominator.
  for (const y of ctx.years) for (let m = 0; m < 12; m++) for (let wk = 1; wk <= 4; wk++) {
    const cell = computeCell(ctx, st, layers, y, m, wk);
    if (cell.retired) continue;
    counts[cell.base]++; total++;
  }
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  return { counts, total, pct: { protected: pct(counts.protected), coast: pct(counts.coast), flow: pct(counts.flow), friction: pct(counts.friction) } };
}

// ── Countdown ───────────────────────────────────────────────────────────────
// The reassuring summary above the grid: how many real working weeks are left,
// the next good stretch coming up, and the "lasts" (the final promo season,
// review and vest before you leave).

/** First calendar day of an absolute week (weeks are days 1–7, 8–14, 15–21, 22+). */
export const weekStartDate = (w: number) => new Date(awiYear(w), awiMonth(w), (awiWk(w) - 1) * 7 + 1);
/** The absolute week a date falls in. */
export const awiOfDate = (d: Date) => AWI(d.getFullYear(), d.getMonth(), Math.min(4, Math.floor((d.getDate() - 1) / 7) + 1));

const LAST_LABEL: Record<string, string> = { promo: "promo season", review: "performance review", vest: "RSU vest" };

export interface CountdownLast { topic: string; label: string; awi: number; passed: boolean; }
export interface Countdown {
  workingLeft: number;     // weeks you'll actually work from now to the exit (vacations & leave excluded)
  drainingLeft: number;    // friction weeks still ahead
  started: boolean;        // has the wind-down window begun?
  windowStartAWI: number;
  progress: number;        // 0..1 share of the window's working weeks already behind you
  current: string | null;  // label of the protected stretch you're in right now, if any
  nextGood: { label: string; awi: number; weeks: number; daysAway: number } | null;
  lasts: CountdownLast[];  // final occurrence of each recurring cycle, in date order
  nextLast: CountdownLast | null;
}

export function computeCountdown(ctx: WindDownContext, st: WindDownState, layers: WindDownLayers, now: Date): Countdown {
  const nowW = awiOfDate(now);
  const startW = AWI(ctx.years[0], 0, 1);
  const exitW = AWI(amiYear(ctx.exitAMI), amiMonth(ctx.exitAMI), 4);
  const goodLabel = (c: CellModel) => c.markers.find((mk) => mk.energy === "protected")?.label ?? c.markers[0]?.label ?? "Protected time";

  let workingLeft = 0, workingTotal = 0, leftInWindow = 0, drainingLeft = 0;
  let current: string | null = null;
  let nextGood: Countdown["nextGood"] = null;
  let inNextGood = false;
  let prevProtected = false;
  const lastBy = new Map<string, number>();

  for (let w = Math.min(nowW, startW); w <= exitW; w++) {
    const cell = computeCell(ctx, st, layers, awiYear(w), awiMonth(w), awiWk(w));
    if (cell.retired) continue;
    const isProtected = cell.base === "protected";

    if (!isProtected) {
      if (w >= startW) workingTotal++;
      if (w >= nowW) workingLeft++;
      if (w >= nowW && w >= startW) leftInWindow++;
    }
    if (w >= nowW && cell.base === "friction") drainingLeft++;
    if (w === nowW && isProtected) current = goodLabel(cell);

    // The next protected stretch that starts after this week, and how long it runs.
    if (inNextGood) {
      if (isProtected && nextGood) nextGood.weeks++; else inNextGood = false;
    } else if (!nextGood && w > nowW && isProtected && !prevProtected) {
      nextGood = { label: goodLabel(cell), awi: w, weeks: 1, daysAway: Math.max(0, Math.ceil((weekStartDate(w).getTime() - now.getTime()) / 86_400_000)) };
      inNextGood = true;
    }
    prevProtected = isProtected;

    // Recurring cycles: remember the latest week each one appears before the exit.
    for (const mk of cell.markers) {
      const t = mk.topic ?? (mk.key === "primary" ? noteTopic(mk.label) : null);
      if (t && LAST_LABEL[t]) lastBy.set(t, w);
    }
  }

  const lasts = [...lastBy.entries()]
    .map(([topic, awi]) => ({ topic, label: LAST_LABEL[topic], awi, passed: awi < nowW }))
    .sort((a, b) => a.awi - b.awi);
  const started = nowW >= startW;
  return {
    workingLeft, drainingLeft, started, windowStartAWI: startW,
    progress: started && workingTotal > 0 ? Math.min(1, Math.max(0, 1 - leftInWindow / workingTotal)) : 0,
    current, nextGood, lasts, nextLast: lasts.find((l) => !l.passed) ?? null,
  };
}

// ── 180-day reset validator ─────────────────────────────────────────────────
export interface ReliefValidation { active: boolean; valid: boolean; activeDays: number; buffer: number; message: string; }
export function validateRelief(ctx: WindDownContext, st: WindDownState): ReliefValidation {
  if (!ctx.reliefActive) return { active: false, valid: true, activeDays: 0, buffer: 0, message: "" };
  if (!ctx.primaryActive) return { active: true, valid: true, activeDays: 0, buffer: 0, message: "Single relief leave — no primary leave to reset against." };
  const returnAMI = ctx.reliefEnd + 1; // first month back at work after the relief leave
  const returnDate = new Date(amiYear(returnAMI), amiMonth(returnAMI), 1);
  const primaryStart = new Date(amiYear(ctx.stdStart), amiMonth(ctx.stdStart), 1);
  const activeDays = Math.round((primaryStart.getTime() - returnDate.getTime()) / 86_400_000);
  if (activeDays < 0) return { active: true, valid: false, activeDays, buffer: activeDays - 180, message: "The two leaves overlap — move the primary leave later." };
  const buffer = activeDays - 180;
  return {
    active: true, valid: buffer >= 0, activeDays, buffer,
    message: buffer >= 0
      ? `180-day reset valid: ${activeDays} active days before the ${ctx.stdEnd - ctx.stdStart + 1}-month leave (+${buffer}d buffer).`
      : `Too tight: only ${activeDays} active days before the next leave (${buffer}d short of the 180-day reset).`,
  };
}

// ── Presets ──────────────────────────────────────────────────────────────────
export interface Preset { key: string; label: string; blurb: string; }
export const PRESETS: Preset[] = [
  { key: "baseline", label: "1-leave baseline", blurb: "One 6-month medical leave, a protected team change, clean exit." },
  { key: "maxFlow", label: "Max engaged flow", blurb: "Change teams early to skip a promo season and maximize good work." },
  { key: "split", label: "2-leave relief valve", blurb: "A 3-month winter leave + a 6-month leave, with the 180-day reset checked." },
  { key: "ltd", label: "Extended LTD taper", blurb: "End on a long-term disability taper instead of a hard stop." },
];

export function applyPreset(key: string, exitYear: number): WindDownState {
  const E = Number.isFinite(exitYear) && exitYear > new Date().getFullYear() ? exitYear : new Date().getFullYear() + 3;
  const base: WindDownState = {
    ...DEFAULT_WIND_DOWN, activePreset: key, themes: {},
    managerAMI: AMI(E - 2, 3),       // a new manager in spring of the first wind-down year
    leaveStartAMI: AMI(E - 1, 9),    // 6-month medical leave: Oct (E-1) → Mar (E)
    leaveMonths: 6,
    exitAMI: AMI(E, 3),              // clean exit in April
  };
  switch (key) {
    case "maxFlow": return { ...base, switchAMI: AMI(E - 2, 7) };
    case "split":   return { ...base, switchAMI: AMI(E - 1, 1), reliefStartAMI: AMI(E - 2, 10) };
    case "ltd":     return { ...base, switchAMI: AMI(E - 2, 10), ltd: true };
    case "baseline":
    default:        return { ...base, switchAMI: AMI(E - 2, 10) };
  }
}

// ── Summary export ────────────────────────────────────────────────────────────
export function buildSummary(ctx: WindDownContext, st: WindDownState): string {
  const stats = computeStats(ctx, st);
  const lines: string[] = [
    `WIND-DOWN ENERGY MAP — ${ctx.years[0]}–${ctx.exitYear}`,
    `Team change: ${formatAMI(st.switchAMI)} | Manager transition: ${formatAMI(st.managerAMI)} | Medical leave: ${formatAMI(ctx.stdStart)}${ctx.primaryActive ? ` (${ctx.stdEnd - ctx.stdStart + 1} mo)` : ""} | Relief leave: ${formatAMI(ctx.reliefActive ? ctx.reliefStart : -1)} | Exit: ${formatAMI(ctx.exitAMI)}${ctx.ltd ? " (LTD)" : ""}`,
    `Protected ${stats.pct.protected}% · Engaged flow ${stats.pct.flow}% · Friction ${stats.pct.friction}% · Coast ${stats.pct.coast}%`,
    "",
  ];
  if (st.items?.length) lines.splice(3, 0, `Custom items: ${st.items.map((it) => `${it.label} (${formatAWI(it.startAWI)} → ${formatAWI(it.endAWI)}, ${it.energy})`).join("; ")}`);
  for (const y of ctx.years) {
    lines.push(`=== ${y} ===`);
    for (let m = 0; m < 12; m++) {
      const wk = [1, 2, 3, 4].map((w) => { const d = computeWeek(ctx, st, y, m, w); return `W${w}: ${d.note} [${d.type}]`; }).join(" | ");
      lines.push(`${MONTHS[m]} (${computeTheme(ctx, st, y, m)}): ${wk}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
