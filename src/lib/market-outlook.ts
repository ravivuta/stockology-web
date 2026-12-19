import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchTickerHydrationFromTables } from "@/lib/ticker-direct-hydration";
import { fetchHistoricalPricePoints } from "@/lib/supabase-stock-history";
import {
  passesIndexOversoldRecovery,
  passesIndexThrustBounce,
  rsiSeries,
} from "@/lib/ios-recommendation";

export type MarketOutlook = {
  computedAt: string;
  score: number | null;
  aiInputLeveraged: boolean;
  regime: "risk_on" | "neutral" | "elevated" | "risk_off";
  cashTargetPct: number;
  label: string;
  backdrop: string;
  explanation: string;
  preferCash: boolean;
  stale: boolean;
  influences: string[];
};

const STALE_MS = 3 * 24 * 60 * 60 * 1000;
const INTRADAY_LOOKBACK_DAYS = 260;

type IntradayIndexMetrics = {
  close: number;
  sma200: number;
  vsSma200Pct: number;
  rsi: number;
  oversoldRecovery: boolean;
  thrustBounce: boolean;
};

export const defaultOutlookCashTargets = {
  riskOn: 10,
  neutral: 30,
  elevated: 50,
  riskOff: 70,
  severe: 90,
};

function etDateString(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  return `${year}-${month}-${day}`;
}

function indexOnlyExplanation(regime: MarketOutlook["regime"]): string {
  if (regime === "risk_on") {
    return "Index momentum shows a confirmed oversold reversal without stretched levels vs the 200-day average.";
  }
  if (regime === "neutral") {
    return "Index trend is within normal range vs the 200-day average. New buys pause until cash equivalents reach the Mildly bullish target; the app does not force sells just to get there.";
  }
  if (regime === "elevated") {
    return "The S&P 500 or Russell 2000 is extended vs its 200-day average, or a recent bounce eased a drawdown. New buys pause until cash equivalents reach the Neutral target; the app does not force sells just to get there.";
  }
  return "The S&P 500 or Russell 2000 has dropped sharply below its 200-day average. New buys pause, and profitable holdings outside the shortlist can be sold until cash equivalents reach the target.";
}

function deriveMarketRegimeNowcast(
  macroScore: number | null,
  spyVsSma200Pct: number | undefined,
  iwmVsSma200Pct: number | undefined,
  oversoldRecovery: boolean,
  thrustBounce: boolean
): { regime: MarketOutlook["regime"]; cashTargetPct: number } {
  const deepDrawdown = (spyVsSma200Pct ?? 100) <= -5 || (iwmVsSma200Pct ?? 100) <= -5;
  const overextended = (spyVsSma200Pct ?? -100) >= 6 || (iwmVsSma200Pct ?? -100) >= 6;
  const mildlyExtended = (spyVsSma200Pct ?? -100) >= 3 || (iwmVsSma200Pct ?? -100) >= 3;
  const easeDefensive = oversoldRecovery || thrustBounce;

  if (macroScore != null) {
    if (macroScore <= 20) return { regime: "risk_off", cashTargetPct: 50 };
    if (macroScore <= 35 || (macroScore <= 45 && overextended)) {
      return easeDefensive
        ? { regime: "elevated", cashTargetPct: 25 }
        : { regime: "risk_off", cashTargetPct: 35 };
    }
  }
  if (deepDrawdown) {
    return easeDefensive
      ? { regime: "elevated", cashTargetPct: 25 }
      : { regime: "risk_off", cashTargetPct: 35 };
  }
  if (overextended) {
    return { regime: "elevated", cashTargetPct: 25 };
  }
  if (macroScore == null) {
    if (mildlyExtended) return { regime: "elevated", cashTargetPct: 25 };
    if (oversoldRecovery) return { regime: "risk_on", cashTargetPct: 10 };
    return { regime: "neutral", cashTargetPct: 30 };
  }
  if (macroScore <= 50 || (macroScore < 55 && mildlyExtended)) {
    if (oversoldRecovery && macroScore >= 45) return { regime: "neutral", cashTargetPct: 30 };
    return { regime: "elevated", cashTargetPct: 25 };
  }
  if (macroScore >= 65 || (oversoldRecovery && macroScore >= 55)) {
    return { regime: "risk_on", cashTargetPct: 10 };
  }
  return { regime: "neutral", cashTargetPct: 30 };
}

