"use client";
import { useMemo, useState, useEffect, useRef } from "react";
import { Sparkles, Loader2, RotateCcw, Copy, Check, SlidersHorizontal, X, Plus, Trash2 } from "lucide-react";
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
  AMI, amiYear, amiMonth, formatAMI, AWI, awiYear, awiMonth, awiWk,
  buildContext, computeCell, computeTheme, computeStats, validateRelief, applyPreset, buildSummary, isPristine, isLegacyShape,
  type EnergyState, type MarkerEnergy, type Marker, type WindDownState, type WindDownLayers, type CustomItem,
} from "@/lib/windDown/model";

const LIFE_COLOR = R.plum;
const uid = () => (globalThis.crypto?.randomUUID?.() ?? `id${Date.now()}${Math.floor(Math.random() * 1e4)}`);
const seasonForYear = (seasons: Season[], year: number) => seasons.find((s) => year >= s.startYear && year < s.endYear);
const clampToYears = (ami: number, years: number[]) => AMI(Math.min(Math.max(amiYear(ami), years[0]), years[years.length - 1]), amiMonth(ami));
function defaultAMI(kind: "switch" | "manager" | "leave" | "relief", exitYear: number, years: number[]): number {
  const E = exitYear;
  const raw = kind === "switch" ? AMI(E - 2, 10) : kind === "manager" ? AMI(E - 2, 3) : kind === "leave" ? AMI(E - 1, 9) : AMI(E - 2, 10);
  return clampToYears(raw, years);
}
function markerColors(energy: MarkerEnergy) {
  if (energy === "life") return { tint: `color-mix(in oklab, ${LIFE_COLOR} 13%, ${R.card})`, border: `color-mix(in oklab, ${LIFE_COLOR} 34%, ${R.line})`, ink: LIFE_COLOR, mark: LIFE_COLOR };
  const e = ENERGY_META[energy];
  return { tint: e.tint, border: e.border, ink: e.ink, mark: e.mark };
}

