// ── Wind-Down → daily brief ───────────────────────────────────────────────────
// Turns the user's saved Wind-Down Studio plan (plus their kids' birthdays) into
// the personal facts the Morning Glide can use: what's on this week, what's
// coming, the next break, the "lasts", and rotating headline metrics. Pure and
// server-safe (no client imports), so the email route can call it directly.

import {
  AMI, AWI, amiYear, amiMonth, awiYear, awiMonth, awiWk, MONTHS, weeksInMonth, weekStartDate, awiOfDate,
  buildContext, computeCell, computeTheme, migrateWindDown, noteTopic,
  type EnergyState, type CellModel,
} from "./model";
import { KID_MILESTONES } from "@/lib/kidMilestones";

// Real calendar weeks (Monday–Sunday) come from the model; re-exported for callers.
export { weekStartDate, awiOfDate };
const monthYear = (w: number) => `${MONTHS[awiMonth(w)]} ${awiYear(w)}`;
const DAY = 86_400_000;

/** Countdowns are in real calendar weeks, never days, so they
 *  always match the grid: "this week", "next week", "in 5 weeks", "in 4 months". */
export function inWeeks(n: number): string {
  if (n <= 0) return "this week";
  if (n === 1) return "next week";
  if (n < 12) return `in ${n} weeks`;
  const mo = Math.round(n / 4.345); // average weeks per month
  return `in ${mo} month${mo === 1 ? "" : "s"}`;
}

export interface BriefChild { name: string; birthDate: string }
export type BriefEventKind = "team" | "manager" | "leave" | "relief" | "exit" | "item" | "promo" | "kid";
export interface BriefEvent { kind: BriefEventKind; label: string; weeksAway: number; when: string }
export interface BriefLast { topic: string; label: string; when: string; weeksAway: number; thisWeek: boolean }
/** One week of the near-term strip. `month` is set on the first week shown of each month. */
export interface BriefWeek { energy: EnergyState | "retired"; month: string | null; current: boolean; label: string; monthName: string; day: number }
/** One month of the road to the exit, coloured by the energy most of its working weeks carry. */
export interface BriefMonth { month: string; year: number; energy: EnergyState }
export interface WindDownBrief {
  thisWeek: { energy: EnergyState; items: string[]; focus: string };
  workingWeeksLeft: number;   // weeks actually at work before the exit (vacations & leave out)
  drainingWeeksLeft: number;  // friction weeks still ahead
  protectedWeeksLeft: number; // leave / vacation / holiday weeks still ahead
  currentBreak: string | null;
  nextBreak: { label: string; weeksAway: number; weeks: number; when: string } | null;
  upcoming: BriefEvent[];     // dated moments within the look-ahead window, soonest first
  lasts: BriefLast[];         // final promo season / review / vest still ahead, soonest first
  kids: { name: string; ageAtExit: number; gradYear: number; summersAfterExit: number }[];
  exit: { when: string; weeksAway: number };
  nextWeeks: BriefWeek[];     // this week + the next 11, for the email's week strip
  road: BriefMonth[];         // this month through the exit month
}

const LAST_LABEL: Record<string, string> = { promo: "promo season", review: "performance review", vest: "RSU vest" };