function fmtPct(value: number | undefined): string {
  if (!Number.isFinite(value)) return "n/a";
  return `${(value ?? 0) >= 0 ? "+" : ""}${(value ?? 0).toFixed(1)}%`;
}

function fmtRSI(value: number | undefined): string {
  if (!Number.isFinite(value)) return "n/a";
  return `${Math.round(value ?? 0)}`;
}

async function fetchIntradayIndexMetrics(
  supabase: SupabaseClient,
  symbol: "SPY" | "IWM",
  livePrice: number | undefined
): Promise<IntradayIndexMetrics | null> {
  const history = await fetchHistoricalPricePoints(supabase, symbol, INTRADAY_LOOKBACK_DAYS);
  let closes = history.points
    .map((point) => Number(point.close))
    .filter((close) => Number.isFinite(close) && close > 0);
  if (closes.length === 0) return null;

  if (Number.isFinite(livePrice) && (livePrice ?? 0) > 0) {
    const today = etDateString(new Date());
    const lastDate = history.points.at(-1)?.date?.slice(0, 10);
    if (lastDate === today) {
      closes = [...closes.slice(0, -1), livePrice as number];
    } else {
      closes = [...closes, livePrice as number];
    }
  }

  if (closes.length < 50) return null;
  const close = closes.at(-1) ?? 0;
  const smaWindow = closes.slice(-Math.min(200, closes.length));
  const sma200 = smaWindow.reduce((sum, value) => sum + value, 0) / Math.max(1, smaWindow.length);
  if (!Number.isFinite(close) || close <= 0 || !Number.isFinite(sma200) || sma200 <= 0) return null;
  const vsSma200Pct = ((close - sma200) / sma200) * 100;
  const rsi = rsiSeries(closes, 14).at(-1) ?? 50;
  return {
    close,
    sma200,
    vsSma200Pct,
    rsi,
    oversoldRecovery: passesIndexOversoldRecovery(closes),
    thrustBounce: passesIndexThrustBounce(closes),
  };
}

