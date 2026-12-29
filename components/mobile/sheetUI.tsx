"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { C } from "@/config/colors";

// Shared touch-friendly primitives for the mobile bottom sheets (ConfigSheet =
// "Scenario plan", FinancesOverlay = "Your finances"). fontSize 16 on inputs
// avoids iOS auto-zoom.

export const money = (n: number) => `$${Math.round(n).toLocaleString()}`;

export const inputStyle: React.CSSProperties = {
  width: "100%", boxSizing: "border-box", border: `1px solid ${C.border}`,
  borderRadius: 10, padding: "11px 12px", fontSize: 16, color: C.ink,
  background: C.bgCard, outline: "none",
};
export const labelStyle: React.CSSProperties = {
  fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em",
  color: C.inkSoft, display: "block", marginBottom: 6,
};

// ── Density ───────────────────────────────────────────────────────────────────
// "touch" (default) is the phone bottom sheet. "desktop" is the Your-finances
// dialog on a computer: the same cards, sized for a mouse. Every card in that
// dialog (these primitives and LeftPanel's own) reads this, so they match.
export type SheetDensity = "touch" | "desktop";
export const SheetDensityContext = createContext<SheetDensity>("touch");
export const useSheetDensity = () => useContext(SheetDensityContext);

export const desktopInputStyle: React.CSSProperties = {
  ...inputStyle, borderRadius: 8, padding: "8px 10px", fontSize: 13,
};
export const desktopLabelStyle: React.CSSProperties = {
  ...labelStyle, fontSize: 10, letterSpacing: "0.07em", marginBottom: 5,
};
/** Input and label styles for the current density. */
export function useSheetStyles() {
  const d = useSheetDensity();
  return d === "desktop"
    ? { input: desktopInputStyle, label: desktopLabelStyle, fieldGap: 12, affix: 13 }
    : { input: inputStyle, label: labelStyle, fieldGap: 14, affix: 16 };
}

/** Small heading that groups the cards ("Cash flow", "Balance sheet"). */
export function GroupLabel({ children, first }: { children: React.ReactNode; first?: boolean }) {
  return (
    <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.09em", color: C.inkFaint, margin: `${first ? 4 : 18}px 2px 8px` }}>
      {children}
    </div>
  );
}

/** The header row shared by every card in Your finances (and the mobile sheets). */
export function CardHeader({ title, accent, summary, open, onClick }: {
  title: string; accent: string; summary?: React.ReactNode; open: boolean; onClick: () => void;
}) {
  const desk = useSheetDensity() === "desktop";
  return (
    <button onClick={onClick} aria-expanded={open} style={{
      width: "100%", display: "flex", alignItems: "center", gap: 10,
      padding: desk ? "13px 14px" : "16px", background: "transparent", border: "none", cursor: "pointer", textAlign: "left",
    }}>
      <span style={{ width: desk ? 3 : 4, height: desk ? 16 : 18, borderRadius: 2, background: accent, flexShrink: 0 }} />
      <span style={{ fontSize: desk ? 14 : 15, fontWeight: 600, color: C.ink, flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</span>
      {summary != null && summary !== "" && (
        <span style={{ fontSize: desk ? 13 : 14, color: open ? C.inkFaint : C.inkSoft, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", flexShrink: 0 }}>{summary}</span>
      )}
      <ChevronDown size={desk ? 15 : 18} color={C.inkSoft} style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
    </button>
  );
}

/** The card shell around CardHeader + body. */
export function CardShell({ open, children, header }: { open: boolean; header: React.ReactNode; children: React.ReactNode }) {
  const desk = useSheetDensity() === "desktop";
  return (
    <div style={{ borderRadius: desk ? 12 : 16, border: `1px solid ${C.border}`, background: C.bgCard, marginBottom: desk ? 8 : 10, overflow: "hidden" }}>
      {header}
      {open && <div style={{ padding: desk ? "2px 14px 16px" : "0 16px 18px" }}>{children}</div>}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const st = useSheetStyles();
  return <div style={{ marginBottom: st.fieldGap }}><span style={st.label}>{label}</span>{children}</div>;
}

export function Num({ value, onChange, step = 1, prefix, suffix }: { value: number; onChange: (v: number) => void; step?: number; prefix?: string; suffix?: string }) {
  // Local buffer while focused so the field can be fully cleared (a controlled
  // value={0} otherwise snaps back to "0" and the leading zero can't be erased).
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState<string>(String(value));
  useEffect(() => { if (!focused) setText(String(value)); }, [value, focused]);
  const st = useSheetStyles();
  const pad = st.affix === 16 ? 12 : 10;
  return (
    <div style={{ position: "relative" }}>
      {prefix && <span style={{ position: "absolute", left: pad, top: "50%", transform: "translateY(-50%)", color: C.inkFaint, fontSize: st.affix }}>{prefix}</span>}
      <input type="number" inputMode="decimal" step={step} value={focused ? text : String(value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={e => { setText(e.target.value); onChange(e.target.value === "" ? 0 : +e.target.value); }}
        style={{ ...st.input, paddingLeft: prefix ? pad + 14 : pad, paddingRight: suffix ? pad + 18 : pad }} />
      {suffix && <span style={{ position: "absolute", right: pad, top: "50%", transform: "translateY(-50%)", color: C.inkFaint, fontSize: st.affix }}>{suffix}</span>}
    </div>
  );
}

export function TextInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const st = useSheetStyles();
  return <input value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} style={st.input} />;
}

export function Toggle({ on, onChange, label, color = C.teal }: { on: boolean; onChange: (v: boolean) => void; label: string; color?: string }) {
  return (
    <button onClick={() => onChange(!on)} style={{
      display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%",
      padding: "13px 14px", borderRadius: 12, marginBottom: 8,
      border: `1px solid ${on ? color : C.border}`, background: on ? `${color}14` : C.bgCard, cursor: "pointer",
    }}>
      <span style={{ fontSize: 14, fontWeight: 600, color: on ? color : C.inkMid }}>{label}</span>
      <span style={{ width: 42, height: 24, borderRadius: 999, padding: 2, background: on ? color : C.border, display: "flex", justifyContent: on ? "flex-end" : "flex-start", transition: "all 0.2s" }}>
        <span style={{ width: 20, height: 20, borderRadius: "50%", background: "white", boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
      </span>
    </button>
  );
}

export function Two({ children }: { children: React.ReactNode }) {
  return <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>{children}</div>;
}

// ── Accordion section ─────────────────────────────────────────────────────────
export function Section({ title, accent, openId, setOpenId, id, summary, children }: {
  title: string; accent: string; openId: string | null; setOpenId: (v: string | null) => void; id: string;
  summary?: React.ReactNode; children: React.ReactNode;
}) {
  const open = openId === id;
  return (
    <CardShell open={open} header={<CardHeader title={title} accent={accent} summary={summary} open={open} onClick={() => setOpenId(open ? null : id)} />}>
      {children}
    </CardShell>
  );
}