export function buildWindDownBrief(opts: {
  raw: unknown; exitYear: number; now: Date; children?: BriefChild[] | null; lookAheadDays?: number;
  /** The scenario's "Leave work" month (0–11); the wind-down's exit. */
  exitMonth?: number;
}): WindDownBrief | null {
  const st = migrateWindDown(opts.raw);
  if (!st) return null;
  const { now } = opts;
  const ctx = buildContext(opts.exitYear, st, now.getFullYear(), undefined, opts.exitMonth);
  const layers = st.layers;
  const nowW = awiOfDate(now);
  const exitW = AWI(amiYear(ctx.exitAMI), amiMonth(ctx.exitAMI), weeksInMonth(amiYear(ctx.exitAMI), amiMonth(ctx.exitAMI)));
  const horizon = new Date(now.getTime() + (opts.lookAheadDays ?? 70) * DAY);
  const cellAt = (w: number) => computeCell(ctx, st, layers, awiYear(w), awiMonth(w), awiWk(w));
  const goodLabel = (c: CellModel) => c.markers.find((mk) => mk.energy === "protected")?.label ?? c.markers[0]?.label ?? "Protected time";
  const topicsOf = (c: CellModel) => new Set(c.markers.map((mk) => mk.topic ?? (mk.key === "primary" ? noteTopic(mk.label) : null)).filter(Boolean) as string[]);

  const nowCell = cellAt(nowW);
  const thisWeek = {
    energy: nowCell.base,
    items: [...new Set(nowCell.markers.filter((mk) => mk.energy !== "life").map((mk) => mk.label))],
    focus: computeTheme(ctx, st, awiYear(nowW), awiMonth(nowW)),
  };

  let working = 0, draining = 0, protectedLeft = 0;
  let nextBreak: WindDownBrief["nextBreak"] = null;
  let inBreak = false, prevProtected = false;
  // For each recurring cycle, the final run (season) still ahead: its first and last week.
  const lastBy = new Map<string, { start: number; end: number }>();
  const runStart = new Map<string, number>();
  const upcoming: BriefEvent[] = [];
  let prevTopics = new Set<string>();

  for (let w = nowW; w <= exitW; w++) {
    const c = cellAt(w);
    if (c.retired) continue;
    const isProt = c.base === "protected";
    if (isProt) protectedLeft++; else working++;
    if (c.base === "friction") draining++;

    if (inBreak) { if (isProt && nextBreak) nextBreak.weeks++; else inBreak = false; }
    else if (!nextBreak && w > nowW && isProt && !prevProtected) {
      nextBreak = { label: goodLabel(c), weeksAway: w - nowW, weeks: 1, when: monthYear(w) };
      inBreak = true;
    }
    prevProtected = isProt;

    const topics = topicsOf(c);
    for (const t of topics) {
      if (!LAST_LABEL[t]) continue;
      if (!prevTopics.has(t)) runStart.set(t, w);
      lastBy.set(t, { start: runStart.get(t) ?? w, end: w });
    }
    // The start of a promo season inside the look-ahead window is worth a heads-up.
    if (w > nowW && topics.has("promo") && !prevTopics.has("promo") && weekStartDate(w) <= horizon) {
      upcoming.push({ kind: "promo", label: "Promo season begins", weeksAway: w - nowW, when: monthYear(w) });
    }
    prevTopics = topics;
  }

  // Dated events from the plan's timing, kept if they fall inside the look-ahead window.
  const addAt = (kind: BriefEventKind, label: string, w: number) => {
    const d = weekStartDate(w);
    if (w > nowW && d <= horizon) upcoming.push({ kind, label, weeksAway: w - nowW, when: monthYear(w) });
  };
  if (st.switchAMI >= 0) addAt("team", "Team change", AWI(amiYear(st.switchAMI), amiMonth(st.switchAMI), 1));
  if (st.managerAMI >= 0) addAt("manager", "New manager", AWI(amiYear(st.managerAMI), amiMonth(st.managerAMI), 1));
  if (st.leaveStartAMI >= 0) addAt("leave", `Medical leave begins (${st.leaveMonths} months)`, AWI(amiYear(st.leaveStartAMI), amiMonth(st.leaveStartAMI), 1));
  if (st.reliefStartAMI >= 0) addAt("relief", "Winter relief leave begins", AWI(amiYear(st.reliefStartAMI), amiMonth(st.reliefStartAMI), 1));
  addAt("exit", "Your exit", exitW);
  for (const it of st.items ?? []) addAt("item", it.label || "Your item", Math.min(it.startAWI, it.endAWI));

  // Kids: school milestones + birthdays inside the window, and the long view.
  const exitDate = weekStartDate(exitW);
  const kids: WindDownBrief["kids"] = [];
  for (const child of opts.children ?? []) {
    const b = new Date(child.birthDate);
    if (!child.name || Number.isNaN(b.getTime())) continue;
    const by = b.getUTCFullYear(), bm = b.getUTCMonth(), bd = b.getUTCDate();
    for (const m of KID_MILESTONES) {
      const d = new Date(by + m.age, m.monthFn(bm), 1);
      if (d > now && d <= horizon) upcoming.push({ kind: "kid", label: `${child.name}: ${m.shortLabel.toLowerCase()}`, weeksAway: Math.max(0, awiOfDate(d) - nowW), when: `${MONTHS[d.getMonth()]} ${d.getFullYear()}` });
    }
    for (const y of [now.getFullYear(), now.getFullYear() + 1]) {
      const d = new Date(y, bm, bd);
      if (d > now && d <= horizon) upcoming.push({ kind: "kid", label: `${child.name} turns ${y - by}`, weeksAway: Math.max(0, awiOfDate(d) - nowW), when: `${MONTHS[bm]} ${bd}` });
    }
    const gradYear = by + 18;
    const ageAtExit = exitDate.getFullYear() - by - (exitDate < new Date(exitDate.getFullYear(), bm, bd) ? 1 : 0);
    // Summers (each June) after the exit, up to and including graduation summer.
    const firstSummer = exitDate.getMonth() <= 5 ? exitDate.getFullYear() : exitDate.getFullYear() + 1;
    kids.push({ name: child.name, ageAtExit, gradYear, summersAfterExit: Math.max(0, gradYear - firstSummer + 1) });
  }

  upcoming.sort((a, b) => a.weeksAway - b.weeksAway);
  const lasts = [...lastBy.entries()]
    .map(([topic, r]) => ({ topic, label: LAST_LABEL[topic], when: monthYear(r.start), weeksAway: Math.max(0, r.start - nowW), thisWeek: nowW >= r.start && nowW <= r.end, w: r.start }))
    .sort((a, b) => a.w - b.w)
    .map(({ w, ...l }) => { void w; return l; });

  // Near-term strip: this week and the next 11 (post-exit weeks read as retired).
  const nextWeeks: BriefWeek[] = [];
  for (let w = nowW; w < nowW + 12; w++) {
    const c = cellAt(w);
    const firstOfMonth = w === nowW || awiWk(w) === 1;
    const label = c.markers.find((mk) => mk.energy !== "life" && mk.energy !== "note")?.label ?? c.markers[0]?.label ?? "";
    nextWeeks.push({ energy: c.retired ? "retired" : c.base, month: firstOfMonth ? MONTHS[awiMonth(w)] : null, current: w === nowW, label, monthName: MONTHS[awiMonth(w)], day: weekStartDate(w).getDate() });
  }

  // The road to the exit, month by month: each month takes the energy most of
  // its remaining working weeks carry (ties go to the more demanding one).
  const road: BriefMonth[] = [];
  const RANK: Record<EnergyState, number> = { protected: 0, coast: 1, flow: 2, friction: 3 };
  for (let a = AMI(awiYear(nowW), awiMonth(nowW)); a <= ctx.exitAMI; a++) {
    const y = amiYear(a), m = amiMonth(a);
    const tally: Partial<Record<EnergyState, number>> = {};
    for (let wk = 1; wk <= weeksInMonth(y, m); wk++) {
      const w = AWI(y, m, wk);
      if (w < nowW) continue;
      const c = cellAt(w);
      if (!c.retired) tally[c.base] = (tally[c.base] ?? 0) + 1;
    }
    const entries = Object.entries(tally) as [EnergyState, number][];
    if (!entries.length) continue;
    entries.sort((p, q) => q[1] - p[1] || RANK[q[0]] - RANK[p[0]]);
    road.push({ month: MONTHS[m], year: y, energy: entries[0][0] });
  }

  return {
    thisWeek, workingWeeksLeft: working, drainingWeeksLeft: draining, protectedWeeksLeft: protectedLeft,
    currentBreak: nowCell.base === "protected" && !nowCell.retired ? goodLabel(nowCell) : null,
    nextBreak, upcoming, lasts, kids,
    exit: { when: monthYear(exitW), weeksAway: Math.max(0, exitW - nowW) },
    nextWeeks, road,
  };
}