async function applyIntradayMarketOutlookNowcast(
  supabase: SupabaseClient,
  snapshot: MarketOutlook
): Promise<MarketOutlook> {
  const hydration = await fetchTickerHydrationFromTables(supabase, ["SPY", "IWM"]);
  const spyLive = hydration.prices.SPY?.last_price;
  const iwmLive = hydration.prices.IWM?.last_price;
  const [spyMetrics, iwmMetrics] = await Promise.all([
    fetchIntradayIndexMetrics(supabase, "SPY", spyLive),
    fetchIntradayIndexMetrics(supabase, "IWM", iwmLive),
  ]);
  if (!spyMetrics || !iwmMetrics) return snapshot;

  const nowcast = deriveMarketRegimeNowcast(
    snapshot.aiInputLeveraged ? snapshot.score : null,
    spyMetrics.vsSma200Pct,
    iwmMetrics.vsSma200Pct,
    spyMetrics.oversoldRecovery || iwmMetrics.oversoldRecovery,
    spyMetrics.thrustBounce || iwmMetrics.thrustBounce
  );
  const weakerIsRussell = iwmMetrics.vsSma200Pct < spyMetrics.vsSma200Pct;
  const weakerLabel = weakerIsRussell ? "Russell 2000" : "S&P 500";

  const indexHighlight =
    `Indexes vs 200-day avg — S&P 500 ${fmtPct(spyMetrics.vsSma200Pct)}, Russell 2000 ${fmtPct(iwmMetrics.vsSma200Pct)} ` +
    `(weaker: ${weakerLabel}, intraday nowcast)`;
  const recoveringLabels = [
    spyMetrics.oversoldRecovery || spyMetrics.thrustBounce ? "S&P 500" : null,
    iwmMetrics.oversoldRecovery || iwmMetrics.thrustBounce ? "Russell 2000" : null,
  ].filter((value): value is string => !!value);
  const rsiHighlight =
    spyMetrics.oversoldRecovery || iwmMetrics.oversoldRecovery
      ? `Index RSI recovering — ${recoveringLabels.join(" & ")} confirmed oversold trough turning up ` +
        `(S&P: ${fmtRSI(spyMetrics.rsi)}, Russell: ${fmtRSI(iwmMetrics.rsi)}) [intraday nowcast]`
      : spyMetrics.thrustBounce || iwmMetrics.thrustBounce
        ? `Index RSI — live ≥2% bounce with recent RSI under 40 ` +
          `(S&P: ${fmtRSI(spyMetrics.rsi)}, Russell: ${fmtRSI(iwmMetrics.rsi)}). Eases a drawdown; does not authorize buying while stretched vs the 200-day. [intraday nowcast]`
        : `Index RSI — S&P 500: ${fmtRSI(spyMetrics.rsi)}, Russell 2000: ${fmtRSI(iwmMetrics.rsi)} ` +
          `(no oversold-bottom recovery yet) [intraday nowcast]`;
  const retainedInfluences = snapshot.influences.filter(
    (line) =>
      !line.startsWith("Indexes vs 200-day") &&
      !line.startsWith("Index RSI") &&
      !line.toLowerCase().includes("buy-again") &&
      !line.toLowerCase().includes("index rsi recovery")
  );

  const severe = snapshot.aiInputLeveraged && nowcast.regime === "risk_off" && snapshot.score != null && snapshot.score <= 20;
  const label =
    nowcast.regime === "risk_on"
      ? "Bullish"
      : nowcast.regime === "neutral"
        ? "Mildly bullish"
        : nowcast.regime === "elevated"
          ? "Neutral"
          : severe
            ? "Strongly bearish"
            : "Mildly bearish";
  const explanation = !snapshot.aiInputLeveraged
    ? indexOnlyExplanation(nowcast.regime)
    : severe
      ? "Macro news is crisis-level (≤20/100) — severe early warning; use the Strongly bearish cash target even if indexes are still high."
      : nowcast.regime === "risk_on"
        ? "Macro news is supportive and indexes are not stretched vs the 200-day average — or a confirmed oversold RSI reversal has turned up."
        : nowcast.regime === "neutral"
          ? "Signals are mixed. New buys pause until cash equivalents reach the Mildly bullish target; the app does not force sells just to get there."
          : nowcast.regime === "elevated"
            ? "Macro news is mixed and/or the S&P 500 or Russell 2000 is extended vs its 200-day average. New buys pause until cash equivalents reach the Neutral target; the app does not force sells just to get there."
            : "Macro news looks weak or the S&P 500 or Russell 2000 has dropped sharply. New buys pause, and profitable holdings outside the shortlist can be sold until cash equivalents reach the target.";

  return {
    ...snapshot,
    regime: nowcast.regime,
    cashTargetPct: nowcast.cashTargetPct,
    label,
    explanation,
    preferCash: !snapshot.stale && nowcast.regime === "risk_off",
    influences: [indexHighlight, rsiHighlight, ...retainedInfluences],
  };
}

export function effectiveOutlookCashTargetPct(
  outlook: Pick<MarketOutlook, "regime" | "score" | "cashTargetPct">,
  targets: {
    riskOn: number;
    neutral: number;
    elevated: number;
    riskOff: number;
    severe: number;
  }
): number {
  const severe = outlook.regime === "risk_off" && outlook.score != null && outlook.score <= 20;
  void targets;
  const value =
    outlook.regime === "risk_on"
      ? 10
      : outlook.regime === "neutral"
        ? 30
        : outlook.regime === "elevated"
          ? 25
          : severe
            ? 50
            : 35;
  return value;
}

function asNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function highlightsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((line): line is string => typeof line === "string");
}

