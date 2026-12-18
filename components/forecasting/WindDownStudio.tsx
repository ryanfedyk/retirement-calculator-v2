"use client";
import { useMemo, useState, useEffect, useRef } from "react";
import { RotateCcw, Copy, Check, SlidersHorizontal, X, Plus, Trash2, Bookmark } from "lucide-react";
import { PlansDialog, useActiveScenarioName } from "./WindDownPlans";
import { useFinancialStore } from "@/store/useFinancialStore";
import { useMacroSeasons } from "@/hooks/useMacroSeasons";
import { useLivePrices } from "@/hooks/useLivePrices";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useHorizonProfile } from "@/config/horizonConfig";
import { getLifeEvents } from "@/lib/horizonUtils";
import { runMonteCarlo } from "@/engine/montecarlo";
import type { Season } from "@/lib/seasons";
import { R, SERIF } from "./reclaimTheme";
import {
  ENERGY_META, ENERGY_ORDER, MONTHS, PRESETS, DEFAULT_LAYERS,
  AMI, amiYear, amiMonth, formatAMI, AWI, awiYear, awiMonth, awiWk, awiDay, awiOfDate, weeksInMonth, currentAWI,
  buildContext, computeCell, computeStats, validateRelief, applyPreset, buildSummary, isPristine, isLegacyShape, hasLegacyWeeks, migrateWindDown,
  type EnergyState, type MarkerEnergy, type Marker, type WindDownState, type WindDownLayers, type WindDownStats, type CustomItem,
} from "@/lib/windDown/model";

const LIFE_COLOR = R.plum;
/** Neutral ground for weeks already behind you, a step quieter than the card. */
const PAST_BG = `color-mix(in oklab, ${R.ground} 65%, ${R.card})`;
const uid = () => (globalThis.crypto?.randomUUID?.() ?? `id${Date.now()}${Math.floor(Math.random() * 1e4)}`);
const seasonForYear = (seasons: Season[], year: number) => seasons.find((s) => year >= s.startYear && year < s.endYear);
const clampToYears = (ami: number, years: number[]) => AMI(Math.min(Math.max(amiYear(ami), years[0]), years[years.length - 1]), amiMonth(ami));
function defaultAMI(kind: "switch" | "manager" | "leave" | "relief", exitYear: number, years: number[]): number {
  const E = exitYear;
  const raw = kind === "switch" ? AMI(E - 2, 10) : kind === "manager" ? AMI(E - 2, 3) : kind === "leave" ? AMI(E - 1, 9) : AMI(E - 2, 10);
  return clampToYears(raw, years);
}
function markerColors(energy: MarkerEnergy) {
  if (energy === "note") return { tint: R.card, border: R.line, ink: R.ink, mark: R.inkFaint };
  if (energy === "life") return { tint: `color-mix(in oklab, ${LIFE_COLOR} 13%, ${R.card})`, border: `color-mix(in oklab, ${LIFE_COLOR} 34%, ${R.line})`, ink: LIFE_COLOR, mark: LIFE_COLOR };
  const e = ENERGY_META[energy];
  return { tint: e.tint, border: e.border, ink: e.ink, mark: e.mark };
}

type DialogState = { mode: "create" | "edit"; id?: string; label: string; energy: EnergyState | null; startAWI: number; endAWI: number };
/** One-tap name suggestions in the Add dialog. They only fill the name; the grade stays the user's call. */
const ITEM_SUGGESTIONS = ["Work travel", "Solo childcare", "Offsite", "Deadline", "Launch", "Family trip", "Day off", "Conference"];

