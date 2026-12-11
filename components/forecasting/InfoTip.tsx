"use client";
import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { R } from "./reclaimTheme";

/** A small (i) button that opens a short explanation. Tap outside or press Escape
 *  to close. The popover anchors to the nearest positioned ancestor, so put it
 *  in a `position: relative` row (e.g. a header bar). */
export function InfoTip({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <span ref={ref} style={{ display: "inline-flex" }}>
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen((v) => !v)} style={{
        display: "inline-flex", alignItems: "center", justifyContent: "center", width: 28, height: 28, borderRadius: 999,
        border: `1px solid ${open ? R.accent : R.line}`, background: open ? `color-mix(in oklab, ${R.accent} 12%, ${R.card})` : R.card,
        color: open ? R.accentInk : R.inkSoft, cursor: "pointer", padding: 0,
      }}><Info size={15} /></button>
      {open && (
        <span role="tooltip" style={{
          position: "absolute", top: "calc(100% + 8px)", left: 0, zIndex: 20, width: "min(440px, 100%)",
          padding: "11px 13px", borderRadius: 12, background: R.card2, border: `1px solid ${R.line}`,
          boxShadow: "0 8px 24px rgba(26,38,32,0.14)", fontSize: 12.5, lineHeight: 1.5, color: R.inkSoft,
        }}>{children}</span>
      )}
    </span>
  );
}
