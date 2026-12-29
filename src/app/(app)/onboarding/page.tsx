"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/landing/BrandMark";
import { SETUP_DONE, SetupProgress } from "@/components/onboarding/SetupProgress";
import { ShortlistPreview, type Risk } from "@/components/onboarding/ShortlistPreview";
import { Button, Disclosure } from "@/components/ui/kit";
import { formatWholeCurrency } from "@/lib/numberFormat";
import { createClient } from "@/lib/supabase/client";
import { runRefreshPipeline } from "@/lib/refresh";
import { usePortfolioStore } from "@/store/portfolioStore";
import { STOCKS_PM_ONBOARDING_USER_META_KEY } from "@/lib/onboarding-meta";
import { recommendationTextClass } from "@/lib/recommendation";
import { flushCurrentPortfolioSnapshotNow } from "@/lib/portfolio-snapshot-client";
import { recordExternalCashFlow } from "@/lib/external-cash-flows";
import { saveGlobalSettingsForUser } from "@/lib/portfolio-cloud-sync";
import { syncStocksPmAuthUser } from "@/lib/stocks-pm-account";

const STEPS = ["rules", "cash", "risk", "review"] as const;
const EASE = [0.22, 1, 0.36, 1] as const;

const RULES = [
  ["Buy", recommendationTextClass("BUY"), "A good-quality stock with more than 25% upside left."],
  ["Add", recommendationTextClass("ADD"), "The same rule, for a stock you hold. Pauses when it leaves your shortlist."],
  ["Hold", recommendationTextClass("WAIT"), "Until the analyst target, while the stock still earns its place."],
  ["Sell", recommendationTextClass("SELL"), "A holding in profit, so the cash can buy a better stock."],
];

const RISKS: { value: Risk; text: string }[] = [
  { value: "Low", text: "Larger, higher-rated companies only." },
  { value: "Medium", text: "Adds more large companies." },
  { value: "High", text: "The widest set of companies." },
];

const STARTER_SYMBOL_OVERRIDES: Record<string, string> = {
  SMNEY: "SMERY",
};

function normalizeStarterSymbol(symbol: string): string {
  const raw = symbol.trim().toUpperCase();
  return STARTER_SYMBOL_OVERRIDES[raw] ?? raw;
}

/** A few share lots plus fixed income, paid from starter cash, so a new account is not an empty watchlist. */
function seedSampleBook() {
  const store = usePortfolioStore.getState();
  const hasHolding = store.stocks.some((stock) => stock.quantity > 0.005);
  const fixedIncome = Object.values(store.fixedIncomeByAccount).reduce((sum, value) => sum + (Number(value) || 0), 0);
  if (hasHolding || fixedIncome > 0.5 || store.cashBalance < 1000) return;

  const priced = store.stocks.filter((stock) => (stock.lastPrice ?? 0) > 0);
  const etf = priced.find((stock) => stock.isETF === true);
  const picks = [...(etf ? [etf] : []), ...priced.filter((stock) => stock.isETF !== true)].slice(0, 3);
  const costFactors = [0.88, 1.08, 0.95];
  const tradeDate = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const accountOne = "BrokerageAccount#1";
  const accountTwo = "BrokerageAccount#2";
  picks.forEach((stock, index) => {
    const live = usePortfolioStore.getState();
    const price = stock.lastPrice ?? 0;
    const cost = Math.round(price * costFactors[index % costFactors.length] * 100) / 100;
    if (cost <= 0 || live.cashBalance <= cost) return;
    const target = Math.min(3000, live.cashBalance * 0.2);
    const shares = Math.max(1, Math.floor(target / cost));
    if (shares * cost > live.cashBalance * 0.35) return;
    live.recordTrade(stock.symbol, "BUY", shares, cost, tradeDate, {
      account: index === 0 ? accountOne : accountTwo,
      skipCapitalFlow: true,
    });
  });

  const cashNow = usePortfolioStore.getState().cashBalance;
  const fixedAmount = Math.min(5000, Math.floor(cashNow * 0.2));
  if (fixedAmount >= 500) {
    usePortfolioStore.getState().applyFixedIncomeLotsEdit({ [accountOne]: fixedAmount }, { skipCapitalFlow: true });
  }
}