export default function WindDownStudio() {
  const config        = useFinancialStore((s) => s.config);
  const snapshot      = useFinancialStore((s) => s.snapshot);
  const st            = useFinancialStore((s) => s.windDown);
  const setWindDown   = useFinancialStore((s) => s.setWindDown);
  const resetWindDown = useFinancialStore((s) => s.resetWindDown);

  const { seasons } = useMacroSeasons();
  const { livePrices } = useLivePrices();
  const { children } = useHorizonProfile();
  const isMobile = useIsMobile(820);

  const nowYear  = new Date().getFullYear();
  const nowAWI   = useMemo(() => currentAWI(), []);
  const exitYear = config.career_path.exit_year;
  // The wind-down ends on this scenario's "Leave work" date.
  const exitMonth = config.career_path.exit_month ?? 0;
  const updateCareerPath = useFinancialStore((s) => s.updateCareerPath);
  const ctx    = useMemo(() => buildContext(exitYear, st, nowYear, nowAWI, exitMonth), [exitYear, st, nowYear, nowAWI, exitMonth]);
  const layers: WindDownLayers = st.layers ?? DEFAULT_LAYERS;
  const items: CustomItem[] = st.items ?? [];
  const stats  = useMemo(() => computeStats(ctx, st, layers), [ctx, st, layers]);
  const relief = useMemo(() => validateRelief(ctx, st), [ctx, st]);

  // Family life events (kids' birthdays + school transitions) by cell.
  const lifeByCell = useMemo(() => {
    const map: Record<string, Marker[]> = {};
    const kids = children ?? [];
    if (!kids.length) return map;
    const ret = new Date(ctx.exitYear, 11, 31);
    // Each marker lands on the real week that holds its date.
    const put = (d: Date, mk: Marker) => { const w = awiOfDate(d); const k = `${awiYear(w)}-${awiMonth(w)}-${awiWk(w)}`; (map[k] ??= []).push(mk); };
    for (const ev of getLifeEvents(ret, kids)) {
      if (ev.year < ctx.years[0] || ev.year > ctx.exitYear) continue;
      put(new Date(ev.year, ev.month, 1), { key: `life-${ev.childName}-${ev.shortLabel}-${ev.year}`, label: `${ev.childName}: ${ev.shortLabel}`, icon: ev.icon, energy: "life" });
    }
    for (const child of kids) {
      const b = new Date(child.birthDate); const by = b.getUTCFullYear(); const bm = b.getUTCMonth(); const bd = b.getUTCDate();
      for (const y of ctx.years) { const age = y - by; if (age > 0) put(new Date(y, bm, bd), { key: `bday-${child.name}-${y}`, label: `${child.name} turns ${age}`, icon: "🎂", energy: "life" }); }
    }
    return map;
  }, [children, ctx.years, ctx.exitYear]);
  const hasLife = Object.keys(lifeByCell).length > 0;

  // Live Monte-Carlo confidence (read-only).
  const liveGoogPrice = (livePrices["GOOG"] ?? livePrices["GOOGL"])?.price ?? 0;
  const enrichedSnapshot = useMemo(() => ({
    ...snapshot,
    other_investments: (snapshot.other_investments ?? []).map((inv) => {
      const info = livePrices[inv.symbol.toUpperCase()];
      return info ? { ...inv, current_price: info.price } : inv;
    }),
  }), [snapshot, livePrices]);
  const [deferHeavy, setDeferHeavy] = useState(false);
  useEffect(() => { const id = requestAnimationFrame(() => requestAnimationFrame(() => setDeferHeavy(true))); return () => cancelAnimationFrame(id); }, []);
  const mcPct = useMemo(() => {
    if (!deferHeavy) return null;
    try { return Math.round(runMonteCarlo(enrichedSnapshot, config, liveGoogPrice, { runs: 300 }).successRate * 100); } catch { return null; }
  }, [deferHeavy, enrichedSnapshot, config, liveGoogPrice]);

  const [copied, setCopied] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const scenarioName = useActiveScenarioName();
  const [dialog, setDialog] = useState<DialogState | null>(null);

  // Seed the baseline scenario once on a fresh/legacy state so the map is never empty.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    if (isPristine(st) || isLegacyShape(st as WindDownState & Record<string, unknown>)) setWindDown(applyPreset("baseline", exitYear));
    // Items saved before real calendar weeks move onto the matching real week once.
    else if (hasLegacyWeeks(st)) { const m = migrateWindDown(st); if (m) setWindDown(m); }
  }, [st, exitYear, setWindDown]);

  // On load, if "today" sits off-screen in a horizontally-scrolled year grid
  // (common on mobile), nudge that grid so the current week is in view. Only
  // scrolls the one grid that overflows, and never moves the page vertically.
  const nowCellRef = useRef<HTMLTableCellElement | null>(null);
  const didAutoScroll = useRef(false);
  useEffect(() => {
    if (didAutoScroll.current) return;
    const el = nowCellRef.current;
    const scroller = el?.closest("[data-wd-scroll]") as HTMLElement | null;
    if (!el || !scroller) return;
    const id = requestAnimationFrame(() => {
      if (scroller.scrollWidth > scroller.clientWidth) {
        const delta = (el.getBoundingClientRect().left - scroller.getBoundingClientRect().left)
          - (scroller.clientWidth - el.clientWidth) / 2;
        scroller.scrollLeft += delta;
      }
      didAutoScroll.current = true;
    });
    return () => cancelAnimationFrame(id);
  }, [ctx, stats]);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const patch = (p: Partial<WindDownState>) => setWindDown({ ...st, ...p, activePreset: "custom" });
  const setPreset = (key: string) => setWindDown({ ...applyPreset(key, exitYear), layers, items });  // keep layers + custom items
  const setLayer = (k: keyof WindDownLayers, on: boolean) => setWindDown({ ...st, layers: { ...layers, [k]: on } });
  const resetEdits = () => setWindDown({ ...st, items: [], themes: {} });

  const updateItem = (id: string, p: Partial<CustomItem>) => setWindDown({ ...st, items: items.map((it) => (it.id === id ? { ...it, ...p } : it)), activePreset: "custom" });
  const deleteItem = (id: string) => setWindDown({ ...st, items: items.filter((it) => it.id !== id), activePreset: "custom" });
  const copySummary = async () => { try { await navigator.clipboard.writeText(buildSummary(ctx, st)); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* blocked */ } };

  // ── Dialog (create / edit an item) ─────────────────────────────────────────
  const openCreate = (y: number, m: number, wk: number, seed?: { label: string; energy: EnergyState | null }) => {
    const awi = AWI(y, m, wk);
    setDialog({ mode: "create", label: seed?.label ?? "", energy: seed ? seed.energy : null, startAWI: awi, endAWI: awi });
  };
  // The global Add button starts on this week (or the first week shown, if today is outside the grid).
  const openCreateNow = () => {
    const lastY = ctx.years[ctx.years.length - 1];
    const first = AWI(ctx.years[0], 0, 1), last = AWI(lastY, 11, weeksInMonth(lastY, 11));
    const awi = Math.min(Math.max(ctx.nowAWI, first), last);
    openCreate(awiYear(awi), awiMonth(awi), awiWk(awi));
  };
  const openEdit = (it: CustomItem) => setDialog({ mode: "edit", id: it.id, label: it.label, energy: it.energy, startAWI: it.startAWI, endAWI: it.endAWI });
  const saveDialog = (d: DialogState) => {
    const lo = Math.min(d.startAWI, d.endAWI), hi = Math.max(d.startAWI, d.endAWI);
    const label = d.label.trim() || "Untitled";
    if (d.mode === "edit" && d.id) updateItem(d.id, { label, energy: d.energy, startAWI: lo, endAWI: hi });
    else setWindDown({ ...st, items: [...items, { id: uid(), label, energy: d.energy, startAWI: lo, endAWI: hi }], activePreset: "custom" });
    setDialog(null);
  };
  const deleteFromDialog = (d: DialogState) => { if (d.id) deleteItem(d.id); setDialog(null); };

  const LAYER_DEFS: { key: keyof WindDownLayers; label: string; color: string; disabled?: boolean }[] = [
    { key: "life", label: "Life events", color: LIFE_COLOR, disabled: !hasLife },
    { key: "promo", label: "Promo", color: ENERGY_META.friction.mark },
    { key: "reviews", label: "Reviews", color: ENERGY_META.friction.mark },
    { key: "vests", label: "Vests", color: ENERGY_META.flow.mark },
  ];

  return (
    <div style={{ color: R.ink }}>
      {/* ── Top cards: weeks done + the energy split + plan confidence. A row of
            cards that scrolls sideways on phones instead of stacking into a grid. ── */}
      <div className={isMobile ? "wd-noscroll" : undefined} style={isMobile
        ? { display: "flex", gap: 10, overflowX: "auto", scrollSnapType: "x mandatory", marginBottom: 14, paddingBottom: 2 }
        : { display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 10, marginBottom: 14 }}>
        <ProgressCard done={stats.finished} ahead={stats.total} mobile={isMobile} />
        <Kpi meta={ENERGY_META.protected} value={stats.counts.protected} pct={stats.pct.protected} sub="Leave, vacations & freedom" mobile={isMobile} />
        <Kpi meta={ENERGY_META.flow} value={stats.counts.flow} pct={stats.pct.flow} sub="The good hard work" mobile={isMobile} />
        <Kpi meta={ENERGY_META.friction} value={stats.counts.friction} pct={stats.pct.friction} sub="The draining work" mobile={isMobile} />
        <div style={{ ...cardStyle, padding: "12px 14px", ...topCardSize(isMobile) }}>
          <div style={labelStyle}>Plan confidence</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
            <span style={{ fontFamily: SERIF, fontSize: 26, fontWeight: 500, color: R.accentInk, fontVariantNumeric: "tabular-nums" }}>{mcPct == null ? "—" : `${mcPct}%`}</span>
            <span style={{ fontSize: 11, color: R.inkSoft }}>MC success</span>
          </div>
          <div style={{ fontSize: 11, color: R.inkFaint, marginTop: 5, lineHeight: 1.4 }}>Your live plan — unchanged by this map</div>
        </div>
      </div>

      {/* ── Quick-bar: layer toggles + Customize (single row; pills scroll on mobile) ── */}
      <div style={{ ...cardStyle, position: "relative", padding: "9px 12px", marginBottom: 14, display: "flex", alignItems: "center", gap: 10, flexWrap: "nowrap" }}>
        {!isMobile && <span style={{ ...labelStyle, flexShrink: 0 }}>Layers</span>}
        <div className="wd-noscroll" style={{ display: "flex", gap: 6, flexWrap: "nowrap", flex: 1, minWidth: 0, overflowX: "auto" }}>
          {LAYER_DEFS.map((l) => {
            const on = !!layers[l.key] && !l.disabled;
            return (
              <button key={l.key} onClick={() => !l.disabled && setLayer(l.key, !layers[l.key])} disabled={l.disabled}
                title={l.disabled ? "No kids' milestones in this window" : undefined}
                style={{
                  flexShrink: 0, whiteSpace: "nowrap", cursor: l.disabled ? "not-allowed" : "pointer",
                  fontSize: 12, fontWeight: 600, padding: "5px 11px", borderRadius: 999,
                  border: `1px solid ${on ? l.color : R.line}`, background: on ? `color-mix(in oklab, ${l.color} 14%, ${R.card})` : R.card,
                  color: on ? markerColors(l.key === "vests" ? "flow" : l.key === "life" ? "life" : "friction").ink : R.inkFaint, opacity: l.disabled ? 0.5 : 1,
                }}>
                {l.label}
              </button>
            );
          })}
        </div>
        {!isMobile && (
          <button onClick={openCreateNow} title="Add an item or note" aria-label="Add an item or note" style={{
            flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 12.5, fontWeight: 700, padding: "7px 12px", borderRadius: 10,
            border: `1px solid ${R.line}`, background: R.card2, color: R.ink,
          }}>
            <Plus size={14} />Add
          </button>
        )}
        <button onClick={() => setPlansOpen(true)} aria-label="Scenarios" title={`Showing "${scenarioName}" · switch, make a variation, or compare`} style={{
          flexShrink: 0, position: "relative", display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 12.5, fontWeight: 700, padding: "7px 12px", borderRadius: 10,
          border: `1px solid ${R.line}`, background: R.card2, color: R.ink, maxWidth: isMobile ? undefined : 220,
        }}>
          <Bookmark size={14} />
          {!isMobile && <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{scenarioName}</span>}
        </button>
        <button onClick={() => setSettingsOpen((v) => !v)} style={{
          flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 7, cursor: "pointer", fontSize: 12.5, fontWeight: 700, padding: "7px 13px", borderRadius: 10,
          border: `1px solid ${R.accent}`, background: settingsOpen ? R.accent : `color-mix(in oklab, ${R.accent} 12%, ${R.card})`, color: settingsOpen ? "#fff" : R.accentInk,
        }}>
          <SlidersHorizontal size={14} />{!isMobile && " Customize"}
        </button>
      </div>

      {/* ── Settings panel (pushes the grid) + grid ── */}
      <div style={{ display: "flex", gap: 14, alignItems: "flex-start", flexWrap: "wrap" }}>
        {settingsOpen && (
          <aside style={{ ...cardStyle, flex: isMobile ? "1 1 100%" : "0 0 346px", maxWidth: isMobile ? "100%" : 360, alignSelf: "stretch", padding: 16, position: isMobile ? "static" : "sticky", top: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
              <span style={{ fontFamily: SERIF, fontSize: 18, fontWeight: 600 }}>Customize</span>
              <button onClick={() => setSettingsOpen(false)} aria-label="Close settings" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 30, height: 30, borderRadius: 9, border: `1px solid ${R.line}`, background: R.card2, color: R.inkSoft, cursor: "pointer" }}><X size={15} /></button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <div style={{ ...labelStyle, marginBottom: 7 }}>Scenarios</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {PRESETS.map((p) => {
                    const active = st.activePreset === p.key;
                    return (
                      <button key={p.key} onClick={() => setPreset(p.key)} title={p.blurb} style={{
                        textAlign: "left", cursor: "pointer", padding: "9px 11px", borderRadius: 10,
                        border: `1px solid ${active ? R.accent : R.line}`, background: active ? `color-mix(in oklab, ${R.accent} 12%, ${R.card})` : R.card,
                        color: active ? R.accentInk : R.ink, fontSize: 12.5, fontWeight: active ? 600 : 500, lineHeight: 1.3,
                      }}>{p.label}<span style={{ display: "block", fontSize: 11, color: R.inkFaint, fontWeight: 400, marginTop: 2 }}>{p.blurb}</span></button>
                    );
                  })}
                </div>
              </div>

              {/* Custom items */}
              <div style={{ borderTop: `1px solid ${R.lineSoft}`, paddingTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={labelStyle}>Your items</span>
                  <button onClick={() => openCreate(ctx.years[0], 0, 1)} style={{ ...smallBtn(R), padding: "4px 9px" }}><Plus size={13} />Add item</button>
                </div>
                {items.length === 0 && <Help>Add anything that lands on a week: work travel, solo childcare, a deadline, a trip. Give it an energy grade to colour the week, or leave it as a note. You can also hover any week in the grid and click +.</Help>}
                {items.map((it) => <ItemEditor key={it.id} item={it} years={ctx.years} onChange={(p) => updateItem(it.id, p)} onDelete={() => deleteItem(it.id)} />)}
              </div>

              {/* Event timing */}
              <div style={{ borderTop: `1px solid ${R.lineSoft}`, paddingTop: 14, display: "flex", flexDirection: "column", gap: 13 }}>
                <div style={labelStyle}>Event timing</div>
                <EventRow label="Role change (manager → IC)" color={ENERGY_META.flow.mark} enabled={st.switchAMI >= 0} ami={st.switchAMI} years={ctx.years}
                  onToggle={(on) => patch({ switchAMI: on ? defaultAMI("switch", ctx.exitYear, ctx.years) : -1 })} onChange={(a) => patch({ switchAMI: a })}
                  help="Step out of management into an individual-contributor role: a ~5-month engaged-flow window (1mo prep + the switch + a 3-month ramp). From the switch on, the promo cycles and annual reviews drop away." />
                <EventRow label="Manager transition" color={ENERGY_META.coast.mark} enabled={st.managerAMI >= 0} ami={st.managerAMI} years={ctx.years}
                  onToggle={(on) => patch({ managerAMI: on ? defaultAMI("manager", ctx.exitYear, ctx.years) : -1 })} onChange={(a) => patch({ managerAMI: a })}
                  help="A ~2-month low-friction ramp under a new manager." />
                <EventRow label="Medical leave" color={ENERGY_META.protected.mark} enabled={ctx.primaryActive} ami={st.leaveStartAMI} years={ctx.years}
                  onToggle={(on) => patch({ leaveStartAMI: on ? defaultAMI("leave", ctx.exitYear, ctx.years) : -1 })} onChange={(a) => patch({ leaveStartAMI: a })}
                  extra={ctx.primaryActive && (
                    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: R.inkSoft }}>Duration
                      <Select value={String(st.leaveMonths)} onChange={(v) => patch({ leaveMonths: parseInt(v, 10) })} options={[{ value: "3", label: "3 months" }, { value: "6", label: "6 months" }, { value: "9", label: "9 months" }]} />
                    </label>
                  )} />
                <EventRow label="Winter relief leave" color={ENERGY_META.protected.mark} enabled={ctx.reliefActive} ami={st.reliefStartAMI} years={ctx.years}
                  onToggle={(on) => patch({ reliefStartAMI: on ? defaultAMI("relief", ctx.exitYear, ctx.years) : -1 })} onChange={(a) => patch({ reliefStartAMI: a })} help="A 3-month short-term-disability leave." />
                {relief.active && (
                  <div style={{ padding: "7px 9px", borderRadius: 9, fontSize: 11, lineHeight: 1.4, marginTop: -4,
                    background: relief.valid ? ENERGY_META.protected.tint : ENERGY_META.friction.tint,
                    border: `1px solid ${relief.valid ? ENERGY_META.protected.border : ENERGY_META.friction.border}`,
                    color: relief.valid ? ENERGY_META.protected.ink : ENERGY_META.friction.ink }}>{relief.message}</div>
                )}
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: R.ink }} />Exit / transition</span>
                    <span style={{ fontSize: 11, fontWeight: 600, color: R.ink, fontVariantNumeric: "tabular-nums" }}>{formatAMI(ctx.exitAMI)}</span>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <Select value={String(amiMonth(ctx.exitAMI))} onChange={(v) => updateCareerPath({ exit_month: parseInt(v, 10) })} options={MONTHS.map((mo, i) => ({ value: String(i), label: mo }))} />
                    <span style={{ fontSize: 12, color: R.inkSoft, fontVariantNumeric: "tabular-nums" }}>{ctx.exitYear}</span>
                  </div>
                  <Help>This is the scenario&apos;s Leave work date, so changing it here also changes the financial projection.</Help>
                  <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11.5, color: R.inkSoft, cursor: "pointer" }}>
                    <input type="checkbox" checked={st.ltd} onChange={(e) => patch({ ltd: e.target.checked })} style={{ width: 14, height: 14, accentColor: R.accent }} />End on an LTD taper (65%) instead of a hard stop
                  </label>
                </div>
              </div>

              {/* Layers */}
              <div style={{ borderTop: `1px solid ${R.lineSoft}`, paddingTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={labelStyle}>Layers</div>
                {LAYER_DEFS.map((l) => (
                  <label key={l.key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, cursor: l.disabled ? "default" : "pointer", opacity: l.disabled ? 0.5 : 1 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: l.color }} />{l.key === "life" ? "Personal life events" : l.label}</span>
                    <input type="checkbox" checked={!!layers[l.key] && !l.disabled} disabled={l.disabled} onChange={(e) => setLayer(l.key, e.target.checked)} style={{ width: 15, height: 15, accentColor: l.color }} />
                  </label>
                ))}
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", borderTop: `1px solid ${R.lineSoft}`, paddingTop: 14 }}>
                <button onClick={copySummary} style={smallBtn(R)}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? "Copied" : "Copy summary"}</button>
                <button onClick={resetEdits} style={smallBtn(R)}><RotateCcw size={13} />Reset edits</button>
              </div>
              <button onClick={() => { if (confirm("Reset the whole studio to the baseline scenario?")) resetWindDown(); }} style={{ ...smallBtn(R), justifyContent: "flex-start", border: "none", background: "transparent", color: R.inkFaint, padding: "0 2px", fontSize: 11 }}>Reset everything to baseline</button>

              <div style={{ borderTop: `1px solid ${R.lineSoft}`, paddingTop: 14, display: "flex", flexDirection: "column", gap: 7 }}>
                <div style={labelStyle}>Energy states</div>
                {ENERGY_ORDER.map((k) => {
                  const e = ENERGY_META[k];
                  return (
                    <div key={k} style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 11.5, color: R.inkSoft }}>
                      <span style={{ width: 13, height: 13, borderRadius: 4, marginTop: 1, background: e.tint, border: `1.5px solid ${e.mark}`, flexShrink: 0 }} />
                      <span><strong style={{ color: R.ink }}>{e.label}:</strong> {e.desc}</span>
                    </div>
                  );
                })}
                <div style={{ fontSize: 10.5, color: R.inkFaint, lineHeight: 1.45, marginTop: 2 }}>A week box takes the colour of its most severe item. Click any line to edit it in a dialog, or hit <strong>+</strong> on a week to add one.</div>
              </div>
            </div>
          </aside>
        )}

        {/* Grid */}
        <section style={{ flex: "1 1 460px", minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>
          {ctx.years.map((year) => {
            const ys = seasonForYear(seasons, year);
            const yStats = computeStats(ctx, st, layers, year);
            return (
              <div key={year} style={{ ...cardStyle, overflow: "hidden", padding: 0 }}>
                <div style={{ padding: "11px 14px", background: R.ground2, borderBottom: `1px solid ${R.line}`, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: isMobile ? "nowrap" : "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <span style={{ fontFamily: SERIF, fontSize: 19, fontWeight: 600, flexShrink: 0 }}>{year}</span>
                    {ys && <span style={{ fontSize: 11.5, color: ys.color, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{ys.name}</span>}
                  </div>
                  {/* On phones: just the coloured dot + count, so the header stays on one line. */}
                  <YearTally stats={yStats} compact={isMobile} />
                </div>
                <div data-wd-scroll style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", minWidth: 1020, borderCollapse: "collapse", tableLayout: "fixed" }}>
                    <colgroup><col style={{ width: 58 }} />{MONTHS.map((_, i) => <col key={i} />)}</colgroup>
                    <thead>
                      <tr style={{ background: R.ground, borderBottom: `1px solid ${R.line}` }}>
                        <th style={thMonth(R)}>Month</th>
                        {MONTHS.map((mo) => <th key={mo} style={thCol(R)}>{mo}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {[1, 2, 3, 4, 5].map((wk) => (
                        <tr key={wk} style={{ borderBottom: wk < 5 ? `1px solid ${R.lineSoft}` : "none" }}>
                          <td style={tdLabel(R)}>Wk {wk}</td>
                          {MONTHS.map((_, m) => {
                            // Real calendar weeks: a month has 4 or 5 (one per Monday),
                            // so the 5th row is blank in 4-week months.
                            if (wk > weeksInMonth(year, m)) return <td key={m} aria-hidden style={{ padding: 0, background: R.ground, borderRight: `1px solid ${R.lineSoft}` }} />;
                            const extra = layers.life ? (lifeByCell[`${year}-${m}-${wk}`] ?? []) : [];
                            const cell = computeCell(ctx, st, layers, year, m, wk, extra);
                            const bc = markerColors(cell.base);
                            return (
                              <td key={m} ref={cell.current ? nowCellRef : undefined} style={{
                                padding: 0, borderRight: `1px solid ${R.lineSoft}`, verticalAlign: "top",
                                // Past weeks drop their colour for a neutral ground; a thin muted
                                // edge in the week's energy colour keeps a hint of what it was.
                                background: cell.finished ? PAST_BG : bc.tint,
                                boxShadow: cell.finished ? `inset 2px 0 0 color-mix(in oklab, ${bc.mark} 30%, transparent)` : undefined,
                              }}>
                                <div className="wd-cell" style={{
                                  position: "relative", minHeight: 44, padding: "4px 6px 6px",
                                  opacity: cell.retired ? 0.72 : cell.finished ? 0.55 : 1,
                                  filter: cell.finished ? "grayscale(1)" : undefined,
                                  boxShadow: cell.current ? `inset 0 0 0 2px ${R.accent}` : undefined,
                                  display: "flex", flexDirection: "column", gap: 2,
                                }}>
                                  {/* The week's start date (its Monday), at the top of the box. */}
                                  <span style={{ display: "flex", alignItems: "center", gap: 5, paddingRight: 16, lineHeight: 1.2 }}>
                                    <span title={`Week of ${MONTHS[m]} ${awiDay(AWI(year, m, wk))}`} style={{ fontSize: 9.5, fontWeight: 600, color: cell.current ? R.accentInk : R.inkFaint, fontVariantNumeric: "tabular-nums" }}>{awiDay(AWI(year, m, wk))}</span>
                                    {cell.current && <span title="This week" style={{ fontSize: 8, fontWeight: 800, letterSpacing: "0.05em", color: "#fff", background: R.accent, padding: "1px 5px", borderRadius: 999, lineHeight: 1.3 }}>TODAY</span>}
                                  </span>
                                  {/* A week already behind you is crossed out corner to corner. */}
                                  {cell.finished && (
                                    <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 1 }}>
                                      <line x1="0" y1="0" x2="100" y2="100" stroke={R.inkFaint} strokeWidth="1" strokeOpacity="0.7" vectorEffect="non-scaling-stroke" />
                                      <line x1="100" y1="0" x2="0" y2="100" stroke={R.inkFaint} strokeWidth="1" strokeOpacity="0.7" vectorEffect="non-scaling-stroke" />
                                    </svg>
                                  )}
                                  <button className="wd-add" title="Add an item to this week" aria-label="Add an item to this week" onClick={() => openCreate(year, m, wk)}
                                    style={{ position: "absolute", top: 2, right: 2, display: "inline-flex", alignItems: "center", justifyContent: "center", width: 14, height: 14, borderRadius: 4, border: `1px solid ${R.line}`, background: R.card2, color: R.inkSoft, cursor: "pointer", padding: 0, zIndex: 1 }}><Plus size={10} /></button>
                                  {cell.markers.map((mk, i) => {
                                    if (mk.itemId) {
                                      const it = items.find((x) => x.id === mk.itemId);
                                      return <Line key={mk.key} mk={mk} inset={false} onClick={it ? () => openEdit(it) : undefined} />;
                                    }
                                    if (mk.key === "primary") return <Line key={mk.key} mk={mk} inset={false} onClick={() => openCreate(year, m, wk, { label: mk.label, energy: mk.energy as EnergyState })} />;
                                    return <Line key={mk.key} mk={mk} inset={false} />;
                                  })}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </section>
      </div>

      {plansOpen && <PlansDialog onClose={() => setPlansOpen(false)} snapshot={enrichedSnapshot} liveGoogPrice={liveGoogPrice} />}
      {dialog && (
        <ItemDialog value={dialog} years={ctx.years}
          onChange={(p) => setDialog((d) => (d ? { ...d, ...p } : d))}
          onSave={() => saveDialog(dialog)} onDelete={() => deleteFromDialog(dialog)} onCancel={() => setDialog(null)} />
      )}

      {/* On phones, Add is a floating button so it never crowds the layer pills. */}
      {isMobile && !dialog && !plansOpen && (
        <button onClick={openCreateNow} aria-label="Add an item or note" title="Add an item or note" style={{
          position: "fixed", right: 18, bottom: "calc(18px + env(safe-area-inset-bottom, 0px))", zIndex: 50,
          width: 52, height: 52, borderRadius: 999, border: "none", background: R.accent, color: "#fff", cursor: "pointer",
          display: "inline-flex", alignItems: "center", justifyContent: "center", boxShadow: "0 8px 22px -6px rgba(20,40,32,0.45)",
        }}><Plus size={22} /></button>
      )}

      <style>{`.wd-spin{animation:wd-spin 1s linear infinite}@keyframes wd-spin{to{transform:rotate(360deg)}}
        .wd-noscroll{scrollbar-width:none}.wd-noscroll::-webkit-scrollbar{display:none}
        .wd-add{opacity:0;transition:opacity 0.12s}.wd-cell:hover .wd-add,.wd-add:focus-visible{opacity:1}
        .wd-line-i{transition:background 0.12s;border-radius:3px}.wd-line-i:hover{background:color-mix(in oklab, ${R.ink} 7%, transparent)}
        .wd-line-i:focus-visible{outline:none;box-shadow:0 0 0 2px color-mix(in oklab, ${R.accent} 55%, transparent)}
        [data-wd-edit]:hover{background:${R.card2}!important}
        [data-wd-edit]:focus{outline:none;background:${R.card2}!important;box-shadow:0 0 0 2px color-mix(in oklab, ${R.accent} 45%, transparent)}`}</style>
    </div>
  );
}

// ── Building blocks ────────────────────────────────────────────────────────────
const cardStyle: React.CSSProperties = { background: R.card, border: `1px solid ${R.line}`, borderRadius: 16 };
const labelStyle: React.CSSProperties = { fontSize: 10.5, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: R.inkFaint };

/** A week by month + week number, clamped to the weeks that month actually has. */
const weekAt = (y: number, m: number, wk: number) => AWI(y, m, Math.min(wk, weeksInMonth(y, m)));
/** The real weeks of the month an index sits in, labelled by their Monday's day ("7", "14"…). */
const weekOpts = (awi: number) => {
  const y = awiYear(awi), m = awiMonth(awi);
  return Array.from({ length: weeksInMonth(y, m) }, (_, i) => ({ value: String(i + 1), label: String(awiDay(AWI(y, m, i + 1))) }));
};

function ItemEditor({ item, years, onChange, onDelete }: { item: CustomItem; years: number[]; onChange: (p: Partial<CustomItem>) => void; onDelete: () => void }) {
  const monthOpts = MONTHS.map((mo, i) => ({ value: String(i), label: mo }));
  const yearOpts = years.map((y) => ({ value: String(y), label: String(y) }));

  const energyOpts = [{ value: "", label: "No grade" }, ...ENERGY_ORDER.map((k) => ({ value: k, label: ENERGY_META[k].short }))];
  const Edge = ({ awi, set }: { awi: number; set: (awi: number) => void }) => (
    <div style={{ display: "flex", gap: 4 }}>
      <Select value={String(awiMonth(awi))} onChange={(v) => set(weekAt(awiYear(awi), parseInt(v, 10), awiWk(awi)))} options={monthOpts} />
      <Select value={String(awiWk(awi))} onChange={(v) => set(AWI(awiYear(awi), awiMonth(awi), parseInt(v, 10)))} options={weekOpts(awi)} />
      <Select value={String(awiYear(awi))} onChange={(v) => set(weekAt(parseInt(v, 10), awiMonth(awi), awiWk(awi)))} options={yearOpts} />
    </div>
  );
  const c = markerColors(item.energy ?? "note");
  return (
    <div style={{ border: `1px solid ${R.line}`, borderLeft: `3px solid ${c.mark}`, borderRadius: 10, padding: "9px 10px", display: "flex", flexDirection: "column", gap: 7 }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input value={item.label} onChange={(e) => onChange({ label: e.target.value })} placeholder="Item name" style={{ flex: 1, minWidth: 0, padding: "6px 8px", borderRadius: 8, border: `1px solid ${R.line}`, background: R.card2, color: R.ink, fontSize: 12, fontFamily: "inherit" }} />
        <button onClick={onDelete} aria-label="Delete item" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 8, border: `1px solid ${R.line}`, background: R.card2, color: R.clay, cursor: "pointer", flexShrink: 0 }}><Trash2 size={13} /></button>
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <span style={{ fontSize: 10.5, color: R.inkFaint, width: 30 }}>Grade</span>
        <Select value={item.energy ?? ""} onChange={(v) => onChange({ energy: v ? (v as EnergyState) : null })} options={energyOpts} />
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}><span style={{ fontSize: 10.5, color: R.inkFaint, width: 30 }}>From</span><Edge awi={item.startAWI} set={(a) => onChange({ startAWI: a })} /></div>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}><span style={{ fontSize: 10.5, color: R.inkFaint, width: 30 }}>To</span><Edge awi={item.endAWI} set={(a) => onChange({ endAWI: a })} /></div>
    </div>
  );
}

// One plain text line per week item — the auto baseline note, your own items,
// and the layer/life markers all read as text. The line is coloured by its
// grade; the cell is tinted by its most severe grade. Editable lines (the
// baseline note and your items) are clickable and open the dialog. Text wraps
// so the whole line is always visible.
function Line({ mk, inset, onClick }: { mk: Marker; inset?: boolean; onClick?: () => void }) {
  const c = markerColors(mk.energy);
  const interactive = !!onClick;
  return (
    <span className={interactive ? "wd-line wd-line-i" : "wd-line"}
      role={interactive ? "button" : undefined} tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? `Edit ${mk.label}` : mk.label} title={interactive ? `${mk.label} — click to edit` : mk.label}
      onClick={onClick}
      onKeyDown={interactive ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick?.(); } } : undefined}
      style={{ display: "block", fontSize: 11, fontWeight: mk.milestone ? 700 : mk.energy === "note" ? 600 : 500, lineHeight: 1.25, color: c.ink, cursor: interactive ? "pointer" : "default", overflowWrap: "anywhere", paddingRight: inset ? 15 : 0 }}>
      {mk.label}
    </span>
  );
}

// Create / edit dialog for a single item: name, grade, and from/to timing.
function ItemDialog({ value, years, onChange, onSave, onDelete, onCancel }: {
  value: DialogState; years: number[]; onChange: (p: Partial<DialogState>) => void;
  onSave: () => void; onDelete: () => void; onCancel: () => void;
}) {
  const monthOpts = MONTHS.map((mo, i) => ({ value: String(i), label: mo }));
  const yearOpts = years.map((y) => ({ value: String(y), label: String(y) }));

  const Edge = ({ awi, set, label }: { awi: number; set: (awi: number) => void; label: string }) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 5, flex: 1, minWidth: 0 }}>
      <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: R.inkFaint }}>{label}</span>
      <div style={{ display: "flex", gap: 5 }}>
        <Select value={String(awiMonth(awi))} onChange={(v) => set(weekAt(awiYear(awi), parseInt(v, 10), awiWk(awi)))} options={monthOpts} />
        <Select value={String(awiWk(awi))} onChange={(v) => set(AWI(awiYear(awi), awiMonth(awi), parseInt(v, 10)))} options={weekOpts(awi)} />
        <Select value={String(awiYear(awi))} onChange={(v) => set(weekAt(parseInt(v, 10), awiMonth(awi), awiWk(awi)))} options={yearOpts} />
      </div>
    </div>
  );
  return (
    <div role="dialog" aria-modal="true" aria-label={value.mode === "edit" ? "Edit item" : "Add item"}
      onClick={onCancel}
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "color-mix(in oklab, #1d241f 42%, transparent)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ ...cardStyle, width: "min(440px, 100%)", padding: 18, display: "flex", flexDirection: "column", gap: 14, boxShadow: "0 18px 48px -12px rgba(0,0,0,0.3)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontFamily: SERIF, fontSize: 19, fontWeight: 600 }}>{value.mode === "edit" ? "Edit item" : "Add item"}</span>
          <button onClick={onCancel} aria-label="Close" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 30, height: 30, borderRadius: 9, border: `1px solid ${R.line}`, background: R.card2, color: R.inkSoft, cursor: "pointer" }}><X size={15} /></button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: R.inkFaint }}>Name</span>
          <input autoFocus value={value.label} onChange={(e) => onChange({ label: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onSave(); } }} placeholder="What's happening this week?"
            style={{ padding: "9px 11px", borderRadius: 9, border: `1px solid ${R.line}`, background: R.card2, color: R.ink, fontSize: 13.5, fontFamily: "inherit" }} />
          {value.mode === "create" && (
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              {ITEM_SUGGESTIONS.map((sug) => (
                <button key={sug} onClick={() => onChange({ label: sug })} style={{
                  cursor: "pointer", fontSize: 11.5, fontWeight: 600, padding: "4px 9px", borderRadius: 999,
                  border: `1px solid ${value.label === sug ? R.accent : R.line}`, background: value.label === sug ? `color-mix(in oklab, ${R.accent} 12%, ${R.card})` : R.card, color: value.label === sug ? R.accentInk : R.inkSoft,
                }}>{sug}</button>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: R.inkFaint }}>Energy grade <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}>(optional)</span></span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button onClick={() => onChange({ energy: null })} style={{
              cursor: "pointer", fontSize: 12, fontWeight: 600, padding: "6px 11px", borderRadius: 999,
              border: `1px solid ${value.energy === null ? R.ink : R.line}`, background: value.energy === null ? R.card2 : R.card, color: value.energy === null ? R.ink : R.inkSoft,
            }}>No grade</button>
            {ENERGY_ORDER.map((k) => {
              const e = ENERGY_META[k]; const on = value.energy === k;
              return (
                <button key={k} onClick={() => onChange({ energy: k })} style={{
                  display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 12, fontWeight: 600, padding: "6px 11px", borderRadius: 999,
                  border: `1px solid ${on ? e.mark : R.line}`, background: on ? e.tint : R.card, color: on ? e.ink : R.inkSoft,
                }}><span style={{ width: 9, height: 9, borderRadius: "50%", background: e.mark }} />{e.short}</button>
              );
            })}
          </div>
          <Help>{value.energy === null ? "Shows on the week as a note without changing its colour." : "Colours the week; the most demanding grade on a week wins."}</Help>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Edge awi={value.startAWI} set={(a) => onChange({ startAWI: a, endAWI: Math.max(a, value.endAWI) })} label="Starts the week of" />
          <Edge awi={value.endAWI} set={(a) => onChange({ endAWI: a })} label="Ends the week of" />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 2 }}>
          {value.mode === "edit"
            ? <button onClick={onDelete} style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer", fontSize: 12.5, fontWeight: 600, padding: "8px 12px", borderRadius: 9, border: `1px solid ${R.line}`, background: R.card2, color: R.clay }}><Trash2 size={14} />Delete</button>
            : <span />}
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={onCancel} style={{ cursor: "pointer", fontSize: 12.5, fontWeight: 600, padding: "8px 14px", borderRadius: 9, border: `1px solid ${R.line}`, background: R.card2, color: R.inkSoft }}>Cancel</button>
            <button onClick={onSave} style={{ cursor: "pointer", fontSize: 12.5, fontWeight: 700, padding: "8px 16px", borderRadius: 9, border: `1px solid ${R.accent}`, background: R.accent, color: "#fff" }}>{value.mode === "edit" ? "Save" : "Add"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}


