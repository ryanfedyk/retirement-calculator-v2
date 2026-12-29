"use client";
import { C } from "@/config/colors";
import { travelMonthlyAt, type SimulationConfiguration } from "@/engine/calculator";

type Spending = SimulationConfiguration["spending"];
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** Travel budget: its own monthly number, a separate empty-nest number, and an
 *  optional age curve (peak years, then a taper), with a preview of the result. */
export default function TravelBudgetEditor({ sp, onChange, birthYear, hasKids, currentYear }: {
  sp: Spending; onChange: (u: Partial<Spending>) => void; birthYear: number; hasKids: boolean; currentYear: number;
}) {
  const label: React.CSSProperties = { fontSize: 10, fontWeight: 600, color: C.inkSoft, marginBottom: 3, display: "block" };
  const input: React.CSSProperties = { width: "100%", padding: "6px 8px", borderRadius: 6, border: `1px solid ${C.border}`, background: C.bgCard, color: C.ink, fontSize: 12, fontVariantNumeric: "tabular-nums" };
  const num = (v: string) => Math.max(0, +v || 0);
  const curveOn = sp.travel_curve !== false;
  const useNest = hasKids && sp.use_empty_nest !== false;
  const nestYear = sp.empty_nest_year ?? 3000;

  // Preview: monthly travel from this year to age 90.
  const startAge = Math.max(18, currentYear - birthYear);
  const pts: { age: number; v: number }[] = [];
  for (let age = startAge; age <= 90; age++) pts.push({ age, v: travelMonthlyAt(sp, age, useNest && birthYear + age >= nestYear) });
  const max = Math.max(1, ...pts.map((p) => p.v));
  const W = 260, H = 54;
  const x = (i: number) => (pts.length > 1 ? (i / (pts.length - 1)) * W : 0);
  const y = (v: number) => H - 4 - (v / max) * (H - 10);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const peakPt = pts.reduce((a, b) => (b.v > a.v ? b : a), pts[0] ?? { age: startAge, v: 0 });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "grid", gridTemplateColumns: useNest ? "1fr 1fr" : "1fr", gap: 8 }}>
        <div><span style={label}>Travel ($/mo)</span>
          <input type="number" step={250} value={sp.travel_monthly ?? 0} style={input} onChange={(e) => onChange({ travel_monthly: num(e.target.value) })} /></div>
        {useNest && (
          <div><span style={label}>Empty-nest travel ($/mo)</span>
            <input type="number" step={250} value={sp.travel_empty_nest_monthly ?? sp.travel_monthly ?? 0} style={input} onChange={(e) => onChange({ travel_empty_nest_monthly: num(e.target.value) })} /></div>
        )}
      </div>
      <div style={{ fontSize: 9, color: C.inkFaint, lineHeight: 1.5 }}>
        Separate from monthly lifestyle spend{useNest ? `; switches to the empty-nest amount in ${nestYear}` : ""}. Today&apos;s dollars.
      </div>

      <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11.5, color: C.inkMid, cursor: "pointer" }}>
        <input type="checkbox" checked={curveOn} onChange={(e) => onChange({ travel_curve: e.target.checked })} style={{ accentColor: C.teal }} />
        Shape it by age (a peak, then a taper)
      </label>
      {curveOn && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
            <div><span style={label}>Peak from age</span>
              <input type="number" value={sp.travel_peak_start_age ?? 50} style={input} onChange={(e) => onChange({ travel_peak_start_age: num(e.target.value) })} /></div>
            <div><span style={label}>Peak to age</span>
              <input type="number" value={sp.travel_peak_end_age ?? 59} style={input} onChange={(e) => onChange({ travel_peak_end_age: num(e.target.value) })} /></div>
            <div><span style={label}>Peak level (%)</span>
              <input type="number" step={5} value={sp.travel_peak_pct ?? 125} style={input} onChange={(e) => onChange({ travel_peak_pct: num(e.target.value) })} /></div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div><span style={label}>Tapers down by age</span>
              <input type="number" value={sp.travel_taper_end_age ?? 70} style={input} onChange={(e) => onChange({ travel_taper_end_age: num(e.target.value) })} /></div>
            <div><span style={label}>Then settles at (%)</span>
              <input type="number" step={5} value={sp.travel_late_pct ?? 25} style={input} onChange={(e) => onChange({ travel_late_pct: num(e.target.value) })} /></div>
          </div>
        </>
      )}

      {(sp.travel_monthly ?? 0) > 0 && pts.length > 1 && (
        <div style={{ border: `1px solid ${C.borderSoft}`, borderRadius: 8, padding: "8px 10px", background: C.bg }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: C.inkSoft, marginBottom: 4 }}>
            <span>Travel by age</span>
            <span>Peak {money(peakPt.v)}/mo at {peakPt.age}</span>
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" aria-label="Travel budget by age">
            <path d={`${path} L${W},${H} L0,${H} Z`} fill={C.tealWash} />
            <path d={path} fill="none" stroke={C.teal} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
          </svg>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: C.inkFaint, marginTop: 2 }}>
            <span>Age {startAge} · {money(pts[0].v)}</span><span>Age 90 · {money(pts[pts.length - 1].v)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