export default function OnboardingPage() {
  const [i, setI] = useState(0);
  const [direction, setDirection] = useState(1);
  const [cash, setCash] = useState("10,000");
  const [cashAccount, setCashAccount] = useState("");
  const [risk, setRisk] = useState<Risk>("Medium");
  const [isFinishing, setIsFinishing] = useState(false);
  const [stage, setStage] = useState(0);
  const [failed, setFailed] = useState(false);
  const reduce = useReducedMotion();
  const cashAmount = parseFloat(cash.replace(/,/g, "")) || 0;
  const setCashStore = usePortfolioStore((s) => s.setCash);
  const setSettings = usePortfolioStore((s) => s.setSettings);
  const setOnboardingComplete = usePortfolioStore((s) => s.setOnboardingComplete);
  const addStock = usePortfolioStore((s) => s.addStock);
  const router = useRouter();

  async function fetchStarterSymbols() {
    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc("get_top_recommended_stocks");
      if (error) throw error;
      if (!Array.isArray(data)) return [];

      const symbols = data
        .map((row) => (typeof row?.symbol === "string" ? normalizeStarterSymbol(row.symbol) : ""))
        .filter(Boolean);

      return symbols.length > 0 ? [...new Set(symbols)] : [];
    } catch (error) {
      console.warn("[onboarding starter symbols]", error);
      return [];
    }
  }

  async function finish() {
    if (isFinishing) return;
    setIsFinishing(true);
    setFailed(false);
    setStage(0);

    const v = cashAmount;
    const starterSymbols = await fetchStarterSymbols();
    setStage(1);

    try {
      if (v > 0 && !cashAccount.trim()) {
        setFailed(true);
        setIsFinishing(false);
        return;
      }
      setCashStore(v, cashAccount.trim());
      if (v > 0) {
        const flowResult = await recordExternalCashFlow({
          amount: v,
          flowType: "deposit",
          source: "web_onboarding_initial_cash",
          balanceBefore: 0,
          balanceAfter: v,
        });
        if (flowResult.error) {
          console.warn("[onboarding external cash flow]", flowResult.error.message);
        }
      }
      setSettings({ riskAppetite: risk });
      try {
        const supabase = createClient();
        const { data: authData } = await supabase.auth.getUser();
        const uid = authData.user?.id;
        if (uid) {
          const dataUserId = await syncStocksPmAuthUser(supabase, uid);
          const store = usePortfolioStore.getState();
          await saveGlobalSettingsForUser(supabase, dataUserId, {
            etfProfitTarget: store.etfProfitTarget,
            stockProfitTarget: store.stockProfitTarget,
            riskAppetite: store.riskAppetite,
            enableRiskFilter: store.enableRiskFilter,
            useAISentiment: store.useAISentimentForRecommendations,
            useRSIGating: store.useRSIGatingForRecommendations,
            rsiPeriod: store.rsiPeriodForRecommendations,
            rsiOversoldThreshold: store.rsiOversoldThresholdForRecommendations,
            rsiOverboughtThreshold: store.rsiOverboughtThresholdForRecommendations,
            rsiHysteresisPoints: store.rsiHysteresisPointsForRecommendations,
            rsiMinRisingDays: store.rsiMinRisingDaysForRecommendations,
            sellOnlyLongTerm: store.sellOnlyLongTermQualified,
            limitWatchlistSize: store.limitWatchlistSize,
            diversifyShortlistBySector: store.diversifyShortlistBySector,
            guideEtfShareByRisk: store.guideEtfShareByRisk,
            etfShareMinPctLow: store.etfShareMinPctLow,
            etfShareMaxPctLow: store.etfShareMaxPctLow,
            etfShareMinPctMedium: store.etfShareMinPctMedium,
            etfShareMaxPctMedium: store.etfShareMaxPctMedium,
            etfShareMinPctHigh: store.etfShareMinPctHigh,
            etfShareMaxPctHigh: store.etfShareMaxPctHigh,
            timezone: store.timezone,
            region: store.region,
          });
        }
      } catch (error) {
        console.warn("[onboarding global settings]", error);
      }

      let seededSymbols: string[] = [];
      if (usePortfolioStore.getState().stocks.length === 0) {
        starterSymbols.forEach((sym) => {
          addStock({ symbol: sym, quantity: 0, averageCost: 0, lastPrice: 0, pendingOptimization: true });
        });
        seededSymbols = starterSymbols;
      }
      setStage(2);

      if (seededSymbols.length > 0) {
        const refreshResult = await runRefreshPipeline(seededSymbols, {
          optimizePending: true,
          includeSnapshot: false,
        });
        if (!refreshResult.ok) {
          console.warn("[onboarding starter hydration]", refreshResult.message);
        }
      }

      setStage(3);
      seedSampleBook();
      setStage(SETUP_DONE);
      // Long enough to read "ready" before the app replaces this screen.
      await new Promise((resolve) => setTimeout(resolve, 1200));

      setOnboardingComplete(true);
      await flushCurrentPortfolioSnapshotNow(true);
      await createClient().auth.updateUser({
        data: { [STOCKS_PM_ONBOARDING_USER_META_KEY]: true },
      });
      router.refresh();
      router.replace("/dashboard");
    } catch (error) {
      console.error("[onboarding finish]", error);
      setFailed(true);
    } finally {
      setIsFinishing(false);
    }
  }

  function go(to: number) {
    setDirection(to > i ? 1 : -1);
    setI(to);
    window.scrollTo(0, 0);
  }

  function next() {
    if (step === "cash" && cashAmount > 0 && !cashAccount.trim()) return;
    if (i < STEPS.length - 1) go(i + 1);
    else void finish();
  }

  const step = STEPS[i];
  const slide = reduce ? 0 : 28 * direction;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex h-[72px] w-full max-w-[1120px] shrink-0 items-center px-5 text-[17px] font-semibold tracking-[-0.01em] sm:px-8">
        <span className="flex items-center gap-2.5">
          <BrandMark />
          Stocks PM
        </span>
        {isFinishing ? null : (
          <span className="ml-auto text-sm font-normal tracking-normal text-subtle" aria-live="polite">
            Step {i + 1} of {STEPS.length}
          </span>
        )}
      </header>
      <div className="mx-auto w-full max-w-[1120px] px-5 sm:px-8" aria-hidden="true">
        <div className="h-0.5 overflow-hidden rounded-full bg-border">
          <div
            className="h-full origin-left bg-primary transition-transform duration-500 ease-out motion-reduce:transition-none"
            style={{ transform: `scaleX(${isFinishing ? 1 : (i + 1) / STEPS.length})` }}
          />
        </div>
      </div>

      <main className="mx-auto flex w-full max-w-[1120px] flex-1 flex-col px-5 py-10 sm:px-8 lg:pb-14 lg:pt-[max(3.5rem,14vh)]">
        <AnimatePresence mode="wait" initial={false} custom={slide}>
          <motion.div
            key={isFinishing ? "finishing" : step}
            custom={slide}
            variants={{
              enter: (x: number) => ({ opacity: 0, x }),
              rest: { opacity: 1, x: 0, transition: { duration: 0.36, ease: EASE } },
              leave: (x: number) => ({ opacity: 0, x: -x, transition: { duration: 0.16, ease: "easeIn" } }),
            }}
            initial="enter"
            animate="rest"
            exit="leave"
          >
            {isFinishing ? (
              <SetupProgress stage={stage} />
            ) : step === "rules" ? (
              <Step title="How Stocks PM decides" lead="Every stock you follow is checked against the same rules: its trend, its analyst target and how much of it you should hold.">
                <dl className="border-t border-border">
                  {RULES.map(([name, tone, text], n) => (
                    <div key={name} style={{ "--i": n * 2 + 2 } as React.CSSProperties} className="rise flex gap-6 border-b border-border py-4">
                      <dt className={`w-10 shrink-0 font-semibold ${tone}`}>{name}</dt>
                      <dd>{text}</dd>
                    </div>
                  ))}
                </dl>
                <Disclosure title="The finer points">
                  <ul className="space-y-3">
                    <li>Adding pauses outside the shortlist, and when upside is 25% or less.</li>
                    <li>A profitable holding outside the shortlist can still be sold, even when you invest long term.</li>
                    <li>Investor (Long-term) holds toward the analyst target. Trader can also use RSI and company news.</li>
                    <li>Market outlook is a separate option. It can pause new buys when your cash is below the outlook target.</li>
                  </ul>
                </Disclosure>
              </Step>
            ) : step === "cash" ? (
              <Step title="How much cash do you have to invest?" lead="It sets how many stocks to follow and how much to put in each." aside={<ShortlistPreview cash={cashAmount} risk={risk} />}>
                <label className="block">
                  <span className="text-sm text-subtle">Cash available</span>
                  <span className="mt-1 flex items-baseline border-b border-border-strong text-[2.75rem] tracking-[-0.03em] transition-colors focus-within:border-primary">
                    <span className="text-subtle" aria-hidden="true">
                      $
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={cash}
                      onChange={(e) => setCash(e.target.value.replace(/[^\d.,]/g, ""))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") next();
                      }}
                      onBlur={() => cash && setCash(cashAmount.toLocaleString("en-US", { maximumFractionDigits: 2 }))}
                      placeholder="0"
                      className="w-full min-w-0 bg-transparent py-1 pl-1 outline-none placeholder:text-subtle"
                    />
                  </span>
                </label>
                <label className="mt-8 block">
                  <span className="text-sm text-subtle">Account name</span>
                  <input
                    type="text"
                    autoComplete="off"
                    value={cashAccount}
                    onChange={(e) => setCashAccount(e.target.value)}
                    placeholder="Brokerage, IRA, Roth"
                    maxLength={50}
                    className="mt-1 w-full border-b border-border-strong bg-transparent py-2 text-lg outline-none placeholder:text-subtle focus:border-primary"
                  />
                </label>
              </Step>
            ) : step === "risk" ? (
              <Step title="How much risk suits you?" lead="It decides which companies can reach your shortlist." aside={<ShortlistPreview cash={cashAmount} risk={risk} />}>
                <fieldset className="border-t border-border">
                  <legend className="sr-only">Risk</legend>
                  {RISKS.map(({ value, text }) => (
                    <label
                      key={value}
                      className="flex min-h-[72px] cursor-pointer items-center gap-4 border-b border-border py-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary"
                    >
                      <input type="radio" name="risk" value={value} checked={risk === value} onChange={() => setRisk(value)} className="peer sr-only" />
                      <span
                        aria-hidden="true"
                        className="h-5 w-5 shrink-0 rounded-full border border-border-strong transition-[border-width,border-color] duration-200 peer-checked:border-[6px] peer-checked:border-primary"
                      />
                      <span className="text-subtle transition-colors peer-checked:text-foreground">
                        <span className="block font-medium text-foreground">{value}</span>
                        <span className="block text-[15px]">{text}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <Disclosure title="How the shortlist is filled">
                  <ul className="space-y-3">
                    <li>Its size comes from your portfolio.</li>
                    <li>ETFs share the slots their target needs. The rest go to stocks that pass your risk filter, ranked by score.</li>
                    <li>Medium and High also cap ETFs at 60% of the shortlist.</li>
                    <li>A holding can leave the shortlist after its price rises.</li>
                  </ul>
                </Disclosure>
              </Step>
            ) : (
              <Step title="Ready to start" lead="You can change any of this later in Settings, along with the size limit, sector mix and ETF target." aside={<ShortlistPreview cash={cashAmount} risk={risk} />}>
                <dl className="border-t border-border">
                  {[
                    ["Cash", formatWholeCurrency(cashAmount), 1],
                    ["Risk", risk, 2],
                  ].map(([name, value, to]) => (
                    <div key={name} className="flex min-h-14 items-center gap-4 border-b border-border">
                      <dt className="w-16 text-subtle">{name}</dt>
                      <dd className="font-medium">{value}</dd>
                      <dd className="ml-auto">
                        <Button look="quiet" small className="-mr-3.5 min-h-11" aria-label={`Change ${String(name).toLowerCase()}`} onClick={() => go(Number(to))}>
                          Change
                        </Button>
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-6 space-y-3 text-[15px] text-subtle">
                  <p>
                    We’ll add popular stocks to your watchlist
                    {cashAmount >= 1000 ? " and a few sample holdings bought with this cash" : ""}, so you don’t start with an empty screen.
                  </p>
                  <p>
                    <strong className="font-medium text-foreground">Educational companion only, not investment advice.</strong> Nothing here moves
                    money or links a broker.
                  </p>
                  {failed ? (
                    <p role="alert" className="text-error">
                      Setup didn’t finish. Check your connection and try again.
                    </p>
                  ) : null}
                </div>
              </Step>
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {isFinishing ? null : (
        <footer className="sticky bottom-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto flex h-20 max-w-[1120px] items-center gap-3 px-5 sm:px-8">
            {i > 0 ? (
              <Button look="quiet" className="-ml-5" onClick={() => go(i - 1)}>
                Back
              </Button>
            ) : null}
            <Button look="primary" className="ml-auto min-w-36" onClick={next} disabled={step === "cash" && cashAmount > 0 && !cashAccount.trim()}>
              {i < STEPS.length - 1 ? "Continue" : "Get started"}
            </Button>
          </div>
        </footer>
      )}
    </div>
  );
}

/** One question. Moves focus to its heading when it replaces another step, so it is read out. */
function Step({ title, lead, aside, children }: { title: string; lead: string; aside?: ReactNode; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <div className="grid gap-x-20 gap-y-10 lg:grid-cols-2">
      <div className={aside ? undefined : "lg:pt-1"}>
        <h1 ref={heading} tabIndex={-1} className="text-[2.25rem] leading-[1.12] tracking-[-0.03em] outline-none sm:text-[2.75rem]">
          {title}
        </h1>
        <p className="mt-4 max-w-[46ch] text-[17px] leading-relaxed text-subtle">{lead}</p>
        {aside ? <div className="mt-9">{children}</div> : null}
      </div>
      <div className={aside ? "lg:border-l lg:border-border lg:pl-16 lg:pt-2" : undefined}>{aside ?? children}</div>
    </div>
  );
}