/** On phones the top cards sit in a sideways-scrolling row at a fixed width. */
const topCardSize = (mobile: boolean): React.CSSProperties => (mobile ? { flex: "0 0 152px", scrollSnapAlign: "start" } : {});

function ProgressCard({ done, ahead, mobile }: { done: number; ahead: number; mobile: boolean }) {
  const whole = done + ahead;
  const pct = whole ? Math.round((done / whole) * 100) : 0;
  return (
    <div style={{ ...cardStyle, padding: "12px 14px", borderLeft: `3px solid ${R.accent}`, ...topCardSize(mobile) }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <span style={labelStyle}>Weeks to go</span>
        <span style={{ fontSize: 10, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: R.accentInk }} title={`${pct}% of the wind-down is behind you`}>{pct}%</span>
      </div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
        <span style={{ fontFamily: SERIF, fontSize: 26, fontWeight: 500, color: R.accentInk, fontVariantNumeric: "tabular-nums" }}>{ahead}</span>
        <span style={{ fontSize: 11, color: R.inkSoft }}>weeks</span>
      </div>
      <div style={{ height: 5, borderRadius: 999, background: R.ground2, overflow: "hidden", marginTop: 7 }}>
        <div style={{ width: `${pct}%`, height: "100%", borderRadius: 999, background: R.accent }} />
      </div>
      <div style={{ fontSize: 11, color: R.inkFaint, marginTop: 5, lineHeight: 1.4 }}>{done === 0 ? "Until your exit; the wind-down hasn't started" : `Until your exit · ${done} of ${whole} behind you`}</div>
    </div>
  );
}

function Kpi({ meta, value, pct, sub, mobile }: { meta: typeof ENERGY_META[EnergyState]; value: number; pct: number; sub: string; mobile: boolean }) {
  return (
    <div style={{ ...cardStyle, padding: "12px 14px", borderLeft: `3px solid ${meta.mark}`, ...topCardSize(mobile) }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <span style={labelStyle}>{meta.short}</span>
        <span style={{ fontSize: 10, fontWeight: 700, fontVariantNumeric: "tabular-nums", padding: "1px 6px", borderRadius: 999, background: meta.tint, color: meta.ink, border: `1px solid ${meta.border}` }}>{pct}%</span>
      </div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
        <span style={{ fontFamily: SERIF, fontSize: 26, fontWeight: 500, color: meta.ink, fontVariantNumeric: "tabular-nums" }}>{value}</span>
        <span style={{ fontSize: 11, color: R.inkSoft }}>weeks</span>
      </div>
      <div style={{ fontSize: 11, color: R.inkFaint, marginTop: 5, lineHeight: 1.4 }}>{sub}</div>
    </div>
  );
}

// A lightweight, inline tally for a year header: the three headline energy
// states (Protected / Engaged Flow / Friction) as coloured count chips, so each
// year shows its own shape at a glance — in line with the year label, no extra row.
function YearTally({ stats, compact }: { stats: WindDownStats; compact?: boolean }) {
  const keys: EnergyState[] = ["protected", "flow", "friction"];
  return (
    <div style={{ display: "flex", alignItems: "center", gap: compact ? 9 : 11, flexWrap: compact ? "nowrap" : "wrap", flexShrink: 0 }}>
      {keys.map((k) => {
        const meta = ENERGY_META[k];
        return (
          <span key={k} title={`${stats.counts[k]} ${meta.label} week${stats.counts[k] === 1 ? "" : "s"} this year`}
            style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, fontVariantNumeric: "tabular-nums" }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: meta.mark, flexShrink: 0 }} />
            <strong style={{ color: R.ink, fontWeight: 700 }}>{stats.counts[k]}</strong>
            {!compact && <span style={{ color: R.inkFaint }}>{meta.short}</span>}
          </span>
        );
      })}
    </div>
  );
}

