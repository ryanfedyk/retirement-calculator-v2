"use client";
import { useMemo, useState } from "react";
import { X, Check, Pencil, Trash2, ArrowLeft, Columns3 } from "lucide-react";
import { useFinancialStore } from "@/store/useFinancialStore";
import { ENERGY_META, type EnergyState } from "@/lib/windDown/model";
import { samePlan, summarizePlan, suggestPlanName, type PlanSummary } from "@/lib/windDown/plans";
import { R, SERIF } from "./reclaimTheme";

const label: React.CSSProperties = { fontSize: 10.5, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: R.inkFaint };
const btn = (primary = false): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5, cursor: "pointer", fontSize: 12, fontWeight: 600,
  padding: "7px 11px", borderRadius: 9, whiteSpace: "nowrap",
  border: `1px solid ${primary ? R.accent : R.line}`, background: primary ? R.accent : R.card2, color: primary ? "#fff" : R.inkSoft,
});
const iconBtn: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 8, border: `1px solid ${R.line}`, background: R.card2, color: R.inkSoft, cursor: "pointer", padding: 0, flexShrink: 0 };
const fmtDate = (t: number) => (t ? new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");

/** The quick-bar button: shows which saved plan you're on, and whether it has unsaved edits. */
export function usePlanStatus() {
  const st = useFinancialStore((s) => s.windDown);
  const plans = useFinancialStore((s) => s.windDownPlans) ?? [];
  const planId = useFinancialStore((s) => s.windDownPlanId);
  const current = plans.find((p) => p.id === planId) ?? null;
  const edited = current ? !samePlan(current.state, st) : true;
  return { current, edited, count: plans.length };
}

/** Save, switch between and compare named Wind-Down plans. */
export function PlansDialog({ onClose }: { onClose: () => void }) {
  const st = useFinancialStore((s) => s.windDown);
  const plans = useFinancialStore((s) => s.windDownPlans) ?? [];
  const exitYear = useFinancialStore((s) => s.config.career_path.exit_year);
  const save = useFinancialStore((s) => s.saveWindDownPlan);
  const load = useFinancialStore((s) => s.loadWindDownPlan);
  const rename = useFinancialStore((s) => s.renameWindDownPlan);
  const remove = useFinancialStore((s) => s.deleteWindDownPlan);
  const { current, edited } = usePlanStatus();

  const [view, setView] = useState<"list" | "compare">("list");
  const [newName, setNewName] = useState<string | null>(null);     // non-null while "save as new" is open
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [picked, setPicked] = useState<string[]>(() => plans.slice(0, 3).map((p) => p.id));

  const togglePick = (id: string) => setPicked((ps) => (ps.includes(id) ? ps.filter((x) => x !== id) : [...ps, id].slice(-4)));
  const confirmDiscard = () => !edited || !current || window.confirm(`You have unsaved changes to "${current.name}". Load another plan and discard them?`);
  const doLoad = (id: string) => { if (id !== current?.id || edited) { if (!confirmDiscard()) return; } load(id); onClose(); };
  const startSaveAs = () => setNewName(suggestPlanName(st, plans));
  const commitSaveAs = () => { if (newName === null) return; save({ name: newName, asNew: true }); setNewName(null); };

  return (
    <div role="dialog" aria-modal="true" aria-label="Saved plans" onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "color-mix(in oklab, #1d241f 42%, transparent)", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        background: R.card, border: `1px solid ${R.line}`, borderRadius: 16, boxShadow: "0 18px 48px -12px rgba(0,0,0,0.3)",
        width: view === "compare" ? "min(980px, 100%)" : "min(480px, 100%)", maxHeight: "min(88vh, 820px)", display: "flex", flexDirection: "column",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 18px 12px", borderBottom: `1px solid ${R.lineSoft}` }}>
          {view === "compare" && <button onClick={() => setView("list")} aria-label="Back to plans" style={iconBtn}><ArrowLeft size={15} /></button>}
          <span style={{ fontFamily: SERIF, fontSize: 19, fontWeight: 600, flex: 1 }}>{view === "compare" ? "Compare plans" : "Saved plans"}</span>
          <button onClick={onClose} aria-label="Close" style={{ ...iconBtn, width: 30, height: 30 }}><X size={15} /></button>
        </div>

        <div style={{ overflow: "auto", padding: "14px 18px 18px" }}>
          {view === "list" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {/* The plan you're editing now */}
              <div style={{ border: `1px solid ${R.line}`, borderRadius: 12, padding: "12px 13px", background: R.card2, display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={label}>Editing now</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 15, fontWeight: 600 }}>{current ? current.name : "Unsaved plan"}</span>
                  <span style={{ fontSize: 11.5, color: edited ? R.clay : R.accentInk, fontWeight: 600 }}>
                    {current ? (edited ? "Unsaved changes" : "Saved") : "Changes are kept automatically, but not as a named plan"}
                  </span>
                </div>
                {newName === null ? (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {current && <button onClick={() => save()} disabled={!edited} style={{ ...btn(true), opacity: edited ? 1 : 0.5, cursor: edited ? "pointer" : "default" }}><Check size={13} />Save changes</button>}
                    <button onClick={startSaveAs} style={btn(!current)}>{current ? "Save as new plan" : "Save as a plan"}</button>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 8 }}>
                    <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Plan name"
                      onKeyDown={(e) => { if (e.key === "Enter") commitSaveAs(); if (e.key === "Escape") setNewName(null); }}
                      style={{ flex: 1, minWidth: 0, padding: "7px 10px", borderRadius: 9, border: `1px solid ${R.line}`, background: R.card, color: R.ink, fontSize: 13, fontFamily: "inherit" }} />
                    <button onClick={commitSaveAs} style={btn(true)}>Save</button>
                    <button onClick={() => setNewName(null)} style={btn()}>Cancel</button>
                  </div>
                )}
              </div>

              {/* Saved plans */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={label}>Your plans</span>
                  {plans.length >= 2 && (
                    <button onClick={() => setView("compare")} disabled={picked.length < 2}
                      style={{ ...btn(true), opacity: picked.length < 2 ? 0.5 : 1, cursor: picked.length < 2 ? "default" : "pointer" }}>
                      <Columns3 size={13} />Compare {picked.length}
                    </button>
                  )}
                </div>
                {plans.length === 0 && <p style={{ margin: 0, fontSize: 12, color: R.inkFaint, lineHeight: 1.5 }}>Save the plan you&apos;re editing to keep it. Save a few versions (an early team change, a second leave, a later exit) and compare them side by side.</p>}
                {plans.length >= 2 && <p style={{ margin: 0, fontSize: 11.5, color: R.inkFaint }}>Tick two to four plans to compare.</p>}
                {plans.map((p) => {
                  const isCurrent = p.id === current?.id;
                  const isPicked = picked.includes(p.id);
                  return (
                    <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 9, padding: "9px 10px", borderRadius: 11, border: `1px solid ${isCurrent ? R.accent : R.line}`, background: isCurrent ? `color-mix(in oklab, ${R.accent} 7%, ${R.card})` : R.card }}>
                      {plans.length >= 2 && (
                        <input type="checkbox" checked={isPicked} onChange={() => togglePick(p.id)} aria-label={`Compare ${p.name}`} style={{ width: 16, height: 16, accentColor: R.accent, flexShrink: 0 }} />
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {renaming?.id === p.id ? (
                          <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: p.id, name: e.target.value })} aria-label="Rename plan"
                            onBlur={() => { rename(p.id, renaming.name); setRenaming(null); }}
                            onKeyDown={(e) => { if (e.key === "Enter") { rename(p.id, renaming.name); setRenaming(null); } if (e.key === "Escape") setRenaming(null); }}
                            style={{ width: "100%", padding: "4px 7px", borderRadius: 7, border: `1px solid ${R.line}`, background: R.card, color: R.ink, fontSize: 13, fontFamily: "inherit" }} />
                        ) : (
                          <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</div>
                        )}
                        <div style={{ fontSize: 11, color: R.inkFaint, marginTop: 2 }}>{isCurrent ? (edited ? "Open · unsaved changes" : "Open") : `Saved ${fmtDate(p.savedAt)}`}</div>
                      </div>
                      {!isCurrent && <button onClick={() => doLoad(p.id)} style={btn()}>Open</button>}
                      <button onClick={() => setRenaming({ id: p.id, name: p.name })} aria-label={`Rename ${p.name}`} style={iconBtn}><Pencil size={13} /></button>
                      <button onClick={() => { if (window.confirm(`Delete "${p.name}"?`)) { remove(p.id); setPicked((ps) => ps.filter((x) => x !== p.id)); } }} aria-label={`Delete ${p.name}`} style={{ ...iconBtn, color: R.clay }}><Trash2 size={13} /></button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <CompareTable
              plans={plans.filter((p) => picked.includes(p.id))}
              exitYear={exitYear}
              currentId={current?.id ?? null}
              onOpen={(id) => doLoad(id)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

const ENERGY_HEX: Record<EnergyState, string> = { protected: ENERGY_META.protected.mark, coast: ENERGY_META.coast.mark, flow: ENERGY_META.flow.mark, friction: ENERGY_META.friction.mark };

/** Side-by-side comparison: one column per plan, from today forward. The best
 *  value in each "more is better" / "less is better" row is highlighted. */
function CompareTable({ plans, exitYear, currentId, onOpen }: {
  plans: { id: string; name: string; state: Parameters<typeof summarizePlan>[0] }[];
  exitYear: number; currentId: string | null; onOpen: (id: string) => void;
}) {
  const sums = useMemo(() => plans.map((p) => summarizePlan(p.state, exitYear)), [plans, exitYear]);
  type Row = { label: string; hint?: string; get: (s: PlanSummary) => number | string; better?: "high" | "low"; color?: EnergyState };
  const rows: Row[] = [
    { label: "Protected weeks", hint: "Leave, breaks & holidays ahead", get: (s) => s.ahead.protected, better: "high", color: "protected" },
    { label: "Engaged flow weeks", hint: "The good hard work", get: (s) => s.ahead.flow, color: "flow" },
    { label: "Friction weeks", hint: "The draining work", get: (s) => s.ahead.friction, better: "low", color: "friction" },
    { label: "Coast weeks", get: (s) => s.ahead.coast, color: "coast" },
    { label: "Working weeks left", hint: "At work before the exit", get: (s) => s.workingWeeksLeft, better: "low" },
    { label: "Team change", get: (s) => s.teamChange },
    { label: "Manager transition", get: (s) => s.manager },
    { label: "Medical leave", get: (s) => s.leave },
    { label: "Relief leave", get: (s) => s.relief },
    { label: "Exit", get: (s) => s.exit },
    { label: "Your items", get: (s) => s.items },
  ];
  const best = (r: Row) => {
    if (!r.better || sums.length < 2) return null;
    const vals = sums.map((s) => r.get(s) as number);
    const target = r.better === "high" ? Math.max(...vals) : Math.min(...vals);
    return vals.every((v) => v === target) ? null : target;
  };
  const cell: React.CSSProperties = { padding: "9px 10px", borderBottom: `1px solid ${R.lineSoft}`, fontSize: 12.5, verticalAlign: "top", fontVariantNumeric: "tabular-nums" };
  const head: React.CSSProperties = { ...cell, position: "sticky", left: 0, background: R.card, zIndex: 1, minWidth: 112, maxWidth: 150 };

  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ borderCollapse: "separate", borderSpacing: 0, width: "100%", minWidth: 112 + plans.length * 136 }}>
        <thead>
          <tr>
            <th style={{ ...head, textAlign: "left", ...label }}>From today</th>
            {plans.map((p) => (
              <th key={p.id} style={{ ...cell, textAlign: "left", minWidth: 136 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: R.ink }}>{p.name}</div>
                <div style={{ marginTop: 6 }}>
                  {p.id === currentId
                    ? <span style={{ fontSize: 11, fontWeight: 600, color: R.accentInk }}>Open now</span>
                    : <button onClick={() => onOpen(p.id)} style={{ ...btn(), padding: "4px 9px", fontSize: 11.5 }}>Open</button>}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style={{ ...head, ...label }}>Road to exit</td>
            {sums.map((s, i) => (
              <td key={plans[i].id} style={cell}>
                <div style={{ display: "flex", gap: 1.5, height: 14 }} title="Each block is a month, coloured by what most of its weeks feel like">
                  {s.road.map((m, j) => <span key={j} title={`${m.month} ${m.year}`} style={{ flex: 1, borderRadius: 2, background: ENERGY_HEX[m.energy] }} />)}
                </div>
              </td>
            ))}
          </tr>
          {rows.map((r) => {
            const b = best(r);
            return (
              <tr key={r.label}>
                <td style={head}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, color: R.ink }}>
                    {r.color && <span style={{ width: 8, height: 8, borderRadius: "50%", background: ENERGY_HEX[r.color], flexShrink: 0 }} />}{r.label}
                  </div>
                  {r.hint && <div style={{ fontSize: 10.5, color: R.inkFaint, marginTop: 2 }}>{r.hint}</div>}
                </td>
                {sums.map((s, i) => {
                  const v = r.get(s);
                  const isBest = b !== null && v === b;
                  return (
                    <td key={plans[i].id} style={{ ...cell, fontWeight: isBest ? 700 : 500, color: isBest ? R.accentInk : R.ink }}>
                      {v}{isBest && <span style={{ marginLeft: 6, fontSize: 9.5, fontWeight: 800, letterSpacing: "0.06em", color: R.accentInk }}>BEST</span>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p style={{ margin: "10px 0 0", fontSize: 11, color: R.inkFaint }}>Week counts run from this week to each plan&apos;s exit.</p>
    </div>
  );
}