// ── Rotating headline metrics ─────────────────────────────────────────────────
export interface DigestMetric { key: string; label: string; value: string; unit?: string; note: string }

const plural = (n: number, word: string) => `${word}${n === 1 ? "" : "s"}`;

/** Every headline metric the brief could show today; the caller rotates through
 *  them. Values are short figures (weeks, never days) so they fit a phone. */
export function windDownMetrics(b: WindDownBrief): DigestMetric[] {
  const out: DigestMetric[] = [];
  out.push({ key: "working", label: "Working weeks left", value: String(b.workingWeeksLeft), note: "Vacations and leave already taken out." });
  if (b.drainingWeeksLeft > 0) out.push({ key: "draining", label: "Draining weeks left", value: String(b.drainingWeeksLeft), note: "Promo, calibration and the heavy stretches, ever." });
  if (b.currentBreak) out.push({ key: "break", label: "On a break now", value: "Now", note: b.currentBreak });
  else if (b.nextBreak) out.push({ key: "break", label: `Until ${b.nextBreak.label.toLowerCase()}`, value: String(b.nextBreak.weeksAway), unit: plural(b.nextBreak.weeksAway, "week"), note: `${b.nextBreak.weeks} protected ${plural(b.nextBreak.weeks, "week")}, starting ${b.nextBreak.when}.` });
  if (b.protectedWeeksLeft > 0) out.push({ key: "protected", label: "Protected weeks ahead", value: String(b.protectedWeeksLeft), note: "Leave, vacations and holidays before you exit." });
  const nl = b.lasts[0];
  if (nl) out.push(nl.thisWeek
    ? { key: "last", label: `Your last ${nl.label}`, value: "Now", note: "This is the final one. After this, never again." }
    : { key: "last", label: `Until your last ${nl.label}`, value: String(nl.weeksAway), unit: plural(nl.weeksAway, "week"), note: `${nl.when}. After that, never again.` });
  const ev = b.upcoming.find((e) => e.kind !== "kid" && e.kind !== "exit");
  if (ev) out.push({ key: "event", label: `Until: ${ev.label.toLowerCase()}`, value: String(ev.weeksAway), unit: plural(ev.weeksAway, "week"), note: ev.when });
  out.push({ key: "exit", label: "Weeks to your exit", value: b.exit.weeksAway.toLocaleString(), note: `${b.exit.when}, counting every week, breaks included.` });
  for (const k of b.kids) {
    if (k.summersAfterExit > 0) out.push({ key: `summers-${k.name}`, label: `Summers with ${k.name} after you leave`, value: String(k.summersAfterExit), note: `Before ${k.name} graduates in ${k.gradYear}.` });
  }
  if (b.kids.length) out.push({ key: "kids-at-exit", label: "Kids' ages at your exit", value: b.kids.map((k) => k.ageAtExit).join(" & "), note: b.kids.map((k) => `${k.name} ${k.ageAtExit}`).join(" · ") });
  return out;
}

/** Pick `n` metrics for today, rotating through the pool by day so consecutive
 *  mornings lead with different numbers. */
export function pickMetrics(pool: DigestMetric[], dayOfYear: number, n = 3): DigestMetric[] {
  if (pool.length <= n) return pool;
  const k = ((dayOfYear * n) % pool.length + pool.length) % pool.length;
  return Array.from({ length: n }, (_, i) => pool[(k + i) % pool.length]);
}
