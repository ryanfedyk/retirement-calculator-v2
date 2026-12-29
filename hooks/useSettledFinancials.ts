"use client";
import { useEffect, useState } from "react";
import { useFinancialStore } from "@/store/useFinancialStore";
import type { FinancialSnapshot, SimulationConfiguration } from "@/engine/calculator";

export interface SettledFinancials {
  snapshot: FinancialSnapshot;
  config: SimulationConfiguration;
}

/** True while the user is typing into a text-like field (or dragging a slider). */
function isEditingField(): boolean {
  if (typeof document === "undefined") return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === "TEXTAREA" || el.isContentEditable) return true;
  if (el.tagName !== "INPUT") return false;
  const type = (el as HTMLInputElement).type;
  return !["checkbox", "radio", "button", "submit", "reset", "file", "color"].includes(type);
}

/**
 * The plan's snapshot + config for the heavy projection code (simulations, FI
 * scans, charts). While the user is typing in a field, changes are held until
 * they pause for `delay` ms, so a keystroke paints instantly instead of waiting
 * on hundreds of milliseconds of recalculation. Other changes (toggles, scenario
 * switches, buttons) apply immediately.
 *
 * It subscribes to the store directly, so the calling component re-renders only
 * when the settled value changes, not on every keystroke.
 */
export function useSettledFinancials(delay = 300): SettledFinancials {
  const [value, setValue] = useState<SettledFinancials>(() => {
    const s = useFinancialStore.getState();
    return { snapshot: s.snapshot, config: s.config };
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      const s = useFinancialStore.getState();
      setValue((prev) =>
        prev.snapshot === s.snapshot && prev.config === s.config ? prev : { snapshot: s.snapshot, config: s.config },
      );
    };
    // Catch anything that changed between the first render and this effect.
    apply();
    const unsub = useFinancialStore.subscribe((s, prev) => {
      if (s.snapshot === prev.snapshot && s.config === prev.config) return;
      if (timer) clearTimeout(timer);
      if (isEditingField()) timer = setTimeout(apply, delay);
      else { timer = undefined; apply(); }
    });
    return () => { if (timer) clearTimeout(timer); unsub(); };
  }, [delay]);

  return value;
}
