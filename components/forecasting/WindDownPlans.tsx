"use client";
import { useMemo, useState } from "react";
import { X, Pencil, Trash2, ArrowLeft, Columns3, Copy } from "lucide-react";
import { useFinancialStore } from "@/store/useFinancialStore";
import { runSimulation, findIndependencePoint, type FinancialSnapshot, type TrajectoryPoint } from "@/engine/calculator";
import { ENERGY_META, MONTHS, DEFAULT_WIND_DOWN, type EnergyState } from "@/lib/windDown/model";
import { summarizePlan, type PlanSummary } from "@/lib/windDown/plans";
import { tradeoffs, formatTradeoff, type Tradeoff } from "@/lib/windDown/tradeoff";
import { R, SERIF } from "./reclaimTheme";
import CompareInsightsCard from "@/components/finance/CompareInsights";

const label: React.CSSProperties = { fontSize: 10.5, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: R.inkFaint };
const btn = (primary = false): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5, cursor: "pointer", fontSize: 12, fontWeight: 600,
  padding: "7px 11px", borderRadius: 9, whiteSpace: "nowrap",
  border: `1px solid ${primary ? R.accent : R.line}`, background: primary ? R.accent : R.card2, color: primary ? "#fff" : R.inkSoft,
});
const iconBtn: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 8, border: `1px solid ${R.line}`, background: R.card2, color: R.inkSoft, cursor: "pointer", padding: 0, flexShrink: 0 };
const fmtM = (n: number | null) => (n == null ? "—" : `$${(n / 1_000_000).toFixed(2)}M`);
const leaveWork = (y: number, m: number) => `${MONTHS[m] ?? "Jan"} ${y}`;

/** Net worth at the end of a calendar year (its last simulated month), or null. */
function nwAtYear(points: TrajectoryPoint[], year: number): number | null {
  let v: number | null = null;
  for (const p of points) if (Number(String(p.date).split(" ").pop()) === year) v = p.totalNetWorth;
  return v;
}

/** Which scenario the Studio is showing (the app's active scenario). */
export function useActiveScenarioName() {
  const scenarios = useFinancialStore((s) => s.scenarios);
  const activeId = useFinancialStore((s) => s.activeScenarioId);
  return scenarios.find((s) => s.id === activeId)?.name ?? "Plan";
}

/** Switch the Studio between scenarios (each has its own wind-down), make a
 *  variation, and compare scenarios on money and wind-down side by side. */
