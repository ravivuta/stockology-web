"use client";

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { SettingsPageSkeleton } from "@/components/route-loading/page-skeletons/settings";
import { AccountSection } from "@/components/settings/AccountSection";
import { DataSection } from "@/components/settings/DataSection";
import { PlanSection } from "@/components/settings/PlanSection";
import { CashTargets, EtfSplitEditor, ProfitTargets, etfTargetFromRange } from "@/components/settings/editors";
import { Notice, SectionIndex, SettingRow, SettingsSection, SwitchRow } from "@/components/settings/parts";
import { Button, Collapse, PageHeader, Segmented } from "@/components/ui/kit";
import { useSubscriptionGate } from "@/hooks/useSubscriptionGate";
import { withAppBasePath } from "@/lib/base-path";
import { etfShareBand, etfShareBandsForAllRisks, etfShareRangeForRisk, recommendedWatchlistSize } from "@/lib/ios-recommendation";
import { globalSettingsFromStore, loadGlobalSettingsForUser, saveGlobalSettingsForUser, storePatchFromGlobalSettings } from "@/lib/portfolio-cloud-sync";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";
import { canUseAISentimentSetting, hasPremiumFeatureAccess } from "@/lib/subscription-limits";
import { paidSubscriptionIsActive } from "@/lib/subscription-state";
import { createClient } from "@/lib/supabase/client";
import { clearLocalSettingsDirty, localSettingsAreDirty, markLocalSettingsDirty, usePortfolioStore } from "@/store/portfolioStore";

const SECTIONS = [
  { id: "subscription", label: "Plan" },
  { id: "appearance", label: "Appearance" },
  { id: "watchlist", label: "Shortlist" },
  { id: "portfolio", label: "Recommendations" },
  { id: "region", label: "Time and region" },
  { id: "data", label: "Data" },
  { id: "account", label: "Account" },
] as const;

const TIMEZONES: Record<string, string> = {
  "America/New_York": "Eastern Time (ET)",
  "America/Chicago": "Central Time (CT)",
  "America/Denver": "Mountain Time (MT)",
  "America/Los_Angeles": "Pacific Time (PT)",
  "America/Anchorage": "Alaska Time (AKT)",
  "Pacific/Honolulu": "Hawaii Time (HT)",
  "Europe/London": "London (GMT/BST)",
  "Europe/Paris": "Paris (CET/CEST)",
  "Asia/Tokyo": "Tokyo (JST)",
  "Asia/Shanghai": "Shanghai (CST)",
  "Asia/Kolkata": "India (IST)",
  "Australia/Sydney": "Sydney (AEDT/AEST)",
};

const REGIONS: { code: string; name: string }[] = [
  { code: "US", name: "United States" },
  { code: "CA", name: "Canada" },
  { code: "GB", name: "United Kingdom" },
  { code: "EU", name: "Eurozone" },
  { code: "JP", name: "Japan" },
  { code: "AU", name: "Australia" },
  { code: "IN", name: "India" },
  { code: "CN", name: "China" },
];

const RISKS = ["Low", "Medium", "High"] as const;
const RISK_NOTES: Record<(typeof RISKS)[number], string> = {
  Low: "Conservative: larger, higher-rated companies.",
  Medium: "Balanced: includes Low plus more qualified large caps.",
  High: "Aggressive: widest universe, including smaller caps. Can also keep a name when leftover upside is above 25%.",
};

function SubscribeNotice({ children }: { children: ReactNode }) {
  return (
    <Notice>
      {children}{" "}
      <button
        type="button"
        onClick={() => window.location.assign(withAppBasePath("/billing/start?next=/settings"))}
        className="-my-3 py-3 font-medium text-primary underline-offset-4 hover:underline"
      >
        Subscribe
      </button>
    </Notice>
  );
}

function SettingsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [userId, setUserId] = useState<string | undefined>();
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [accountChecked, setAccountChecked] = useState(false);
  const { row, loading, allowed } = useSubscriptionGate(userId);
  const portfolioSize = usePortfolioStore((s) => s.portfolioSize);
  const stockCount = usePortfolioStore((s) => s.stocks.length);
  const riskAppetite = usePortfolioStore((s) => s.riskAppetite);
  const enableRiskFilter = usePortfolioStore((s) => s.enableRiskFilter);
  const limitWatchlistSize = usePortfolioStore((s) => s.limitWatchlistSize);
  const diversifyShortlistBySector = usePortfolioStore((s) => s.diversifyShortlistBySector);
  const guideEtfShareByRisk = usePortfolioStore((s) => s.guideEtfShareByRisk);
  const etfTarget = usePortfolioStore((s) => etfTargetFromRange(etfShareRangeForRisk(s.riskAppetite, s)));
  const etfProfitTarget = usePortfolioStore((s) => s.etfProfitTarget);
  const stockProfitTarget = usePortfolioStore((s) => s.stockProfitTarget);
  const useAISentimentForRecommendations = usePortfolioStore((s) => s.useAISentimentForRecommendations);
  const useRSIGatingForRecommendations = usePortfolioStore((s) => s.useRSIGatingForRecommendations);
  const sellOnlyLongTermQualified = usePortfolioStore((s) => s.sellOnlyLongTermQualified);
  const traderModeEnabled = usePortfolioStore((s) => s.traderModeEnabled);
  const useMarketRegimeCashTilt = usePortfolioStore((s) => s.useMarketRegimeCashTilt);
  const timezone = usePortfolioStore((s) => s.timezone);
  const region = usePortfolioStore((s) => s.region);
  const setSettings = usePortfolioStore((s) => s.setSettings);
  const recalc = usePortfolioStore((s) => s.recalcMetrics);

  const [currentTime, setCurrentTime] = useState("");
  /** The locked setting someone just tried to turn on. */
  const [gated, setGated] = useState<"outlook" | "ai" | null>(null);
  const [reran, setReran] = useState(false);
  const supabaseRef = useRef(createClient());

  useEffect(() => {
    const tick = () => {
      try {
        setCurrentTime(
          new Intl.DateTimeFormat(undefined, {
            timeZone: timezone,
            hour: "numeric",
            minute: "2-digit",
          }).format(new Date())
        );
      } catch {
        setCurrentTime("");
      }
    };
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [timezone]);
  const billingState = searchParams.get("billing");
  const planLoading = loading || !accountChecked;
  const canDeleteAccount = !planLoading && !paidSubscriptionIsActive(row ?? null);
  const premiumFeatures = hasPremiumFeatureAccess(row ?? null, accountEmail);
  const canUseAISentiment = canUseAISentimentSetting(row ?? null, accountEmail);
  const outlookOn = useMarketRegimeCashTilt && premiumFeatures;

  const settingsDirtyRef = useRef(false);

  function persistSettingsPatch(
    patch: Parameters<typeof setSettings>[0]
  ) {
    setSettings(patch, { deferRecalc: true });
    settingsDirtyRef.current = true;
    markLocalSettingsDirty();
  }

  const flushSettingsIfNeeded = useCallback(() => {
    if (!settingsDirtyRef.current || !userId) return;
    settingsDirtyRef.current = false;
    const store = usePortfolioStore.getState();
    store.setSettings({});
    const saved = usePortfolioStore.getState();
    const supabase = supabaseRef.current;
    void saveGlobalSettingsForUser(supabase, userId, globalSettingsFromStore(saved)).then(() => {
      clearLocalSettingsDirty();
      void flushCurrentPortfolioSnapshotNow(true);
    });
  }, [userId]);

  useEffect(() => {
    const onLeave = () => flushSettingsIfNeeded();
    window.addEventListener("pagehide", onLeave);
    return () => {
      window.removeEventListener("pagehide", onLeave);
      flushSettingsIfNeeded();
    };
  }, [flushSettingsIfNeeded]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      const uid = data.user?.id;
      if (!uid || cancelled) return;
      if (!cancelled) setAccountEmail(data.user?.email ?? null);
      const resolved = await syncStocksPmAuthUser(supabase, uid);
      if (!cancelled) setUserId(resolved);
      if (!resolved || cancelled) return;
      // Load cloud settings and apply to store on page open
      const cloudSettings = await loadGlobalSettingsForUser(supabase, resolved);
      if (cloudSettings && !cancelled && !settingsDirtyRef.current && !localSettingsAreDirty()) {
        const combinedAiSetting =
          cloudSettings.useAISentiment === true
            ? true
            : cloudSettings.useAISentiment === false
              ? false
              : undefined;
        setSettings({
          ...(cloudSettings.etfProfitTarget != null && cloudSettings.etfProfitTarget > 0 ? { etfProfitTarget: cloudSettings.etfProfitTarget } : {}),
          ...(cloudSettings.stockProfitTarget != null && cloudSettings.stockProfitTarget > 0 ? { stockProfitTarget: cloudSettings.stockProfitTarget } : {}),
          ...(cloudSettings.riskAppetite != null ? { riskAppetite: cloudSettings.riskAppetite } : {}),
          ...(cloudSettings.enableRiskFilter != null ? { enableRiskFilter: cloudSettings.enableRiskFilter } : {}),
          ...(combinedAiSetting != null ? { useAISentimentForRecommendations: combinedAiSetting } : {}),
          ...(cloudSettings.useMarketRegimeCashTilt != null
            ? { useMarketRegimeCashTilt: cloudSettings.useMarketRegimeCashTilt }
            : cloudSettings.useAISentiment === true
              ? { useMarketRegimeCashTilt: true }
              : {}),
          ...(cloudSettings.marketOutlookCashTargetRiskOn != null ? { marketOutlookCashTargetRiskOn: cloudSettings.marketOutlookCashTargetRiskOn } : {}),
          ...(cloudSettings.marketOutlookCashTargetNeutral != null ? { marketOutlookCashTargetNeutral: cloudSettings.marketOutlookCashTargetNeutral } : {}),
          ...(cloudSettings.marketOutlookCashTargetElevated != null ? { marketOutlookCashTargetElevated: cloudSettings.marketOutlookCashTargetElevated } : {}),
          ...(cloudSettings.marketOutlookCashTargetRiskOff != null ? { marketOutlookCashTargetRiskOff: cloudSettings.marketOutlookCashTargetRiskOff } : {}),
          ...(cloudSettings.marketOutlookCashTargetSevere != null ? { marketOutlookCashTargetSevere: cloudSettings.marketOutlookCashTargetSevere } : {}),
          ...(cloudSettings.useRSIGating != null ? { useRSIGatingForRecommendations: cloudSettings.useRSIGating } : {}),
          ...(cloudSettings.rsiPeriod != null ? { rsiPeriodForRecommendations: cloudSettings.rsiPeriod } : {}),
          ...(cloudSettings.rsiOversoldThreshold != null ? { rsiOversoldThresholdForRecommendations: cloudSettings.rsiOversoldThreshold } : {}),
          ...(cloudSettings.rsiOverboughtThreshold != null ? { rsiOverboughtThresholdForRecommendations: cloudSettings.rsiOverboughtThreshold } : {}),
          ...(cloudSettings.rsiHysteresisPoints != null ? { rsiHysteresisPointsForRecommendations: cloudSettings.rsiHysteresisPoints } : {}),
          ...(cloudSettings.rsiMinRisingDays != null ? { rsiMinRisingDaysForRecommendations: cloudSettings.rsiMinRisingDays } : {}),
          ...(cloudSettings.sellOnlyLongTerm != null ? { sellOnlyLongTermQualified: cloudSettings.sellOnlyLongTerm } : {}),
          ...(cloudSettings.traderModeEnabled != null ? { traderModeEnabled: cloudSettings.traderModeEnabled } : {}),
          ...((combinedAiSetting === true || cloudSettings.useRSIGating === true) ? { traderModeEnabled: true } : {}),
          ...(cloudSettings.traderModeEnabled === false
            ? { traderModeEnabled: false, useAISentimentForRecommendations: false, useRSIGatingForRecommendations: false }
            : {}),
          ...(cloudSettings.limitWatchlistSize != null ? { limitWatchlistSize: cloudSettings.limitWatchlistSize } : {}),
          ...(cloudSettings.diversifyShortlistBySector != null ? { diversifyShortlistBySector: cloudSettings.diversifyShortlistBySector } : {}),
          ...(cloudSettings.guideEtfShareByRisk != null ? { guideEtfShareByRisk: cloudSettings.guideEtfShareByRisk } : {}),
          ...(() => {
            const etfPatch = storePatchFromGlobalSettings(cloudSettings);
            return {
              ...(etfPatch.etfShareMinPctLow != null ? { etfShareMinPctLow: etfPatch.etfShareMinPctLow } : {}),
              ...(etfPatch.etfShareMaxPctLow != null ? { etfShareMaxPctLow: etfPatch.etfShareMaxPctLow } : {}),
              ...(etfPatch.etfShareMinPctMedium != null ? { etfShareMinPctMedium: etfPatch.etfShareMinPctMedium } : {}),
              ...(etfPatch.etfShareMaxPctMedium != null ? { etfShareMaxPctMedium: etfPatch.etfShareMaxPctMedium } : {}),
              ...(etfPatch.etfShareMinPctHigh != null ? { etfShareMinPctHigh: etfPatch.etfShareMinPctHigh } : {}),
              ...(etfPatch.etfShareMaxPctHigh != null ? { etfShareMaxPctHigh: etfPatch.etfShareMaxPctHigh } : {}),
              ...(etfPatch.etfSharePercentUserSet != null ? { etfSharePercentUserSet: etfPatch.etfSharePercentUserSet } : {}),
            };
          })(),
          ...(cloudSettings.timezone ? { timezone: cloudSettings.timezone } : {}),
          ...(cloudSettings.region ? { region: cloudSettings.region } : {}),
        });
      }
    })().finally(() => {
      // By now the subscription request is under way, so `loading` covers the rest.
      if (!cancelled) setAccountChecked(true);
    });
    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (billingState === "success" && !loading && !allowed) {
      router.replace(withAppBasePath("/billing/refresh?next=/dashboard"));
    }
  }, [allowed, billingState, loading, router]);
  return (
    <>
      <PageHeader title="Settings" note="Changes save as you make them." />
      <div className="lg:grid lg:grid-cols-[minmax(0,52rem)_11rem] lg:justify-between lg:gap-x-16">
        <SectionIndex sections={SECTIONS} />
        <div className="min-w-0">
          <SettingsSection id="subscription" title="Plan">
            <PlanSection
              row={row}
              loading={planLoading}
              allowed={allowed}
              billingState={billingState}
              billingDetail={searchParams.get("billing_detail")}
            />
          </SettingsSection>

          <SettingsSection id="appearance" title="Appearance">
            <ThemeToggle />
          </SettingsSection>

          <SettingsSection id="watchlist" title="Shortlist">
            <SwitchRow
              title="Limit the shortlist to your portfolio size"
              note={`The ideal size for your portfolio is ${recommendedWatchlistSize(portfolioSize)} names. You track ${stockCount}.`}
              details={
                <>
                  <p>Buys and adds are limited to the top-scored names, plus ETFs and pins. A holding can leave the shortlist after a price rise.</p>
                  <p>
                    Holdings outside the shortlist have adds paused and can still be reduced or sold, including a full sale in profit when the gain already
                    exceeds leftover upside or cash is tight.
                  </p>
                </>
              }
              checked={limitWatchlistSize}
              onChange={(on) => persistSettingsPatch({ limitWatchlistSize: on })}
            />
            <SwitchRow
              title="Spread across sectors"
              note="At most 25% of stock places from any one sector."
              details={
                <p>
                  Applied after ranking by score, with a minimum of 1 per sector. Sector-focused ETFs count toward the cap; broad ETFs do not. Pinned names
                  always stay and count toward the cap. A holding is not kept on the shortlist by this cap just because you own it.
                </p>
              }
              checked={diversifyShortlistBySector}
              onChange={(on) => persistSettingsPatch({ diversifyShortlistBySector: on })}
            />
            <SwitchRow
              title="Match your risk level"
              note="Only shortlist companies that fit the risk you want to take."
              details={
                <ul className="space-y-1">
                  {RISKS.map((risk) => (
                    <li key={risk}>
                      <span className="text-foreground">{risk}.</span> {RISK_NOTES[risk]}
                    </li>
                  ))}
                </ul>
              }
              checked={enableRiskFilter}
              onChange={(on) => persistSettingsPatch({ enableRiskFilter: on })}
            >
              <Collapse open={enableRiskFilter}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-3">
                  <Segmented
                    label="Risk level"
                    options={RISKS.map((risk) => ({ value: risk, label: risk }))}
                    value={riskAppetite}
                    onChange={(risk) => persistSettingsPatch({ riskAppetite: risk })}
                  />
                  <p className="min-w-0 text-sm text-subtle">{RISK_NOTES[riskAppetite]}</p>
                </div>
              </Collapse>
            </SwitchRow>
            <SwitchRow
              title="Split between ETFs and stocks"
              note="The same split applies at every risk level."
              details={<p>ETF places are shared across every ETF you hold. The remaining places go to individual stocks. Optional for small accounts.</p>}
              checked={guideEtfShareByRisk}
              onChange={(on) => persistSettingsPatch({ guideEtfShareByRisk: on })}
            >
              <Collapse open={guideEtfShareByRisk} className="-mx-3 px-3">
                <EtfSplitEditor
                  target={etfTarget}
                  onChange={(target) => persistSettingsPatch({ ...etfShareBandsForAllRisks(etfShareBand(target)), etfSharePercentUserSet: true })}
                />
              </Collapse>
            </SwitchRow>
          </SettingsSection>

          <SettingsSection id="portfolio" title="Recommendations">
            <SettingRow
              title="Investing mode"
              wide
              note={
                traderModeEnabled
                  ? "Trades on timing. Lets you use RSI and AI news guidance."
                  : "Long-term: holds toward the analyst target, with RSI and AI news off."
              }
              details={
                <>
                  <p>
                    <span className="text-foreground">Investor.</span> Market outlook can stay on. A profitable holding that has left the shortlist can still
                    be sold so the cash can buy a current shortlisted name.
                  </p>
                  <p>
                    <span className="text-foreground">Trader.</span> A sell can trigger when RSI is overbought with low upside (&lt;10%), or when score, RSI
                    and AI are all weak with low upside (&lt;15%).
                  </p>
                </>
              }
              control={
                <Segmented
                  label="Investing mode"
                  options={[
                    { value: "investor", label: "Investor" },
                    { value: "trader", label: "Trader" },
                  ]}
                  value={traderModeEnabled ? "trader" : "investor"}
                  onChange={(mode) => {
                    if (mode === "trader") {
                      persistSettingsPatch({ traderModeEnabled: true });
                      return;
                    }
                    setGated(null);
                    persistSettingsPatch({
                      traderModeEnabled: false,
                      useAISentimentForRecommendations: false,
                      useRSIGatingForRecommendations: false,
                    });
                  }}
                />
              }
            />
            <Collapse open={traderModeEnabled}>
              <SwitchRow
                title="Time trades with RSI"
                note="RSI shows when a price has moved too far, too fast."
                details={
                  <>
                    <p>
                      RSI does not block the first buy. It can pause adds when a position is already above its stock limit, and it can delay a sell until
                      overbought RSI starts reversing. Off means RSI has no effect on recommendations.
                    </p>
                    <p>Period 14, oversold 30, overbought 70, buffer 5, rising days 2.</p>
                  </>
                }
                checked={useRSIGatingForRecommendations}
                onChange={(on) => persistSettingsPatch({ useRSIGatingForRecommendations: on })}
              />
              <SwitchRow
                title="Use AI news scores"
                tag={planLoading || canUseAISentiment ? undefined : "Subscription"}
                note="Pauses buys when a company’s own news is weak."
                details={<p>Uses the AI sentiment score from each stock’s news digest. Market outlook is a separate setting.</p>}
                checked={useAISentimentForRecommendations && canUseAISentiment}
                onChange={(on) => {
                  if (on && !canUseAISentiment) {
                    setGated("ai");
                    return;
                  }
                  setGated(null);
                  persistSettingsPatch({ useAISentimentForRecommendations: on });
                }}
              >
                {gated === "ai" && !canUseAISentiment ? (
                  <SubscribeNotice>A subscription is required to use AI news scores.</SubscribeNotice>
                ) : null}
              </SwitchRow>
            </Collapse>
            <SwitchRow
              title="Follow the market outlook"
              tag={planLoading || premiumFeatures ? undefined : "Premium"}
              note="Pauses buys when your cash is below the outlook’s target."
              details={
                <p>
                  Mildly bearish and strongly bearish outlooks can also raise cash by selling. This does not turn on company AI news scores.
                </p>
              }
              checked={outlookOn}
              onChange={(on) => {
                if (on && !premiumFeatures) {
                  setGated("outlook");
                  return;
                }
                setGated(null);
                persistSettingsPatch({ useMarketRegimeCashTilt: on });
              }}
            >
              {gated === "outlook" && !premiumFeatures ? (
                <SubscribeNotice>A subscription is required to follow the market outlook.</SubscribeNotice>
              ) : null}
              <Collapse open={outlookOn}>
                <CashTargets />
              </Collapse>
            </SwitchRow>
            <SwitchRow
              title="Avoid short-term taxes"
              note="Holds back sells on taxable shares owned less than 365 days."
              details={
                <p>Retirement accounts are not affected. A reduce can still appear when long-term, retirement, or loss lots can cover the trim.</p>
              }
              checked={sellOnlyLongTermQualified}
              onChange={(on) => persistSettingsPatch({ sellOnlyLongTermQualified: on })}
            />
            <SettingRow title="Profit targets">
              <ProfitTargets
                etf={etfProfitTarget}
                stock={stockProfitTarget}
                onEtf={(value) => persistSettingsPatch({ etfProfitTarget: value })}
                onStock={(value) => persistSettingsPatch({ stockProfitTarget: value })}
              />
            </SettingRow>
            <SettingRow
              title="Recalculate now"
              note={<span role="status">{reran ? "Recommendations updated." : "Apply your changes to every recommendation."}</span>}
              control={
                <Button
                  small
                  onClick={() => {
                    recalc();
                    setReran(true);
                  }}
                >
                  <RefreshCw aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
                  Re-run
                </Button>
              }
            />
          </SettingsSection>

          <SettingsSection id="region" title="Time and region">
            <SettingRow
              title="Time zone"
              wide
              note={`It is ${currentTime || "—"} there now.`}
              control={
                <select
                  aria-label="Time zone"
                  value={timezone}
                  onChange={(e) => persistSettingsPatch({ timezone: e.target.value })}
                  className="field-input w-full cursor-pointer sm:w-64"
                >
                  {!TIMEZONES[timezone] ? <option value={timezone}>{timezone}</option> : null}
                  {Object.keys(TIMEZONES)
                    .sort()
                    .map((id) => (
                      <option key={id} value={id}>
                        {TIMEZONES[id]}
                      </option>
                    ))}
                </select>
              }
            />
            <SettingRow
              title="Country or region"
              wide
              control={
                <select
                  aria-label="Country or region"
                  value={region}
                  onChange={(e) => persistSettingsPatch({ region: e.target.value })}
                  className="field-input w-full cursor-pointer sm:w-64"
                >
                  {!REGIONS.some((item) => item.code === region) ? <option value={region}>{region}</option> : null}
                  {REGIONS.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.name}
                    </option>
                  ))}
                </select>
              }
            />
          </SettingsSection>

          <SettingsSection id="data" title="Data">
            <DataSection userId={userId} allowed={allowed || planLoading} />
          </SettingsSection>

          <SettingsSection id="account" title="Account">
            <AccountSection userId={userId} email={accountEmail} allowed={allowed || planLoading} planLoading={planLoading} canDelete={canDeleteAccount} />
          </SettingsSection>
        </div>
      </div>
    </>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsPageSkeleton />}>
      <SettingsInner />
    </Suspense>
  );
}
