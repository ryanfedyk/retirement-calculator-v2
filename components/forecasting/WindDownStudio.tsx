"use client";
import { useMemo, useState, useEffect, useRef } from "react";
import { Sparkles, Loader2, RotateCcw, Copy, Check } from "lucide-react";
import { useFinancialStore } from "@/store/useFinancialStore";
import { useMacroSeasons } from "@/hooks/useMacroSeasons";
import { useLivePrices } from "@/hooks/useLivePrices";
import { runMonteCarlo } from "@/engine/montecarlo";
import type { Season } from "@/lib/seasons";
import { R, SERIF } from "./reclaimTheme";
import {
  ENERGY_META, ENERGY_ORDER, MONTHS, PRESETS,
  amiMonth, formatAMI, buildContext, computeWeek, computeTheme, computeStats,
  validateRelief, applyPreset, switchOptions, buildSummary,
  type EnergyState, type WindDownState, type WindDownContext,
} from "@/lib/windDown/model";

const seasonForYear = (seasons: Season[], year: number) =>
  seasons.find((s) => year >= s.startYear && year < s.endYear);

export default function WindDownStudio() {
  const config        = useFinancialStore((s) => s.config);
  const snapshot      = useFinancialStore((s) => s.snapshot);
  const st            = useFinancialStore((s) => s.windDown);
  const setWindDown   = useFinancialStore((s) => s.setWindDown);
  const resetWindDown = useFinancialStore((s) => s.resetWindDown);

  const { seasons, currentIndex, source } = useMacroSeasons();
  const { livePrices } = useLivePrices();

  const nowYear  = new Date().getFullYear();
  const exitYear = config.career_path.exit_year;
  const ctx   = useMemo(() => buildContext(exitYear, st, nowYear), [exitYear, st, nowYear]);
  const stats = useMemo(() => computeStats(ctx, st), [ctx, st]);
  const relief = useMemo(() => validateRelief(ctx, st), [ctx, st]);

  // ── Real Monte-Carlo confidence (read-only — the energy map never changes it) ──
  const liveGoogPrice = (livePrices["GOOG"] ?? livePrices["GOOGL"])?.price ?? 0;
  const enrichedSnapshot = useMemo(() => ({
    ...snapshot,
    other_investments: (snapshot.other_investments ?? []).map((inv) => {
      const info = livePrices[inv.symbol.toUpperCase()];
      return info ? { ...inv, current_price: info.price } : inv;
    }),
  }), [snapshot, livePrices]);
  const [deferHeavy, setDeferHeavy] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setDeferHeavy(true)));
    return () => cancelAnimationFrame(id);
  }, []);
  const mcPct = useMemo(() => {
    if (!deferHeavy) return null;
    try { return Math.round(runMonteCarlo(enrichedSnapshot, config, liveGoogPrice, { runs: 300 }).successRate * 100); }
    catch { return null; }
  }, [deferHeavy, enrichedSnapshot, config, liveGoogPrice]);

  const [copied, setCopied] = useState(false);

  // First open (or an existing account predating this feature): seed the baseline
  // scenario, anchored to the live exit year, so the map is never empty. Only
  // fires while the state is untouched — once seeded or edited, it never re-seeds.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    const pristine = st.activePreset === "baseline" && st.switchAMI < 0 && st.primaryLeave === "none"
      && !st.reliefLeave && st.exitTarget === "clean"
      && Object.keys(st.overrides).length === 0 && Object.keys(st.themes).length === 0;
    if (pristine) setWindDown(applyPreset("baseline", exitYear));
  }, [st, exitYear, setWindDown]);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const patch = (p: Partial<WindDownState>) => setWindDown({ ...st, ...p, activePreset: "custom" });
  const setPreset = (key: string) => setWindDown(applyPreset(key, exitYear));
  const resetEdits = () => setWindDown({ ...st, overrides: {}, themes: {} });

  const cycleCell = (y: number, m: number, wk: number, cur: { type: EnergyState; note: string }) => {
    const next = ENERGY_ORDER[(ENERGY_ORDER.indexOf(cur.type) + 1) % ENERGY_ORDER.length];
    setWindDown({ ...st, overrides: { ...st.overrides, [`${y}-${m}-${wk}`]: { type: next, note: cur.note } } });
  };
  const editNote = (y: number, m: number, wk: number, note: string, type: EnergyState) => {
    const clean = note.trim() || "—";
    const cur = st.overrides[`${y}-${m}-${wk}`];
    if (cur && cur.type === type && cur.note === clean) return;
    setWindDown({ ...st, overrides: { ...st.overrides, [`${y}-${m}-${wk}`]: { type, note: clean } } });
  };
  const editTheme = (y: number, m: number, text: string) => {
    const clean = text.trim() || "—";
    if (st.themes[`${y}-${m}`] === clean) return;
    setWindDown({ ...st, themes: { ...st.themes, [`${y}-${m}`]: clean } });
  };

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(buildSummary(ctx, st));
      setCopied(true); setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked — no-op */ }
  };

  const currentSeason = seasons[currentIndex];

  return (
    <div style={{ color: R.ink }}>
      {/* ── Header ── */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h2 style={{ fontFamily: SERIF, fontSize: "clamp(22px, 5vw, 29px)", fontWeight: 500, letterSpacing: "-0.015em", margin: 0, lineHeight: 1.1 }}>
            The Wind-Down Studio
          </h2>
          {source === "gemini" && <Badge icon={<Sparkles size={10} />}>AI-themed</Badge>}
          {source === "building" && <Badge icon={<Loader2 size={10} className="wd-spin" />}>Personalizing…</Badge>}
        </div>
        <p style={{ fontSize: 13.5, color: R.inkSoft, lineHeight: 1.55, margin: "8px 0 0", maxWidth: 680 }}>
          Map the last stretch of work week by week. Place your medical leave and vacations, model a role
          change to protect your energy, and see exactly where the draining work lives — so you can design it out.
          This is a planning layer; it doesn&apos;t change your financial projection.
        </p>
      </div>

      {/* ── Phase roadmap band (smart theming, from your macro-seasons) ── */}
      {currentSeason && (
        <div style={{ ...cardStyle, padding: "14px 16px", marginBottom: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, marginBottom: 10 }}>
            <span style={labelStyle}>Your seasons</span>
            <span style={{ fontSize: 11.5, color: R.inkSoft }}>
              You are here: <strong style={{ color: currentSeason.color }}>{currentSeason.name}</strong>
            </span>
          </div>
          <div style={{ display: "flex", gap: 2, height: 30 }}>
            {seasons.map((s, i) => (
              <div key={s.id} title={`${s.name} · intensity ${s.intensity}%`} style={{
                flex: "1 1 0", minWidth: 44, borderRadius: i === 0 ? "8px 0 0 8px" : i === seasons.length - 1 ? "0 8px 8px 0" : 0,
                background: i === currentIndex ? s.color : `color-mix(in oklab, ${s.color} ${i < currentIndex ? 42 : 24}%, ${R.card})`,
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>
                <span style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: i === currentIndex ? "#fff" : R.inkSoft, whiteSpace: "nowrap", overflow: "hidden", padding: "0 4px" }}>
                  {s.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── KPI tiles ── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 14 }}>
        <Kpi meta={ENERGY_META.protected} value={stats.counts.protected} pct={stats.pct.protected} sub="Leave, vacations & freedom" />
        <Kpi meta={ENERGY_META.flow} value={stats.counts.flow} pct={stats.pct.flow} sub="The good hard work" />
        <Kpi meta={ENERGY_META.friction} value={stats.counts.friction} pct={stats.pct.friction} sub="The draining work" />
        <div style={{ ...cardStyle, padding: "12px 14px" }}>
          <div style={labelStyle}>Plan confidence</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
            <span style={{ fontFamily: SERIF, fontSize: 26, fontWeight: 500, color: R.accentInk, fontVariantNumeric: "tabular-nums" }}>
              {mcPct == null ? "—" : `${mcPct}%`}
            </span>
            <span style={{ fontSize: 11, color: R.inkSoft }}>MC success</span>
          </div>
          <div style={{ fontSize: 11, color: R.inkFaint, marginTop: 5, lineHeight: 1.4 }}>Your live plan — unchanged by this map</div>
        </div>
      </div>

      {/* ── Controls + grid ── */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-start" }}>
        {/* Controls */}
        <aside style={{ ...cardStyle, flex: "1 1 258px", maxWidth: 340, padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <div style={{ ...labelStyle, marginBottom: 7 }}>Scenarios</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {PRESETS.map((p) => {
                const active = st.activePreset === p.key;
                return (
                  <button key={p.key} onClick={() => setPreset(p.key)} title={p.blurb} style={{
                    textAlign: "left", cursor: "pointer", padding: "8px 10px", borderRadius: 10,
                    border: `1px solid ${active ? R.accent : R.line}`,
                    background: active ? `color-mix(in oklab, ${R.accent} 12%, ${R.card})` : R.card,
                    color: active ? R.accentInk : R.ink, fontSize: 12.5, fontWeight: active ? 600 : 500, lineHeight: 1.3,
                  }}>{p.label}</button>
                );
              })}
            </div>
          </div>

          <Field label="Role change (protect energy)" value={formatAMI(st.switchAMI)} valueColor={ENERGY_META.flow.ink}>
            <Select value={String(st.switchAMI)} onChange={(v) => patch({ switchAMI: parseInt(v, 10) })}
              options={ensureOption(switchOptions(exitYear), st.switchAMI).map((o) => ({ value: String(o.value), label: o.label }))} />
            <Help>Creates a ~5-month engaged-flow window: 1 month prep + the switch + a 3-month ramp into the new craft.</Help>
          </Field>

          <Field label="Medical leave (6 months)" value={leaveLabel(st.primaryLeave, ctx)} valueColor={ENERGY_META.protected.ink}>
            <Select value={st.primaryLeave} onChange={(v) => patch({ primaryLeave: v as WindDownState["primaryLeave"] })}
              options={[
                { value: "primary", label: `${MONTHS[9]} ${ctx.exitYear - 1} – ${MONTHS[2]} ${ctx.exitYear}` },
                { value: "primaryLate", label: `${MONTHS[10]} ${ctx.exitYear - 1} – ${MONTHS[3]} ${ctx.exitYear} (1 mo later)` },
                { value: "none", label: "None" },
              ]} />
          </Field>

          <div>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 9, cursor: "pointer" }}>
              <input type="checkbox" checked={st.reliefLeave} onChange={(e) => patch({ reliefLeave: e.target.checked })}
                style={{ marginTop: 2, width: 15, height: 15, accentColor: R.accent }} />
              <span style={{ fontSize: 12.5, lineHeight: 1.35 }}>
                <strong>Winter relief leave (3 mo)</strong><br />
                <span style={{ fontSize: 11, color: R.inkSoft }}>{MONTHS[10]} {ctx.exitYear - 2} – {MONTHS[0]} {ctx.exitYear - 1}</span>
              </span>
            </label>
            {relief.active && (
              <div style={{
                marginTop: 8, padding: "7px 9px", borderRadius: 9, fontSize: 11, lineHeight: 1.4,
                background: relief.valid ? ENERGY_META.protected.tint : ENERGY_META.friction.tint,
                border: `1px solid ${relief.valid ? ENERGY_META.protected.border : ENERGY_META.friction.border}`,
                color: relief.valid ? ENERGY_META.protected.ink : ENERGY_META.friction.ink,
              }}>{relief.message}</div>
            )}
          </div>

          <Field label="Exit / transition" value={formatAMI(ctx.exitAMI)} valueColor={R.ink}>
            <Select value={st.exitTarget} onChange={(v) => patch({ exitTarget: v as WindDownState["exitTarget"] })}
              options={[
                { value: "clean", label: `${MONTHS[3]} ${ctx.exitYear} — clean exit` },
                { value: "extended", label: `${MONTHS[5]} ${ctx.exitYear} — extra bonus runway` },
                { value: "ltd", label: `${MONTHS[3]} ${ctx.exitYear} — LTD taper` },
              ]} />
          </Field>

          <div style={{ display: "flex", gap: 8, paddingTop: 2 }}>
            <button onClick={copySummary} style={smallBtn(R)}>
              {copied ? <Check size={13} /> : <Copy size={13} />}{copied ? "Copied" : "Copy summary"}
            </button>
            <button onClick={resetEdits} style={smallBtn(R)}><RotateCcw size={13} />Reset edits</button>
          </div>
          <button onClick={() => { if (confirm("Reset the whole studio to the baseline scenario?")) resetWindDown(); }}
            style={{ ...smallBtn(R), justifyContent: "flex-start", border: "none", background: "transparent", color: R.inkFaint, padding: "2px 2px", fontSize: 11 }}>
            Reset everything to baseline
          </button>

          {/* Legend */}
          <div style={{ borderTop: `1px solid ${R.lineSoft}`, paddingTop: 12, display: "flex", flexDirection: "column", gap: 7 }}>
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
            <div style={{ fontSize: 10.5, color: R.inkFaint, lineHeight: 1.45, marginTop: 2 }}>
              Click a cell&apos;s dot to cycle its state. Click any week or Focus label to edit the text.
            </div>
          </div>
        </aside>

        {/* Grid */}
        <section style={{ flex: "3 1 440px", minWidth: 300, display: "flex", flexDirection: "column", gap: 14 }}>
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
                  <table style={{ width: "100%", minWidth: 980, borderCollapse: "collapse", tableLayout: "fixed" }}>
                    <colgroup><col style={{ width: 62 }} />{MONTHS.map((_, i) => <col key={i} />)}</colgroup>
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
                              <Editable text={theme} ariaLabel={`${MONTHS[m]} ${year} focus`}
                                onCommit={(v) => editTheme(year, m, v)}
                                style={{
                                  minHeight: 30, fontSize: 10.5, fontWeight: 500, lineHeight: 1.25, borderRadius: 6, padding: "4px 5px",
                                  color: overridden ? R.ink : R.inkSoft,
                                  background: overridden ? ENERGY_META.flow.tint : "transparent",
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
                            const cell = computeWeek(ctx, st, year, m, wk);
                            const e = ENERGY_META[cell.type];
                            return (
                              <td key={m} style={{ padding: 3, borderRight: `1px solid ${R.lineSoft}`, verticalAlign: "top" }}>
                                <div style={{
                                  minHeight: 44, borderRadius: 8, padding: "5px 6px", background: e.tint,
                                  border: `1px solid ${e.border}`, boxShadow: cell.isMilestone ? `inset 0 0 0 1.5px color-mix(in oklab, ${e.mark} 55%, transparent)` : "none",
                                  opacity: cell.isRetired ? 0.72 : 1, display: "flex", flexDirection: "column", gap: 2,
                                }}>
                                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                                    <button title={`${e.label} — click to cycle`} aria-label={`${e.label}, click to cycle state`}
                                      onClick={() => cycleCell(year, m, wk, cell)}
                                      style={{ width: 10, height: 10, borderRadius: "50%", background: e.mark, border: "none", cursor: "pointer", flexShrink: 0, padding: 0 }} />
                                    {cell.isOverride && <span style={{ fontSize: 7.5, letterSpacing: "0.05em", textTransform: "uppercase", color: e.ink, opacity: 0.7 }}>edited</span>}
                                  </div>
                                  <Editable text={cell.note} ariaLabel={`${MONTHS[m]} ${year} week ${wk}`}
                                    onCommit={(v) => editNote(year, m, wk, v, cell.type)}
                                    style={{ fontSize: 10.5, lineHeight: 1.2, color: e.ink, fontWeight: cell.isMilestone ? 600 : 500, borderRadius: 4, padding: "1px 2px", wordBreak: "break-word" }} />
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
        [data-wd-edit]:hover{background:${R.card2}!important}
        [data-wd-edit]:focus{outline:none;background:${R.card2}!important;box-shadow:0 0 0 2px color-mix(in oklab, ${R.accent} 45%, transparent)}`}</style>
    </div>
  );
}

// ── Small building blocks ────────────────────────────────────────────────────
const cardStyle: React.CSSProperties = { background: R.card, border: `1px solid ${R.line}`, borderRadius: 16 };
const labelStyle: React.CSSProperties = { fontSize: 10.5, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: R.inkFaint };

function Badge({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, fontWeight: 600, padding: "3px 8px", borderRadius: 999, background: `color-mix(in oklab, ${R.accent} 13%, ${R.card})`, color: R.accentInk, border: `1px solid color-mix(in oklab, ${R.accent} 28%, ${R.line})` }}>
      {icon}{children}
    </span>
  );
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

function Field({ label, value, valueColor, children }: { label: string; value: string; valueColor: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: R.ink }}>{label}</span>
        <span style={{ fontSize: 11, fontWeight: 600, fontVariantNumeric: "tabular-nums", color: valueColor }}>{value}</span>
      </div>
      {children}
    </div>
  );
}

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{
      width: "100%", padding: "7px 9px", borderRadius: 9, border: `1px solid ${R.line}`, background: R.card2,
      color: R.ink, fontSize: 12, fontFamily: "inherit", cursor: "pointer",
    }}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

function Help({ children }: { children: React.ReactNode }) {
  return <p style={{ fontSize: 10.5, color: R.inkFaint, lineHeight: 1.4, margin: 0 }}>{children}</p>;
}

const smallBtn = (r: typeof R): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer", fontSize: 11.5, fontWeight: 600,
  padding: "6px 10px", borderRadius: 9, border: `1px solid ${r.line}`, background: r.card2, color: r.inkSoft,
});

function thMonth(r: typeof R): React.CSSProperties {
  return { padding: "7px 8px", textAlign: "left", fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: r.inkFaint, borderRight: `1px solid ${r.line}` };
}
function thCol(r: typeof R): React.CSSProperties {
  return { padding: "7px 6px", textAlign: "left", fontSize: 11, fontWeight: 700, color: r.ink, borderRight: `1px solid ${r.lineSoft}` };
}
function tdLabel(r: typeof R): React.CSSProperties {
  return { padding: "6px 8px", fontSize: 10.5, fontWeight: 600, color: r.inkFaint, background: `color-mix(in oklab, ${r.ground} 40%, ${r.card})`, borderRight: `1px solid ${r.line}`, verticalAlign: "top", whiteSpace: "nowrap" };
}

/** An inline-editable text cell. Uncontrolled (contentEditable); commits on blur.
 *  Keyed by its text upstream so a model change remounts it with fresh content. */
function Editable({ text, ariaLabel, onCommit, style }: { text: string; ariaLabel: string; onCommit: (v: string) => void; style: React.CSSProperties }) {
  return (
    <div
      data-wd-edit
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={ariaLabel}
      spellCheck={false}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.target as HTMLElement).blur(); } }}
      onBlur={(e) => onCommit(e.currentTarget.textContent ?? "")}
      style={{ cursor: "text", transition: "background 0.12s", ...style }}
    >
      {text}
    </div>
  );
}

// ── helpers ──────────────────────────────────────────────────────────────────
function leaveLabel(p: WindDownState["primaryLeave"], ctx: WindDownContext): string {
  if (p === "none") return "None";
  return `${MONTHS[amiMonth(ctx.stdStart)]}–${MONTHS[amiMonth(ctx.stdEnd)]}`;
}

/** Ensure the currently-stored switch value is selectable even if it's custom. */
function ensureOption(opts: { value: number; label: string }[], current: number) {
  if (current < 0 || opts.some((o) => o.value === current)) return opts;
  return [...opts, { value: current, label: `${formatAMI(current)} (custom)` }];
}