export function PlansDialog({ onClose, snapshot, liveGoogPrice }: { onClose: () => void; snapshot: FinancialSnapshot; liveGoogPrice: number }) {
  const scenarios = useFinancialStore((s) => s.scenarios);
  const activeId = useFinancialStore((s) => s.activeScenarioId);
  const primaryId = useFinancialStore((s) => s.primaryScenarioId);
  const setActive = useFinancialStore((s) => s.setActiveScenario);
  const duplicate = useFinancialStore((s) => s.duplicateScenario);
  const rename = useFinancialStore((s) => s.renameScenario);
  const remove = useFinancialStore((s) => s.deleteScenario);

  const [view, setView] = useState<"list" | "compare">("list");
  const [newName, setNewName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [picked, setPicked] = useState<string[]>(() => scenarios.slice(0, 3).map((s) => s.id));
  const active = scenarios.find((s) => s.id === activeId);

  const togglePick = (id: string) => setPicked((ps) => (ps.includes(id) ? ps.filter((x) => x !== id) : [...ps, id].slice(-4)));
  const commitDuplicate = () => { if (newName === null) return; duplicate(newName.trim() || undefined); setNewName(null); onClose(); };

  return (
    <div role="dialog" aria-modal="true" aria-label="Scenarios" onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "color-mix(in oklab, #1d241f 42%, transparent)", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        background: R.card, border: `1px solid ${R.line}`, borderRadius: 16, boxShadow: "0 18px 48px -12px rgba(0,0,0,0.3)",
        width: view === "compare" ? "min(1040px, 100%)" : "min(500px, 100%)", maxHeight: "min(90vh, 860px)", display: "flex", flexDirection: "column",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 18px 12px", borderBottom: `1px solid ${R.lineSoft}` }}>
          {view === "compare" && <button onClick={() => setView("list")} aria-label="Back to scenarios" style={iconBtn}><ArrowLeft size={15} /></button>}
          <span style={{ fontFamily: SERIF, fontSize: 19, fontWeight: 600, flex: 1 }}>{view === "compare" ? "Compare scenarios" : "Scenarios"}</span>
          <button onClick={onClose} aria-label="Close" style={{ ...iconBtn, width: 30, height: 30 }}><X size={15} /></button>
        </div>

        <div style={{ overflow: "auto", padding: "14px 18px 18px" }}>
          {view === "list" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <p style={{ margin: 0, fontSize: 12, color: R.inkSoft, lineHeight: 1.5 }}>
                Each scenario has its own wind-down plan, and its exit is the scenario&apos;s <strong>Leave work</strong> date.
                Make a variation to try a different exit or leave, then compare the money and the weeks side by side.
              </p>

              <div style={{ border: `1px solid ${R.line}`, borderRadius: 12, padding: "12px 13px", background: R.card2, display: "flex", flexDirection: "column", gap: 9 }}>
                <div style={label}>Showing now</div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{active?.name ?? "Plan"}</div>
                {newName === null ? (
                  <div><button onClick={() => setNewName(`${active?.name ?? "Plan"} (variation)`)} style={btn(true)}><Copy size={13} />New variation</button></div>
                ) : (
                  <div style={{ display: "flex", gap: 8 }}>
                    <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Variation name"
                      onKeyDown={(e) => { if (e.key === "Enter") commitDuplicate(); if (e.key === "Escape") setNewName(null); }}
                      style={{ flex: 1, minWidth: 0, padding: "7px 10px", borderRadius: 9, border: `1px solid ${R.line}`, background: R.card, color: R.ink, fontSize: 13, fontFamily: "inherit" }} />
                    <button onClick={commitDuplicate} style={btn(true)}>Create</button>
                    <button onClick={() => setNewName(null)} style={btn()}>Cancel</button>
                  </div>
                )}
                <p style={{ margin: 0, fontSize: 11, color: R.inkFaint }}>A variation copies this scenario&apos;s finances and wind-down, so you can change one thing and compare.</p>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={label}>Your scenarios</span>
                  {scenarios.length >= 2 && (
                    <button onClick={() => setView("compare")} disabled={picked.length < 2}
                      style={{ ...btn(true), opacity: picked.length < 2 ? 0.5 : 1, cursor: picked.length < 2 ? "default" : "pointer" }}>
                      <Columns3 size={13} />Compare {picked.length}
                    </button>
                  )}
                </div>
                {scenarios.length >= 2 && <p style={{ margin: 0, fontSize: 11.5, color: R.inkFaint }}>Tick two to four to compare.</p>}
                {scenarios.map((sc) => {
                  const isActive = sc.id === activeId;
                  const cp = sc.config.career_path;
                  return (
                    <div key={sc.id} style={{ display: "flex", alignItems: "center", gap: 9, padding: "9px 10px", borderRadius: 11, border: `1px solid ${isActive ? R.accent : R.line}`, background: isActive ? `color-mix(in oklab, ${R.accent} 7%, ${R.card})` : R.card }}>
                      {scenarios.length >= 2 && (
                        <input type="checkbox" checked={picked.includes(sc.id)} onChange={() => togglePick(sc.id)} aria-label={`Compare ${sc.name}`} style={{ width: 16, height: 16, accentColor: R.accent, flexShrink: 0 }} />
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {renaming?.id === sc.id ? (
                          <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: sc.id, name: e.target.value })} aria-label="Rename scenario"
                            onBlur={() => { if (renaming.name.trim()) rename(sc.id, renaming.name.trim()); setRenaming(null); }}
                            onKeyDown={(e) => { if (e.key === "Enter") { if (renaming.name.trim()) rename(sc.id, renaming.name.trim()); setRenaming(null); } if (e.key === "Escape") setRenaming(null); }}
                            style={{ width: "100%", padding: "4px 7px", borderRadius: 7, border: `1px solid ${R.line}`, background: R.card, color: R.ink, fontSize: 13, fontFamily: "inherit" }} />
                        ) : (
                          <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sc.name}</div>
                        )}
                        <div style={{ fontSize: 11, color: R.inkFaint, marginTop: 2 }}>
                          Leave work {leaveWork(cp.exit_year, cp.exit_month ?? 0)}{sc.id === primaryId ? " · primary" : ""}{isActive ? " · showing" : ""}
                        </div>
                      </div>
                      {!isActive && <button onClick={() => { setActive(sc.id); onClose(); }} style={btn()}>Open</button>}
                      <button onClick={() => setRenaming({ id: sc.id, name: sc.name })} aria-label={`Rename ${sc.name}`} style={iconBtn}><Pencil size={13} /></button>
                      {scenarios.length > 1 && (
                        <button onClick={() => { if (window.confirm(`Delete the scenario "${sc.name}"? This removes its finances and wind-down.`)) { remove(sc.id); setPicked((ps) => ps.filter((x) => x !== sc.id)); } }}
                          aria-label={`Delete ${sc.name}`} style={{ ...iconBtn, color: R.clay }}><Trash2 size={13} /></button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <CompareTable ids={picked} snapshot={snapshot} liveGoogPrice={liveGoogPrice} activeId={activeId} onOpen={(id) => { setActive(id); onClose(); }} />
          )}
        </div>
      </div>
    </div>
  );
}

const ENERGY_HEX: Record<EnergyState, string> = { protected: ENERGY_META.protected.mark, coast: ENERGY_META.coast.mark, flow: ENERGY_META.flow.mark, friction: ENERGY_META.friction.mark };

type Col = { id: string; name: string; leave: string; fiDate: string; nwExit: number | null; nw65: number | null; wd: PlanSummary; trade: Tradeoff | null };

/** One column per scenario: the money (leave date, FI, net worth), the trade
 *  between working weeks and net worth, then the wind-down from today. */
function CompareTable({ ids, snapshot, liveGoogPrice, activeId, onOpen }: {
  ids: string[]; snapshot: FinancialSnapshot; liveGoogPrice: number; activeId: string; onOpen: (id: string) => void;
}) {
  const scenarios = useFinancialStore((s) => s.scenarios);
  const shared = useFinancialStore((s) => s.windDown);
  const cols = useMemo<Col[]>(() => {
    const now = new Date();
    const picked = scenarios.filter((s) => ids.includes(s.id));
    const base = picked.map((sc) => {
      const cp = sc.config.career_path;
      const points = runSimulation(snapshot, sc.config, liveGoogPrice);
      const fi = findIndependencePoint(points);
      const birth = sc.config.birth_year || 1985;
      return {
        id: sc.id, name: sc.name, leave: leaveWork(cp.exit_year, cp.exit_month ?? 0), fiDate: fi?.date ?? "Not reached",
        nwExit: nwAtYear(points, cp.exit_year), nw65: nwAtYear(points, birth + 65),
        wd: summarizePlan(sc.windDown ?? shared ?? DEFAULT_WIND_DOWN, cp.exit_year, now, cp.exit_month ?? 0),
      };
    });
    const t = tradeoffs(base.map((c) => ({ id: c.id, workingWeeks: c.wd.workingWeeksLeft, netWorth: c.nw65 })));
    return base.map((c) => ({ ...c, trade: t[c.id] ?? null }));
  }, [scenarios, ids, snapshot, liveGoogPrice, shared]);
  const refName = cols.find((c) => c.trade?.kind === "reference")?.name;

  type Row = { label: string; hint?: string; get: (c: Col) => number | string; num?: (c: Col) => number | null; better?: "high" | "low"; color?: EnergyState; strong?: boolean };
  const money: Row[] = [
    { label: "Leave work", get: (c) => c.leave },
    { label: "FI reached", get: (c) => c.fiDate },
    { label: "Net worth at exit", get: (c) => fmtM(c.nwExit), num: (c) => c.nwExit, better: "high" },
    { label: "Net worth at 65", get: (c) => fmtM(c.nw65), num: (c) => c.nw65, better: "high" },
    { label: "The trade", hint: refName ? `Extra weeks at work vs ${refName}, and what they add by 65` : "Extra weeks at work, and what they add by 65", get: (c) => formatTradeoff(c.trade, refName), strong: true },
  ];
  const weeks: Row[] = [
    { label: "Working weeks left", hint: "At work before the exit", get: (c) => c.wd.workingWeeksLeft, num: (c) => c.wd.workingWeeksLeft, better: "low" },
    { label: "Protected weeks", hint: "Leave, breaks & holidays ahead", get: (c) => c.wd.ahead.protected, num: (c) => c.wd.ahead.protected, better: "high", color: "protected" },
    { label: "Engaged flow weeks", get: (c) => c.wd.ahead.flow, color: "flow" },
    { label: "Friction weeks", hint: "The draining work", get: (c) => c.wd.ahead.friction, num: (c) => c.wd.ahead.friction, better: "low", color: "friction" },
    { label: "Coast weeks", get: (c) => c.wd.ahead.coast, color: "coast" },
    { label: "Team change", get: (c) => c.wd.teamChange },
    { label: "Manager transition", get: (c) => c.wd.manager },
    { label: "Medical leave", get: (c) => c.wd.leave },
    { label: "Relief leave", get: (c) => c.wd.relief },
    { label: "Your items", get: (c) => c.wd.items },
  ];
  const bestOf = (r: Row): number | null => {
    if (!r.better || !r.num || cols.length < 2) return null;
    const vals = cols.map(r.num).filter((v): v is number => v != null && Number.isFinite(v));
    if (vals.length < 2) return null;
    const target = r.better === "high" ? Math.max(...vals) : Math.min(...vals);
    return vals.every((v) => v === target) ? null : target;
  };
  const cell: React.CSSProperties = { padding: "9px 10px", borderBottom: `1px solid ${R.lineSoft}`, fontSize: 12.5, verticalAlign: "top", fontVariantNumeric: "tabular-nums" };
  const head: React.CSSProperties = { ...cell, position: "sticky", left: 0, background: R.card, zIndex: 1, minWidth: 118, maxWidth: 160 };
  const section = (t: string) => (
    <tr><td colSpan={cols.length + 1} style={{ ...cell, ...label, background: R.card2, position: "sticky", left: 0, paddingTop: 12 }}>{t}</td></tr>
  );
  const renderRows = (rows: Row[]) => rows.map((r) => {
    const b = bestOf(r);
    return (
      <tr key={r.label}>
        <td style={head}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, color: R.ink }}>
            {r.color && <span style={{ width: 8, height: 8, borderRadius: "50%", background: ENERGY_HEX[r.color], flexShrink: 0 }} />}{r.label}
          </div>
          {r.hint && <div style={{ fontSize: 10.5, color: R.inkFaint, marginTop: 2 }}>{r.hint}</div>}
        </td>
        {cols.map((c) => {
          const isBest = b !== null && r.num?.(c) === b;
          return (
            <td key={c.id} style={{ ...cell, fontWeight: isBest || r.strong ? 700 : 500, color: isBest ? R.accentInk : R.ink }}>
              {r.get(c)}{isBest && <span style={{ marginLeft: 6, fontSize: 9.5, fontWeight: 800, letterSpacing: "0.06em", color: R.accentInk }}>BEST</span>}
            </td>
          );
        })}
      </tr>
    );
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
    <CompareInsightsCard
      scenarioIds={ids} snapshot={snapshot} liveGoogPrice={liveGoogPrice}
      palette={{ ink: R.ink, inkSoft: R.inkSoft, inkFaint: R.inkFaint, line: R.line, card: R.card, wash: R.card2, accent: R.accent, accentInk: R.accentInk }}
    />
    <div style={{ overflowX: "auto" }}>
      <table style={{ borderCollapse: "separate", borderSpacing: 0, width: "100%", minWidth: 118 + cols.length * 150 }}>
        <thead>
          <tr>
            <th style={{ ...head, textAlign: "left", ...label }}>Scenario</th>
            {cols.map((c) => (
              <th key={c.id} style={{ ...cell, textAlign: "left", minWidth: 150 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: R.ink }}>{c.name}</div>
                <div style={{ marginTop: 6 }}>
                  {c.id === activeId
                    ? <span style={{ fontSize: 11, fontWeight: 600, color: R.accentInk }}>Showing now</span>
                    : <button onClick={() => onOpen(c.id)} style={{ ...btn(), padding: "4px 9px", fontSize: 11.5 }}>Open</button>}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section("Money")}
          {renderRows(money)}
          {section("Wind-down, from today")}
          <tr>
            <td style={{ ...head, fontWeight: 600, color: R.ink }}>Road to exit</td>
            {cols.map((c) => (
              <td key={c.id} style={cell}>
                <div style={{ display: "flex", gap: 1.5, height: 14 }} title="Each block is a month, coloured by what most of its weeks feel like">
                  {c.wd.road.map((m, j) => <span key={j} title={`${m.month} ${m.year}`} style={{ flex: 1, borderRadius: 2, background: ENERGY_HEX[m.energy] }} />)}
                </div>
              </td>
            ))}
          </tr>
          {renderRows(weeks)}
        </tbody>
      </table>
      <p style={{ margin: "10px 0 0", fontSize: 11, color: R.inkFaint, lineHeight: 1.5 }}>
        Net worth is in today&apos;s dollars from each scenario&apos;s own projection. Week counts run from this week to each scenario&apos;s exit.
        Leave is a planning layer here; it doesn&apos;t change income.
      </p>
    </div>
    </div>
  );
}
