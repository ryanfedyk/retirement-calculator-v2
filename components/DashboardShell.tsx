"use client";
import { useState, useEffect, useRef } from "react";
import { useHorizonProfile } from "@/config/horizonConfig";
import { C } from "@/config/colors";
import Header, { type AppView } from "@/components/Header";
import CountdownStrip        from "@/components/CountdownStrip";
import PriceTicker           from "@/components/finance/PriceTicker";
import ScenariosHub          from "@/components/ScenariosHub";
import FinancesOverlay       from "@/components/finance/FinancesOverlay";
import AllocationOverlay      from "@/components/finance/AllocationOverlay";
import { useIsMobile }       from "@/hooks/useIsMobile";
import { useLivePrices }     from "@/hooks/useLivePrices";
import MobileApp             from "@/components/mobile/MobileApp";
import { useRetirementDate } from "@/hooks/useRetirementDate";
import FlightMap             from "@/components/FlightMap";
import ForecastingHub        from "@/components/forecasting/ForecastingHub";
import ForecastingSubpage    from "@/components/forecasting/ForecastingSubpage";
import { type ToolId }       from "@/components/forecasting/ForecastingHub";
import FinancialDashboard    from "@/components/finance/FinancialDashboard";
import LifeEventsFab         from "@/components/forecasting/LifeEventsFab";
import SettingsPanel         from "@/components/SettingsPanel";
import ScenarioReportModal   from "@/components/ScenarioReportModal";
import PartnerAlignment      from "@/components/partner/PartnerAlignment";
import { useFinancialStore } from "@/store/useFinancialStore";
import { useUIStore } from "@/store/useUIStore";
import { usePartnerStore } from "@/store/usePartnerStore";
import { decodeAnswers } from "@/lib/partnerAlignment";
import { useBackLayer } from "@/lib/backNav";
import { useMonthlyPlanSnapshot } from "@/hooks/useMonthlyPlanSnapshot";