export default function WindDownStudio() {
  const config        = useFinancialStore((s) => s.config);
  const snapshot      = useFinancialStore((s) => s.snapshot);
  const st            = useFinancialStore((s) => s.windDown);
  const setWindDown   = useFinancialStore((s) => s.setWindDown);
  const resetWindDown = useFinancialStore((s) => s.resetWindDown);

  const { seasons, currentIndex, source } = useMacroSeasons();
  const { livePrices } = useLivePrices();
  const { children } = useHorizonProfile();
  const isMobile = useIsMobile(820);

  const nowYear  = new Date().getFullYear();
  const exitYear = config.career_path.exit_year;
  const ctx    = useMemo(() => buildContext(exitYear, st, nowYear), [exitYear, st, nowYear]);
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
    const put = (y: number, m: number, mk: Marker) => { const k = `${y}-${m}-2`; (map[k] ??= []).push(mk); };
    for (const ev of getLifeEvents(ret, kids)) {
      if (ev.year < ctx.years[0] || ev.year > ctx.exitYear) continue;
      put(ev.year, ev.month, { key: `life-${ev.childName}-${ev.shortLabel}-${ev.year}`, label: `${ev.childName}: ${ev.shortLabel}`, icon: ev.icon, energy: "life" });
    }
    for (const child of kids) {
      const b = new Date(child.birthDate); const by = b.getUTCFullYear(); const bm = b.getUTCMonth();
      for (const y of ctx.years) { const age = y - by; if (age > 0) put(y, bm, { key: `bday-${child.name}-${y}`, label: `${child.name} turns ${age}`, icon: "🎂", energy: "life" }); }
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

  // Seed the baseline scenario once on a fresh/legacy state so the map is never empty.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    if (isPristine(st) || isLegacyShape(st as WindDownState & Record<string, unknown>)) setWindDown(applyPreset("baseline", exitYear));
  }, [st, exitYear, setWindDown]);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const patch = (p: Partial<WindDownState>) => setWindDown({ ...st, ...p, activePreset: "custom" });
  const setPreset = (key: string) => setWindDown({ ...applyPreset(key, exitYear), layers, items });  // keep layers + custom items
  const setLayer = (k: keyof WindDownLayers, on: boolean) => setWindDown({ ...st, layers: { ...layers, [k]: on } });
  const resetEdits = () => setWindDown({ ...st, items: [], themes: {} });
  const editTheme = (y: number, m: number, text: string) => {
    const clean = text.trim() || "—";
    if (st.themes[`${y}-${m}`] === clean) return;
    setWindDown({ ...st, themes: { ...st.themes, [`${y}-${m}`]: clean }, activePreset: "custom" });
  };
  const addItemAt = (y: number, m: number, wk: number) => {
    const awi = AWI(y, m, wk);
    const item: CustomItem = { id: uid(), label: "New item", energy: "friction", startAWI: awi, endAWI: awi };
    setWindDown({ ...st, items: [...items, item], activePreset: "custom" });
    setSettingsOpen(true);
  };
  const addItem = () => addItemAt(ctx.years[0], 0, 1);
  const updateItem = (id: string, p: Partial<CustomItem>) => setWindDown({ ...st, items: items.map((it) => (it.id === id ? { ...it, ...p } : it)), activePreset: "custom" });
  const deleteItem = (id: string) => setWindDown({ ...st, items: items.filter((it) => it.id !== id), activePreset: "custom" });
  const cycleItemEnergy = (id: string, cur: EnergyState) => updateItem(id, { energy: ENERGY_ORDER[(ENERGY_ORDER.indexOf(cur) + 1) % ENERGY_ORDER.length] });
  const copySummary = async () => { try { await navigator.clipboard.writeText(buildSummary(ctx, st)); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* blocked */ } };

  const currentSeason = seasons[currentIndex];
  const LAYER_DEFS: { key: keyof WindDownLayers; label: string; color: string; disabled?: boolean }[] = [
    { key: "life", label: "Life events", color: LIFE_COLOR, disabled: !hasLife },
    { key: "promo", label: "Promo", color: ENERGY_META.friction.mark },
    { key: "reviews", label: "Reviews", color: ENERGY_META.friction.mark },
    { key: "vests", label: "Vests", color: ENERGY_META.flow.mark },
  ];

  return (
    <div style={{ color: R.ink }}>
      {/* ── Header ── */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h2 style={{ fontFamily: SERIF, fontSize: "clamp(22px, 5vw, 29px)", fontWeight: 500, letterSpacing: "-0.015em", margin: 0, lineHeight: 1.1 }}>The Wind-Down Studio</h2>
          {source === "gemini" && <Badge icon={<Sparkles size={10} />}>AI-themed</Badge>}
          {source === "building" && <Badge icon={<Loader2 size={10} className="wd-spin" />}>Personalizing…</Badge>}
        </div>
        <p style={{ fontSize: 13.5, color: R.inkSoft, lineHeight: 1.55, margin: "8px 0 0", maxWidth: 720 }}>
          Map the last stretch of work week by week. Toggle layers up top, hit <strong>Customize</strong> to set timing, and
          hover any week for a <strong>+</strong> to drop an item onto it — one kind of thing: tap its dot to grade it, type to
          rename, drag its span in Customize. Each week takes the colour of its most demanding item. This is a planning layer;
          it doesn&apos;t change your financial projection.
        </p>
      </div>

      {/* ── Phase roadmap band ── */}
      {currentSeason && (
        <div style={{ ...cardStyle, padding: "14px 16px", marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, marginBottom: 10 }}>
            <span style={labelStyle}>Your seasons</span>
            <span style={{ fontSize: 11.5, color: R.inkSoft }}>You are here: <strong style={{ color: currentSeason.color }}>{currentSeason.name}</strong></span>
          </div>
          <div style={{ display: "flex", gap: 2, height: 30 }}>
            {seasons.map((s, i) => (
              <div key={s.id} title={`${s.name} · intensity ${s.intensity}%`} style={{
                flex: "1 1 0", minWidth: 40, borderRadius: i === 0 ? "8px 0 0 8px" : i === seasons.length - 1 ? "0 8px 8px 0" : 0,
                background: i === currentIndex ? s.color : `color-mix(in oklab, ${s.color} ${i < currentIndex ? 42 : 24}%, ${R.card})`,
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>
                <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: i === currentIndex ? "#fff" : R.inkSoft, whiteSpace: "nowrap", overflow: "hidden", padding: "0 4px" }}>{s.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── KPI tiles ── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(148px, 1fr))", gap: 10, marginBottom: 14 }}>
        <Kpi meta={ENERGY_META.protected} value={stats.counts.protected} pct={stats.pct.protected} sub="Leave, vacations & freedom" />
        <Kpi meta={ENERGY_META.flow} value={stats.counts.flow} pct={stats.pct.flow} sub="The good hard work" />
        <Kpi meta={ENERGY_META.friction} value={stats.counts.friction} pct={stats.pct.friction} sub="The draining work" />
        <div style={{ ...cardStyle, padding: "12px 14px" }}>
          <div style={labelStyle}>Plan confidence</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
            <span style={{ fontFamily: SERIF, fontSize: 26, fontWeight: 500, color: R.accentInk, fontVariantNumeric: "tabular-nums" }}>{mcPct == null ? "—" : `${mcPct}%`}</span>
            <span style={{ fontSize: 11, color: R.inkSoft }}>MC success</span>
          </div>
          <div style={{ fontSize: 11, color: R.inkFaint, marginTop: 5, lineHeight: 1.4 }}>Your live plan — unchanged by this map</div>
        </div>
      </div>

      {/* ── Quick-bar: layer toggles + Customize (single row; pills scroll on mobile) ── */}
      <div style={{ ...cardStyle, padding: "9px 12px", marginBottom: 14, display: "flex", alignItems: "center", gap: 10, flexWrap: "nowrap" }}>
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
                  <button onClick={addItem} style={{ ...smallBtn(R), padding: "4px 9px" }}><Plus size={13} />Add item</button>
                </div>
                {items.length === 0 && <Help>Add your own multi-week items — a project, a crunch, a trip — or hover any week in the grid and click +.</Help>}
                {items.map((it) => <ItemEditor key={it.id} item={it} years={ctx.years} onChange={(p) => updateItem(it.id, p)} onDelete={() => deleteItem(it.id)} />)}
              </div>

              {/* Event timing */}
              <div style={{ borderTop: `1px solid ${R.lineSoft}`, paddingTop: 14, display: "flex", flexDirection: "column", gap: 13 }}>
                <div style={labelStyle}>Event timing</div>
                <EventRow label="Team / role change" color={ENERGY_META.flow.mark} enabled={st.switchAMI >= 0} ami={st.switchAMI} years={ctx.years}
                  onToggle={(on) => patch({ switchAMI: on ? defaultAMI("switch", ctx.exitYear, ctx.years) : -1 })} onChange={(a) => patch({ switchAMI: a })}
                  help="A ~5-month engaged-flow window: 1mo prep + the switch + a 3-month ramp into the new craft." />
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
                    <Select value={String(amiMonth(ctx.exitAMI))} onChange={(v) => patch({ exitAMI: AMI(ctx.exitYear, parseInt(v, 10)) })} options={MONTHS.map((mo, i) => ({ value: String(i), label: mo }))} />
                    <span style={{ fontSize: 12, color: R.inkSoft, fontVariantNumeric: "tabular-nums" }}>{ctx.exitYear}</span>
                  </div>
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
                <div style={{ fontSize: 10.5, color: R.inkFaint, lineHeight: 1.45, marginTop: 2 }}>A week takes the colour of its most severe item. Hover any week and hit <strong>+</strong> to add an item, then tap its dot to change the grade, type to rename, or drag its span in Customize.</div>
              </div>
            </div>
          </aside>
        )}

        {/* Grid */}
        <section style={{ flex: "1 1 460px", minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>
          {ctx.years.map((year) => {
            const ys = seasonForYear(seasons, year);
            return (
              <div key={year} style={{ ...cardStyle, overflow: "hidden", padding: 0 }}>
                <div style={{ padding: "11px 14px", background: R.ground2, borderBottom: `1px solid ${R.line}`, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ fontFamily: SERIF, fontSize: 19, fontWeight: 600 }}>{year}</span>
                    {ys && <span style={{ fontSize: 11.5, color: ys.color, fontWeight: 600 }}>{ys.name}</span>}
                  </div>
                  <span style={{ fontSize: 10.5, color: R.inkFaint }}>12 months · 48 weeks</span>
                </div>
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", minWidth: 1020, borderCollapse: "collapse", tableLayout: "fixed" }}>
                    <colgroup><col style={{ width: 58 }} />{MONTHS.map((_, i) => <col key={i} />)}</colgroup>
                    <thead>
                      <tr style={{ background: R.ground, borderBottom: `1px solid ${R.line}` }}>
                        <th style={thMonth(R)}>Month</th>
                        {MONTHS.map((mo) => <th key={mo} style={thCol(R)}>{mo}</th>)}
                      </tr>
                      <tr style={{ background: `color-mix(in oklab, ${R.ground} 55%, ${R.card})`, borderBottom: `1px solid ${R.line}` }}>
                        <td style={{ ...tdLabel(R), fontSize: 10 }}>Focus</td>
                        {MONTHS.map((_, m) => {
                          const theme = computeTheme(ctx, st, year, m);
                          const overridden = Object.prototype.hasOwnProperty.call(st.themes, `${year}-${m}`);
                          return (
                            <td key={m} style={{ padding: 3, borderRight: `1px solid ${R.lineSoft}`, verticalAlign: "top" }}>
                              <Editable text={theme} ariaLabel={`${MONTHS[m]} ${year} focus`} onCommit={(v) => editTheme(year, m, v)} style={{
                                minHeight: 28, fontSize: 10.5, fontWeight: 500, lineHeight: 1.25, borderRadius: 6, padding: "4px 5px",
                                color: overridden ? R.ink : R.inkSoft, background: overridden ? ENERGY_META.flow.tint : "transparent",
                                border: `1px solid ${overridden ? ENERGY_META.flow.border : "transparent"}`,
                              }} />
                            </td>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {[1, 2, 3, 4].map((wk) => (
                        <tr key={wk} style={{ borderBottom: wk < 4 ? `1px solid ${R.lineSoft}` : "none" }}>
                          <td style={tdLabel(R)}>Wk {wk}</td>
                          {MONTHS.map((_, m) => {
                            const extra = layers.life ? (lifeByCell[`${year}-${m}-${wk}`] ?? []) : [];
                            const cell = computeCell(ctx, st, layers, year, m, wk, extra);
                            const primary = cell.markers[0];
                            const rest = cell.markers.slice(1);
                            const userItems = rest.filter((mk) => mk.itemId);
                            const otherMarks = rest.filter((mk) => !mk.itemId);
                            const bc = markerColors(cell.base);
                            const pc = markerColors(primary.energy);
                            return (
                              <td key={m} style={{ padding: 3, borderRight: `1px solid ${R.lineSoft}`, verticalAlign: "top" }}>
                                <div className="wd-cell" style={{
                                  minHeight: 46, borderRadius: 8, padding: "5px 6px", background: bc.tint, border: `1px solid ${bc.border}`,
                                  boxShadow: primary.milestone ? `inset 0 0 0 1.5px color-mix(in oklab, ${bc.mark} 55%, transparent)` : "none",
                                  opacity: cell.retired ? 0.72 : 1, display: "flex", flexDirection: "column", gap: 3,
                                }}>
                                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                                    <span title={ENERGY_META[cell.base].label} aria-label={ENERGY_META[cell.base].label}
                                      style={{ width: 10, height: 10, borderRadius: "50%", background: bc.mark, flexShrink: 0 }} />
                                    <button className="wd-add" title="Add an item to this week" aria-label="Add an item to this week" onClick={() => addItemAt(year, m, wk)}
                                      style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 14, height: 14, borderRadius: 4, border: `1px solid ${R.line}`, background: R.card2, color: R.inkSoft, cursor: "pointer", padding: 0 }}><Plus size={10} /></button>
                                  </div>
                                  <div title="The plan's auto-mapped week — add an item to layer your own" style={{ fontSize: 10.5, lineHeight: 1.2, color: pc.ink, fontWeight: primary.milestone ? 600 : 500, padding: "1px 2px", wordBreak: "break-word" }}>{primary.label}</div>
                                  {userItems.length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>{userItems.map((mk) => (
                                    <ItemPill key={mk.key} mk={mk} onRename={(v) => updateItem(mk.itemId!, { label: v })} onCycle={() => cycleItemEnergy(mk.itemId!, mk.energy as EnergyState)} onDelete={() => deleteItem(mk.itemId!)} />
                                  ))}</div>}
                                  {otherMarks.length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>{otherMarks.map((mk) => <MarkerChip key={mk.key} mk={mk} />)}</div>}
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

      <style>{`.wd-spin{animation:wd-spin 1s linear infinite}@keyframes wd-spin{to{transform:rotate(360deg)}}
        .wd-noscroll{scrollbar-width:none}.wd-noscroll::-webkit-scrollbar{display:none}
        .wd-add{opacity:0.28;transition:opacity 0.12s}.wd-cell:hover .wd-add{opacity:1}
        .wd-pill-x{opacity:0;transition:opacity 0.12s}.wd-pill:hover .wd-pill-x,.wd-pill:focus-within .wd-pill-x{opacity:0.7}.wd-pill-x:hover{opacity:1!important}
        [data-wd-edit]:hover{background:${R.card2}!important}
        [data-wd-edit]:focus{outline:none;background:${R.card2}!important;box-shadow:0 0 0 2px color-mix(in oklab, ${R.accent} 45%, transparent)}`}</style>
    </div>
  );
}

// ── Building blocks ────────────────────────────────────────────────────────────
const cardStyle: React.CSSProperties = { background: R.card, border: `1px solid ${R.line}`, borderRadius: 16 };
const labelStyle: React.CSSProperties = { fontSize: 10.5, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: R.inkFaint };

function ItemEditor({ item, years, onChange, onDelete }: { item: CustomItem; years: number[]; onChange: (p: Partial<CustomItem>) => void; onDelete: () => void }) {
  const monthOpts = MONTHS.map((mo, i) => ({ value: String(i), label: mo }));
  const yearOpts = years.map((y) => ({ value: String(y), label: String(y) }));
  const wkOpts = [1, 2, 3, 4].map((w) => ({ value: String(w), label: `wk ${w}` }));
  const energyOpts = ENERGY_ORDER.map((k) => ({ value: k, label: ENERGY_META[k].short }));
  const Edge = ({ awi, set }: { awi: number; set: (awi: number) => void }) => (
    <div style={{ display: "flex", gap: 4 }}>
      <Select value={String(awiMonth(awi))} onChange={(v) => set(AWI(awiYear(awi), parseInt(v, 10), awiWk(awi)))} options={monthOpts} />
      <Select value={String(awiYear(awi))} onChange={(v) => set(AWI(parseInt(v, 10), awiMonth(awi), awiWk(awi)))} options={yearOpts} />
      <Select value={String(awiWk(awi))} onChange={(v) => set(AWI(awiYear(awi), awiMonth(awi), parseInt(v, 10)))} options={wkOpts} />
    </div>
  );
  const c = markerColors(item.energy);
  return (
    <div style={{ border: `1px solid ${R.line}`, borderLeft: `3px solid ${c.mark}`, borderRadius: 10, padding: "9px 10px", display: "flex", flexDirection: "column", gap: 7 }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input value={item.label} onChange={(e) => onChange({ label: e.target.value })} placeholder="Item name" style={{ flex: 1, minWidth: 0, padding: "6px 8px", borderRadius: 8, border: `1px solid ${R.line}`, background: R.card2, color: R.ink, fontSize: 12, fontFamily: "inherit" }} />
        <button onClick={onDelete} aria-label="Delete item" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 8, border: `1px solid ${R.line}`, background: R.card2, color: R.clay, cursor: "pointer", flexShrink: 0 }}><Trash2 size={13} /></button>
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <span style={{ fontSize: 10.5, color: R.inkFaint, width: 30 }}>Grade</span>
        <Select value={item.energy} onChange={(v) => onChange({ energy: v as EnergyState })} options={energyOpts} />
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}><span style={{ fontSize: 10.5, color: R.inkFaint, width: 30 }}>From</span><Edge awi={item.startAWI} set={(a) => onChange({ startAWI: a })} /></div>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}><span style={{ fontSize: 10.5, color: R.inkFaint, width: 30 }}>To</span><Edge awi={item.endAWI} set={(a) => onChange({ endAWI: a })} /></div>
    </div>
  );
}

function MarkerChip({ mk }: { mk: Marker }) {
  const c = markerColors(mk.energy);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", fontSize: 9.5, fontWeight: 600, lineHeight: 1.1, padding: "2px 6px", borderRadius: 999, background: c.tint, border: `1px solid ${c.border}`, color: c.ink, maxWidth: "100%" }}>
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{mk.label}</span>
    </span>
  );
}

// A user item, right on the grid: tap the dot to change its grade, type to
// rename, tap × to remove. The one editable thing on the calendar.
function ItemPill({ mk, onRename, onCycle, onDelete }: { mk: Marker; onRename: (v: string) => void; onCycle: () => void; onDelete: () => void }) {
  const c = markerColors(mk.energy);
  return (
    <span className="wd-pill" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 9.5, fontWeight: 600, lineHeight: 1.1, padding: "2px 5px", borderRadius: 999, background: c.tint, border: `1px solid ${c.border}`, color: c.ink, maxWidth: "100%" }}>
      <button title={`${ENERGY_META[mk.energy as EnergyState]?.label ?? "Grade"} — click to change`} aria-label={`Change grade (now ${ENERGY_META[mk.energy as EnergyState]?.short ?? ""})`} onClick={onCycle}
        style={{ width: 8, height: 8, borderRadius: "50%", background: c.mark, border: "none", cursor: "pointer", flexShrink: 0, padding: 0 }} />
      <span data-wd-edit contentEditable suppressContentEditableWarning role="textbox" aria-label="Item name" spellCheck={false}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.target as HTMLElement).blur(); } }}
        onBlur={(e) => { const v = (e.currentTarget.textContent ?? "").trim(); if (v && v !== mk.label) onRename(v); }}
        style={{ cursor: "text", outline: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 8, borderRadius: 3, padding: "0 1px" }}>{mk.label}</span>
      <button title="Remove item" aria-label="Remove item" onClick={onDelete} className="wd-pill-x"
        style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 12, height: 12, borderRadius: 3, border: "none", background: "transparent", color: c.ink, cursor: "pointer", flexShrink: 0, padding: 0 }}><X size={9} /></button>
    </span>
  );
}

function Badge({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, fontWeight: 600, padding: "3px 8px", borderRadius: 999, background: `color-mix(in oklab, ${R.accent} 13%, ${R.card})`, color: R.accentInk, border: `1px solid color-mix(in oklab, ${R.accent} 28%, ${R.line})` }}>{icon}{children}</span>;
}

function Kpi({ meta, value, pct, sub }: { meta: typeof ENERGY_META[EnergyState]; value: number; pct: number; sub: string }) {
  return (
    <div style={{ ...cardStyle, padding: "12px 14px", borderLeft: `3px solid ${meta.mark}` }}>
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

function Editable({ text, ariaLabel, onCommit, style }: { text: string; ariaLabel: string; onCommit: (v: string) => void; style: React.CSSProperties }) {
  return (
    <div data-wd-edit contentEditable suppressContentEditableWarning role="textbox" aria-label={ariaLabel} spellCheck={false}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.target as HTMLElement).blur(); } }}
      onBlur={(e) => onCommit(e.currentTarget.textContent ?? "")}
      style={{ cursor: "text", transition: "background 0.12s", ...style }}>{text}</div>
  );
}
