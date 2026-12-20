"use client";
import { useMemo, useState } from "react";
import { Sparkles, RefreshCw } from "lucide-react";
import { useFinancialStore } from "@/store/useFinancialStore";
import type { FinancialSnapshot } from "@/engine/calculator";
import type { CompareInsights } from "@/lib/compareFacts";

export interface InsightsPalette { ink: string; inkSoft: string; inkFaint: string; line: string; card: string; wash: string; accent: string; accentInk: string }

// Results survive closing and reopening the compare view in the same session.
const cache = new Map<string, CompareInsights>();

/** "Analyze with Gemini" for the scenarios being compared: a plain-language read
 *  of what each one buys and costs, the trade-offs, watch-outs and questions. */
export default function CompareInsightsCard({ scenarioIds, snapshot, liveGoogPrice, palette: P }: {
  scenarioIds: string[]; snapshot: FinancialSnapshot; liveGoogPrice: number; palette: InsightsPalette;
}) {
  const scenarios = useFinancialStore((s) => s.scenarios);
  const shared = useFinancialStore((s) => s.windDown);
  const picked = useMemo(() => scenarios.filter((s) => scenarioIds.includes(s.id)), [scenarios, scenarioIds]);
  // Re-key whenever anything that feeds the analysis changes, so a stale read is never shown as current.
  const key = useMemo(() => JSON.stringify(picked.map((s) => [s.id, s.name, s.config, s.windDown ?? shared])), [picked, shared]);
  const [result, setResult] = useState<{ key: string; insights: CompareInsights } | null>(() => (cache.has(key) ? { key, insights: cache.get(key)! } : null));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = result && result.key === key ? result.insights : cache.get(key) ?? null;
  const stale = !!result && result.key !== key && !cache.has(key);

  const run = async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch("/api/compare", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenarios: picked.map((s) => ({ name: s.name, config: s.config, windDown: s.windDown ?? shared })), snapshot, liveGoogPrice }),
      });
      const data = await res.json();
      if (!res.ok || !data.insights) throw new Error(data.detail || data.error || "The analysis didn't come back.");
      cache.set(key, data.insights);
      setResult({ key, insights: data.insights });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  if (picked.length < 2) return null;
  const head: React.CSSProperties = { fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: P.inkFaint, margin: "14px 0 6px" };
  const list = (items: string[]) => (
    <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 5 }}>
      {items.map((t, i) => <li key={i} style={{ fontSize: 13, lineHeight: 1.5, color: P.ink }}>{t}</li>)}
    </ul>
  );

  return (
    <div style={{ border: `1px solid ${P.line}`, borderRadius: 12, background: P.card, padding: "14px 16px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ width: 30, height: 30, borderRadius: 8, background: P.wash, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Sparkles size={15} color={P.accent} /></span>
        <div style={{ flex: 1, minWidth: 160 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: P.ink }}>What the comparison means</div>
          <div style={{ fontSize: 11, color: P.inkFaint }}>Gemini reads the money and the wind-down for {picked.length} scenarios</div>
        </div>
        <button onClick={run} disabled={loading} style={{
          display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 13px", borderRadius: 9, cursor: loading ? "wait" : "pointer",
          border: `1px solid ${P.accent}`, background: current && !stale ? P.card : P.accent, color: current && !stale ? P.accentInk : "#fff", fontSize: 12.5, fontWeight: 700, opacity: loading ? 0.75 : 1,
        }}>
          {loading ? <RefreshCw size={13} style={{ animation: "spin 1s linear infinite" }} /> : <Sparkles size={13} />}
          {loading ? "Analyzing…" : current ? (stale ? "Re-analyze (changed)" : "Re-analyze") : "Analyze with Gemini"}
        </button>
      </div>

      {loading && !current && <p style={{ margin: "12px 0 0", fontSize: 12.5, color: P.inkSoft }}>Running each scenario (with Monte Carlo) and asking Gemini. This takes 10–30 seconds.</p>}
      {error && <p style={{ margin: "12px 0 0", fontSize: 12.5, color: "#b4543a" }}>Couldn&apos;t analyze: {error}</p>}
      {stale && current && <p style={{ margin: "10px 0 0", fontSize: 11.5, color: P.inkFaint }}>These scenarios changed since this read. Re-analyze to update it.</p>}

      {current && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: P.ink, lineHeight: 1.35 }}>{current.headline}</div>
          <p style={{ margin: "6px 0 0", fontSize: 13.5, lineHeight: 1.55, color: P.ink }}>{current.verdict}</p>

          {current.scenarios.length > 0 && (
            <>
              <div style={head}>Each scenario</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
                {current.scenarios.map((s, i) => (
                  <div key={i} style={{ border: `1px solid ${P.line}`, borderRadius: 10, padding: "10px 11px", background: P.wash }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: P.ink }}>{s.name}</div>
                    <div style={{ fontSize: 12.5, lineHeight: 1.5, color: P.ink, marginTop: 4 }}>{s.take}</div>
                    {s.bestIf && <div style={{ fontSize: 11.5, color: P.accentInk, fontWeight: 600, marginTop: 6 }}>Best if: {s.bestIf}</div>}
                  </div>
                ))}
              </div>
            </>
          )}
          {current.tradeoffs.length > 0 && <><div style={head}>The trade-offs</div>{list(current.tradeoffs)}</>}
          {current.watchouts.length > 0 && <><div style={head}>Worth double-checking</div>{list(current.watchouts)}</>}
          {current.questions.length > 0 && <><div style={head}>Questions to decide</div>{list(current.questions)}</>}
          <p style={{ margin: "12px 0 0", fontSize: 10.5, color: P.inkFaint }}>AI-written from the numbers above. A planning aid, not financial advice.</p>
        </div>
      )}
    </div>
  );
}