export default function DashboardShell() {
  const { retirementDate } = useRetirementDate();
  const { user } = useHorizonProfile();
  const { snapshot, config, activeScenarioId, primaryScenarioId, setActiveScenario } = useFinancialStore();
  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const setSettingsOpen = useUIStore((s) => s.setSettingsOpen);
  const financesOpen = useUIStore((s) => s.financesOpen);
  const setFinancesOpen = useUIStore((s) => s.setFinancesOpen);
  const compareOpen = useUIStore((s) => s.compareOpen);
  const setCompareOpen = useUIStore((s) => s.setCompareOpen);
  const partnerOpen = useUIStore((s) => s.partnerOpen);
  const setPartnerOpen = useUIStore((s) => s.setPartnerOpen);
  const allocationOpen = useUIStore((s) => s.allocationOpen);
  const setAllocationOpen = useUIStore((s) => s.setAllocationOpen);
  const planPanelOpen = useUIStore((s) => s.planPanelOpen);
  const setPlanPanelOpen = useUIStore((s) => s.setPlanPanelOpen);
  const reportScenarioId = useUIStore((s) => s.reportScenarioId);
  const closeReport = useUIStore((s) => s.closeReport);
  // The active scenario's remembered view (Trajectory/Reclaim), so returning to a
  // scenario lands you where you left it.
  const appView = useUIStore((s) => s.viewByScenario[activeScenarioId] ?? "financial");
  const setScenarioView = useUIStore((s) => s.setScenarioView);
  const setAppView = (v: AppView) => setScenarioView(activeScenarioId, v);
  const isMobile = useIsMobile();
  const prices = useLivePrices({ enabled: !isMobile });
  // The forecasting tool open as a header-preserving subpage (desktop). Null =
  // the hub of cards. Persisted per scenario (useUIStore) so a refresh inside a
  // tool keeps you there; cleared whenever you leave the forecasting view.
  const forecastTool = useUIStore((s) => (s.forecastToolByScenario[activeScenarioId] ?? null) as ToolId | null);
  const setForecastToolForScenario = useUIStore((s) => s.setForecastToolForScenario);
  const setForecastTool = (t: ToolId | null) => setForecastToolForScenario(activeScenarioId, t);
  useEffect(() => { if (appView !== "forecasting" && forecastTool) setForecastTool(null); }, [appView]); // eslint-disable-line react-hooks/exhaustive-deps
  // Capture a monthly snapshot of the primary plan for the Finances history trail.
  useMonthlyPlanSnapshot(prices.livePrices);

  // Land in the primary "home" scenario on first load, not wherever the active
  // pointer was last left.
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current) return;
    landed.current = true;
    if (primaryScenarioId && primaryScenarioId !== activeScenarioId) setActiveScenario(primaryScenarioId);
  }, [primaryScenarioId, activeScenarioId, setActiveScenario]);

  const goHome = () => { setCompareOpen(false); if (primaryScenarioId) setActiveScenario(primaryScenarioId); };

  // A partner who opens a shared "?align=" link: load their partner's answers
  // into the local "partner" slot and open the alignment overlay so they can add
  // theirs and see the comparison. Runs once; then strips the param from the URL.
  const alignHandled = useRef(false);
  useEffect(() => {
    if (alignHandled.current) return;
    alignHandled.current = true;
    const params = new URLSearchParams(window.location.search);
    const a = params.get("align");
    if (!a) return;
    const decoded = decodeAnswers(a);
    if (decoded) { usePartnerStore.getState().loadPartner(decoded); useUIStore.getState().setPartnerOpen(true); }
    params.delete("align");
    const qs = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
  }, []);

  // Let the browser Back button step back through the in-memory navigation the
  // way a normal web page would: overlays close top-most first, then the plan
  // panel, the Reclaim tool subpage, the Reclaim tab (back to Trajectory), and
  // finally the Compare destination. Each layer is gated on `!isMobile` so it
  // contributes nothing when MobileApp (below) owns the same surfaces.
  const dt = !isMobile;
  useBackLayer("d:report",    100, dt && reportScenarioId != null,          closeReport);
  useBackLayer("d:settings",   95, dt && settingsOpen,                       () => setSettingsOpen(false));
  useBackLayer("d:finances",   92, dt && financesOpen,                       () => setFinancesOpen(false));
  useBackLayer("d:allocation", 91, dt && allocationOpen,                     () => setAllocationOpen(false));
  useBackLayer("d:partner",    90, dt && partnerOpen,                        () => setPartnerOpen(false));
  useBackLayer("d:planPanel",  80, dt && planPanelOpen,                      () => setPlanPanelOpen(false));
  useBackLayer("d:tool",       50, dt && appView === "forecasting" && !!forecastTool, () => setForecastTool(null));
  useBackLayer("d:tab",        20, dt && appView === "forecasting",          () => setAppView("financial"));
  useBackLayer("d:compare",    10, dt && compareOpen,                        () => setCompareOpen(false));

  if (isMobile) return <MobileApp />;

  // When a forecasting tool is open as a subpage, pin the shell to the viewport
  // and let the tool scroll internally — so the app header stays put and nothing
  // falls off the bottom.
  const toolSubpage = appView === "forecasting" && !!forecastTool;
  // The Financial view is a fixed full-height dashboard (its panels scroll
  // internally), so pin the whole shell to the viewport there too. Otherwise the
  // shell is `min-h-screen` and the header (sticky) + countdown + dashboard could
  // sum a few px past 100vh, giving the page a sliver of scroll — trackpad
  // overscroll then slides the non-sticky countdown strip up under the sticky
  // header, so it looks like it "shrinks" and de-centers. Pinning removes that
  // slack entirely. Compare (ScenariosHub) and the forecasting hub still scroll.
  const pinned = !compareOpen && (toolSubpage || appView === "financial");

  return (
    <div className={`${pinned ? "h-screen overflow-hidden" : "min-h-screen"} flex flex-col`} style={{ background: C.bg }}>

      <Header
        view={appView}
        onViewChange={setAppView}
        mode={compareOpen ? "compare" : "scenario"}
        onBack={goHome}
      />
      <SettingsPanel />
      <FinancesOverlay livePrices={prices.livePrices} />
      <AllocationOverlay livePrices={prices.livePrices} />
      <PartnerAlignment />
      <ScenarioReportModal livePrices={prices.livePrices} />

      {compareOpen ? (
        /* ── Compare scenarios — a destination reached from the dropdown ── */
        <ScenariosHub livePrices={prices.livePrices} onOpen={() => setCompareOpen(false)} />
      ) : (
      <>
      {/* Countdown — reflects the open scenario, across both deep-dive tabs.
          Hidden when a forecasting tool is open as a subpage, so the tool gets
          the full height under the app header. */}
      {!(appView === "forecasting" && forecastTool) && (
        <CountdownStrip
          right={
            <PriceTicker
              holdings={snapshot.other_investments}
              livePrices={prices.livePrices}
              concentratedSymbol={config.use_equity_comp ? config.concentrated_symbol : ""}
              pricesUpdatedAt={prices.pricesUpdatedAt}
              pricesFetching={prices.pricesFetching}
              onRefreshPrices={prices.refresh}
              align="end"
            />
          }
        />
      )}

      {/* ── Financial View ── */}
      {appView === "financial" && (
        <div className="flex-1" style={{ minHeight: 0 }}>
          <FinancialDashboard livePrices={prices.livePrices} />
        </div>
      )}

      {/* ── Forecasting View ── */}
      {appView === "forecasting" && (
        forecastTool ? (
          /* A tool open as a header-preserving subpage, filling the height below
             the app header. */
          <div className="flex-1" style={{ minHeight: 0, display: "flex", flexDirection: "column" }}>
            <ForecastingSubpage id={forecastTool} onBack={() => setForecastTool(null)} />
          </div>
        ) : (
          <>
            <FlightMap />
            <LifeEventsFab />

            {/* The three tools — each opens as a subpage (desktop). */}
            <main className="flex-1 px-8 py-12">
              <div className="max-w-7xl mx-auto">
                <ForecastingHub onLaunch={setForecastTool} />
              </div>
            </main>

            <footer style={{ borderTop: `1px solid ${C.border}`, background: C.bgHeader }} className="px-8 py-4">
              <div className="max-w-7xl mx-auto flex justify-between items-center">
                <p style={{ color: C.inkFaint }} className="text-[10px] tracking-widest uppercase">Taper</p>
                <p style={{ color: C.inkFaint }} className="text-[10px]">
                  {user.name ? `${user.name} · ` : ""}Retiring {retirementDate.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}
                </p>
              </div>
            </footer>
          </>
        )
      )}
      </>
      )}
    </div>
  );
}