function EventRow({ label, color, enabled, ami, years, onToggle, onChange, help, extra }: {
  label: string; color: string; enabled: boolean; ami: number; years: number[];
  onToggle: (on: boolean) => void; onChange: (ami: number) => void; help?: string; extra?: React.ReactNode;
}) {
  const y = enabled && ami >= 0 ? amiYear(ami) : years[0];
  const m = enabled && ami >= 0 ? amiMonth(ami) : 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, cursor: "pointer" }}>
        <span style={{ fontSize: 12, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: enabled ? color : R.line }} />{label}</span>
        <input type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} style={{ width: 15, height: 15, accentColor: color }} />
      </label>
      {enabled && (
        <>
          <div style={{ display: "flex", gap: 6 }}>
            <Select value={String(m)} onChange={(v) => onChange(AMI(y, parseInt(v, 10)))} options={MONTHS.map((mo, i) => ({ value: String(i), label: mo }))} />
            <Select value={String(y)} onChange={(v) => onChange(AMI(parseInt(v, 10), m))} options={years.map((yy) => ({ value: String(yy), label: String(yy) }))} />
          </div>
          {extra}
        </>
      )}
      {enabled && help && <Help>{help}</Help>}
    </div>
  );
}

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ width: "100%", minWidth: 0, padding: "7px 30px 7px 10px", borderRadius: 9, border: `1px solid ${R.line}`, backgroundColor: R.card2, color: R.ink, fontSize: 12, fontFamily: "inherit", cursor: "pointer", appearance: "none", WebkitAppearance: "none", MozAppearance: "none", backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2353625a' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 11px center" }}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
function Help({ children }: { children: React.ReactNode }) { return <p style={{ fontSize: 10.5, color: R.inkFaint, lineHeight: 1.4, margin: 0 }}>{children}</p>; }

const smallBtn = (r: typeof R): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer", fontSize: 11.5, fontWeight: 600, padding: "6px 10px", borderRadius: 9, border: `1px solid ${r.line}`, background: r.card2, color: r.inkSoft });
function thMonth(r: typeof R): React.CSSProperties { return { padding: "7px 8px", textAlign: "left", fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: r.inkFaint, borderRight: `1px solid ${r.line}` }; }
function thCol(r: typeof R): React.CSSProperties { return { padding: "7px 6px", textAlign: "left", fontSize: 11, fontWeight: 700, color: r.ink, borderRight: `1px solid ${r.lineSoft}` }; }
function tdLabel(r: typeof R): React.CSSProperties { return { padding: "6px 8px", fontSize: 10.5, fontWeight: 600, color: r.inkFaint, background: `color-mix(in oklab, ${r.ground} 40%, ${r.card})`, borderRight: `1px solid ${r.line}`, verticalAlign: "top", whiteSpace: "nowrap" }; }


// A small info button that reveals help text in a popover. Click/tap toggles it
// (so it works on touch screens); Escape or a click outside closes it. The
// popover anchors to the nearest positioned ancestor (the header row), so it
// spans from the row's left edge and never runs off a narrow screen.