export function mapMarketOutlookRow(row: Record<string, unknown>): MarketOutlook | null {
  const computedAt = typeof row.computed_at === "string" ? row.computed_at : "";
  const riskRaw = typeof row.risk_classification === "string" ? row.risk_classification.toLowerCase() : "";
  const highlights = highlightsOf(row.highlights);
  const aiInputLeveraged =
    riskRaw !== "unavailable" &&
    !highlights.some((line) => line.toLowerCase().includes("ai input not leveraged"));
  const rawScore = asNumber(row.macro_sentiment_score);
  const regimeRaw = typeof row.regime === "string" ? row.regime : "";
  const cashTargetPct = asNumber(row.cash_target_pct);
  if (!computedAt || cashTargetPct == null || (aiInputLeveraged && rawScore == null)) return null;
  if (regimeRaw !== "risk_on" && regimeRaw !== "neutral" && regimeRaw !== "elevated" && regimeRaw !== "risk_off") {
    return null;
  }
  const score = aiInputLeveraged ? rawScore : null;
  const age = Date.now() - Date.parse(computedAt);
  const stale = !Number.isFinite(age) || age >= STALE_MS;
  const severe = aiInputLeveraged && regimeRaw === "risk_off" && score != null && score <= 20;
  const label =
    regimeRaw === "risk_on"
      ? "Bullish"
      : regimeRaw === "neutral"
        ? "Mildly bullish"
        : regimeRaw === "elevated"
          ? "Neutral"
          : severe
            ? "Strongly bearish"
            : "Mildly bearish";
  const backdrop =
    !aiInputLeveraged || score == null
      ? "Based on index trend & momentum"
      : score < 35
        ? "Economic backdrop looks weak"
        : score < 50
          ? "Economic backdrop is cautious"
          : score < 60
            ? "Economic backdrop is mixed"
            : "Economic backdrop looks supportive";
  const explanation = !aiInputLeveraged
    ? indexOnlyExplanation(regimeRaw)
    : severe
      ? "Macro news is crisis-level (≤20/100) — severe early warning; use the Strongly bearish cash target even if indexes are still high."
      : regimeRaw === "risk_on"
        ? "Macro news looks supportive, and/or index RSI shows an oversold bottom turning up — conditions favor buying again."
        : regimeRaw === "neutral"
          ? "Signals are mixed. New buys pause until cash equivalents reach the Mildly bullish target; the app does not force sells just to get there."
          : regimeRaw === "elevated"
            ? "Macro news is mixed and/or the S&P 500 or Russell 2000 is extended vs its 200-day average. New buys pause until cash equivalents reach the Neutral target; the app does not force sells just to get there."
            : "Macro news looks weak or the S&P 500 or Russell 2000 has dropped sharply. New buys pause, and profitable holdings outside the shortlist can be sold until cash equivalents reach the target.";
  const news = aiInputLeveraged
    ? highlights
        .filter((line) => line.startsWith("NewsScore:"))
        .map((line) => line.slice("NewsScore:".length).trim())
        .filter(Boolean)
    : [];
  const rsiLine = highlights.find((line) => line.startsWith("Index RSI"));
  const factors = highlights
    .filter(
      (line) =>
        line.startsWith("Factor:") &&
        !line.startsWith("Factor: Macro news") &&
        !line.toLowerCase().includes("ai input not leveraged")
    )
    .map((line) => line.slice("Factor:".length).trim())
    .filter((line) => !rsiLine || !/index rsi|oversold-bottom|oversold trough/i.test(line))
    .filter(Boolean);
  const indexes = highlights.filter((line) => line.startsWith("Indexes vs") || line.startsWith("Index RSI"));
  return {
    computedAt,
    score,
    aiInputLeveraged,
    regime: regimeRaw,
    cashTargetPct,
    label,
    backdrop,
    explanation,
    preferCash: !stale && regimeRaw === "risk_off",
    stale,
    influences: [...news, ...indexes, ...factors],
  };
}

export async function fetchLatestMarketOutlook(supabase: SupabaseClient): Promise<MarketOutlook | null> {
  const { data, error } = await supabase
    .from("market_regime_snapshots")
    .select("computed_at,macro_sentiment_score,risk_classification,regime,cash_target_pct,highlights")
    .order("computed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const mapped = mapMarketOutlookRow(data as Record<string, unknown>);
  if (!mapped) return null;
  return applyIntradayMarketOutlookNowcast(supabase, mapped);
}
