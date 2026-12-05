"use client";

import { useMemo, useState, useCallback } from "react";
import { motion, useReducedMotion, AnimatePresence } from "framer-motion";
import {
  BookOpen,
  LayoutGrid,
  Wallet,
  Filter,
  LineChart,
  SlidersHorizontal,
  User,
  Search,
  HelpCircle,
} from "lucide-react";

type HelpCategory = "overview" | "stock-detail" | "portfolio" | "filters" | "signals" | "advanced" | "account";

type Section = { category: HelpCategory; title: string; body: string };

const CATEGORY_META: {
  id: HelpCategory;
  label: string;
  blurb: string;
  icon: typeof BookOpen;
}[] = [
  { id: "overview", label: "Overview", blurb: "What Stocks PM is and how to start", icon: BookOpen },
  { id: "stock-detail", label: "Stock detail", blurb: "Tabs, trades, and strategy", icon: LayoutGrid },
  { id: "portfolio", label: "Portfolio & limits", blurb: "Sizing, caps, and watchlist rules", icon: Wallet },
  { id: "filters", label: "Filters & lists", blurb: "Shortlisting and list views", icon: Filter },
  { id: "signals", label: "Recommendations", blurb: "Actions and how they’re chosen", icon: LineChart },
  { id: "advanced", label: "Optimization", blurb: "Parameter sweeps and tuning", icon: SlidersHorizontal },
  { id: "account", label: "Account", blurb: "Alerts and profile", icon: User },
];

const SECTIONS: Section[] = [
  {
    category: "overview",
    title: "How Stocks PM Works",
    body: "Stocks PM is designed for investors who have already identified promising stocks. You pick the symbols you believe in; the app applies technical rules and tuned parameters to suggest position sizing, timing, and risk-aware actions. It doesn’t pick stocks for you—it helps you get more from the names you already follow.",
  },
  {
    category: "overview",
    title: "Getting Started",
    body: "Add stocks to your watchlist, set your portfolio size, and let the app analyze market data to provide personalized recommendations. On the web, quotes refresh automatically about every 5 minutes while the app is open. iOS can also notify you when recommendations become actionable.",
  },
  {
    category: "stock-detail",
    title: "Stock Detail Tabs",
    body: "Tap any stock card to view detailed information in 4 organized tabs: Recommendation (current action and analysis), Snapshot (price and market data), Holdings (position details and trade recording), Strategy (read-only parameters that can only be updated via optimization).",
  },
  {
    category: "portfolio",
    title: "Portfolio Size",
    body: "Total capital used to size positions and run backtests. Position sizing and limits scale off this value. The app recommends an optimal watchlist size (10-100 stocks) based on your portfolio size for proper diversification.",
  },
  {
    category: "portfolio",
    title: "Enforce Ideal Watchlist Size",
    body: "Profile setting that limits recommendations and portfolio views to your ideal portfolio size (based on portfolio amount) ranked by composite score. When enabled, only top-scored stocks are included in recommendation display and sizing views. When disabled, all stocks in watchlist are considered. Helps focus on highest-conviction picks. Note: Holdings are always included in recommendations. ETFs are included first and each ETF consumes 3 shortlist slots by default. If you have at least one ETF but fewer names than the min ETF share, slot cost and ETF size limits scale up instead of asking you to add more ETFs.",
  },
  {
    category: "portfolio",
    title: "Composite Score",
    body: "Stocks are ranked using analyst rating, market cap, and a quality bucket. Leftover upside vs the analyst target is not part of the score; it is a separate BUY/ADD gate (stocks need more than 25% expected return). When at least one quality metric is available (ROE, debt/equity, profit margin, PEG), weighting is Analyst 25, Market Cap 15, Quality 60. Inside quality, legs are ROE 35, debt/equity 30, margin 20, PEG 15, renormalized if a metric is missing. ROE of about 15% is treated as a pass. A small dividend bonus can apply when payout is under 51% and ROE is not already high, capped at 4 points. If none of those quality metrics are available or the symbol is an ETF, scoring falls back to Analyst 60, Market Cap 40.",
  },
  {
    category: "portfolio",
    title: "Stock Limit Calculation",
    body: "Stock Limit = (Portfolio Size ÷ Recommended Watchlist Size) × Risk Multiplier. ETFs start at 10× (scaled up if fewer ETF names than the min share). Stocks multiply a cap factor by a beta factor (floor 0.30×): mega-cap $50B+ 1.0×, large $10B+ 0.90×, mid $2B+ 0.60×, small $300M+ 0.45×, micro/unknown 0.35×; beta 1.2–1.5 0.85×, 1.5–2.0 0.70×, 2.0+ 0.55×.",
  },
  {
    category: "portfolio",
    title: "Transaction Limit",
    body: "Maximum dollars per individual buy/sell. ETFs use 10% of Stock Limit. Stocks use 25% of Stock Limit, or 18% when market cap is under $10B or beta is 1.5+, or 15% when cap is under $2B or beta is 2.0+.",
  },
  {
    category: "portfolio",
    title: "Percent below AVG for rebuying",
    body: "Percent below the average price of your holding to wait for before adding to positions. Higher = more patient (requires deeper pullbacks).",
  },
  {
    category: "filters",
    title: "Current Holding Filter",
    body: "Shows only symbols where quantity is greater than zero.",
  },
  {
    category: "filters",
    title: "Actionable Filter",
    body: "Shows only stocks with BUY, ADD, SELL, or REDUCE recommendations (excludes WAIT states).",
  },
  {
    category: "filters",
    title: "Shortlisted Filter",
    body: "Shows all stocks with any recommendation (BUY/SELL/REDUCE/WAIT*). Excludes stocks without recommendation data.",
  },
  {
    category: "filters",
    title: "No Recommendation Filter",
    body: "Shows stocks without any recommendation data.",
  },
  {
    category: "filters",
    title: "Stock Shortlisting Process",
    body: "Stocks PM intelligently filters your watchlist to focus on high-quality opportunities. When Shortlist by Risk Appetite is enabled in Settings, stocks are screened based on market capitalization and analyst ratings. Composite score ranking then uses the same score as the rest of the app: analyst rating, market cap, and quality metrics when available. Leftover upside is applied later as the 25% expected-return gate for BUY/ADD, not as a ranking factor. The same filters apply to both watchlist views and live recommendations for consistency. When Shortlist & Limit stocks for Portfolio size is enabled, ETFs are included first and each ETF consumes 3 slots from the ideal watchlist size (scaled up if fewer ETF names than the min share) before non-ETF stock slots are filled by score rank. Names outside the shortlisted set show HOLD or no recommendation. When disabled, all qualifying stocks receive recommendations.",
  },
  {
    category: "signals",
    title: "Recommendations",
    body: "High-level actions (BUY/ADD/SELL/REDUCE/WAIT) based on trend, targets, and position size versus limits. Recommendation mode (Long-term or Active) controls whether RSI and AI options are available. With RSI gating enabled in Active mode, BUY is never blocked by RSI, ADD can be blocked only when holdings are already above Stock Limit, and some SELL signals can wait for overbought reversal confirmation.",
  },
  {
    category: "signals",
    title: "Recommendation mode",
    body: "Long-term mode holds until analyst target. RSI and AI guidance are turned off to avoid conflicts. Active mode enables RSI and AI guidance. SELL can trigger when RSI is overbought with low upside (<10%), or when score/RSI/AI are all weak with low upside (<15%).",
  },
  {
    category: "signals",
    title: "Use AI (sentiment score) for recommendations",
    body: "Available in Active mode (Premium). “Use AI (sentiment score) for recommendations” applies company-level AI news scores. Market outlook is a separate Premium setting and can stay on in Long-term mode. When that outlook setting is off, the dashboard outlook control is hidden and outlook does not change BUY or ADD.",
  },
  {
    category: "signals",
    title: "Stock-specific AI score",
    body: "Each non-ETF stock can have a 0–100 score from recent company news (and related event context). Only scores refreshed within about 3 days are used. When the setting is on: (1) BUY/ADD — if the score is below 50 (cautious to bearish), an otherwise valid buy becomes WAIT; (2) SELL at/near analyst target — if the score is 65 or higher (bullish), SELL can wait while news still looks constructive. Missing, zero, stale, or ETF scores do not block actions. See News and stock detail for the digest behind the score.",
  },
  {
    category: "signals",
    title: "Market outlook (indexes + macro)",
    body: "Separately from per-stock scores, Stocks PM builds a shared market outlook from macro news plus S&P 500 and Russell 2000 vs their 200-day averages, with index RSI(14) as a recovery signal (oversold trough turning up). Prefer cash / Defensive are early warnings while markets can still be elevated; Severe is reserved for crisis-level news (≤20/100). Outlook labels map to suggested cash % of portfolio (editable on iOS Profile when Use market outlook is on; defaults Favorable 10%, Mixed 30%, Prefer cash 50%, Defensive 70%, Severe 90%). On the dashboard Recommended Actions header, and on iOS Home, open the outlook control to read the current outlook.",
  },
  {
    category: "signals",
    title: "How market outlook changes recommendations",
    body: "When the AI setting is on and outlook is Neutral, Mildly bearish, or Strongly bearish: new BUY/ADD is paused only while your cash is still below the suggested cash % for that outlook. Once cash is at or above the target, buys can proceed (subject to the usual gates). The app can also push raise-cash SELL or REDUCE while under the cash target — but only for holdings outside the Top N shortlist with unrealized gain, names with little leftover upside, or oversized holdings that are still in profit. It does not force sells on shortlisted core names just to hit the cash target. When outlook is Bullish (including after an index RSI bottom recovery with decent macro news), cash preference eases and new buys are allowed again. Full market-outlook cash tilt currently ships on iOS; web applies the stock AI score gate from the same setting.",
  },
  {
    category: "stock-detail",
    title: "Trade Recording",
    body: "Record buy/sell transactions from each stock's detail view. Enter quantity, price, and account fields there to update positions, tax lots, and recommendations.",
  },
  {
    category: "stock-detail",
    title: "Strategy Parameters",
    body: "Initiate position at moving avg (days), Percent below AVG for rebuying, Targeted holding size, and Transaction amount for each Buy/Add are displayed read-only. To modify these, run optimization on the stock to find better parameter combinations.",
  },
  {
    category: "advanced",
    title: "Optimization",
    body: "Runs parameter sweeps (moving average days, percent below average for rebuying, limits) on historical data to find better combos for returns and risk. Apply optimized parameters to update strategy settings.",
  },
  {
    category: "account",
    title: "Notifications",
    body: "Receive iOS notifications when recommendations change from WAIT to actionable (BUY/ADD/SELL/REDUCE). Enable notifications in iOS Settings for alerts even when the app is closed.",
  },
  {
    category: "account",
    title: "Profile & Settings",
    body: "Access account information, subscription management, timezone/country settings, and the latest quote refresh time in Settings.",
  },
];

function slugify(title: string) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function sectionMatchesQuery(s: Section, q: string) {
  if (!q.trim()) return true;
  const t = `${s.title} ${s.body}`.toLowerCase();
  return t.includes(q.trim().toLowerCase());
}

export default function HelpPage() {
  const reduceMotion = useReducedMotion();
  const [query, setQuery] = useState("");
  const [highlightCategory, setHighlightCategory] = useState<HelpCategory | null>(null);

  const filtered = useMemo(() => SECTIONS.filter((s) => sectionMatchesQuery(s, query)), [query]);

  const sectionsByCategory = useMemo(() => {
    const map = new Map<HelpCategory, Section[]>();
    for (const c of CATEGORY_META) map.set(c.id, []);
    for (const s of filtered) {
      map.get(s.category)?.push(s);
    }
    return map;
  }, [filtered]);

  const scrollToCategory = useCallback((id: HelpCategory) => {
    setHighlightCategory(id);
    document.getElementById(`help-category-${id}`)?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    window.setTimeout(() => setHighlightCategory(null), 1400);
  }, [reduceMotion]);

  const listContainerVariants = reduceMotion
    ? undefined
    : {
        hidden: {},
        show: {
          transition: { staggerChildren: 0.055, delayChildren: 0.03 },
        },
      };

  const listItemVariants = reduceMotion
    ? undefined
    : {
        hidden: { opacity: 0, y: 14 },
        show: {
          opacity: 1,
          y: 0,
          transition: { duration: 0.34, ease: [0.22, 1, 0.36, 1] },
        },
      };

  const heroMotion = reduceMotion
    ? {}
    : { initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] } } };

  return (
    <div className="w-full pb-16">
      <motion.header
        className="relative overflow-hidden rounded-3xl border border-border bg-elevated px-6 py-10 shadow-[var(--theme-shadow-card)] sm:px-10 sm:py-12"
        {...heroMotion}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.55] dark:opacity-40"
          aria-hidden
          style={{
            background:
              "radial-gradient(ellipse 80% 60% at 12% -10%, color-mix(in srgb, var(--theme-primary) 28%, transparent), transparent 55%), radial-gradient(ellipse 70% 50% at 92% 0%, color-mix(in srgb, var(--theme-primary-light) 18%, transparent), transparent 50%)",
          }}
        />
        <div className="relative flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-primary dark:bg-primary/15">
              <HelpCircle className="h-3.5 w-3.5" aria-hidden />
              Guide
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">Help &amp; glossary</h1>
            <p className="text-base leading-relaxed text-subtle sm:text-lg">
              Same topics as the Stocks PM mobile app—organized so you can scan or search.
            </p>
          </div>
          <div className="relative w-full shrink-0 lg:max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search topics…"
              className="no-ui-hover w-full rounded-2xl border border-border bg-background py-3 pl-10 pr-4 text-sm text-foreground shadow-sm placeholder:text-subtle focus:outline-none focus:ring-2 focus:ring-primary/35"
              aria-label="Search help topics"
            />
          </div>
        </div>
      </motion.header>

      <div className="mt-8 sm:mt-10 xl:grid xl:grid-cols-12 xl:gap-10">
        <aside className="mb-10 hidden xl:col-span-3 xl:block">
          <nav
            className="sticky top-6 space-y-1 rounded-2xl border border-border bg-elevated p-3 shadow-[var(--theme-shadow-card)]"
            aria-label="On this page"
          >
            <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-subtle">On this page</p>
            {CATEGORY_META.map((cat) => {
              const count = sectionsByCategory.get(cat.id)?.length ?? 0;
              if (count === 0) return null;
              const Icon = cat.icon;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => scrollToCategory(cat.id)}
                  className="no-ui-hover flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted/80"
                >
                  <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <span className="font-medium">{cat.label}</span>
                  <span className="ml-auto text-xs tabular-nums text-subtle">{count}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <div className="min-w-0 space-y-14 xl:col-span-9">
          <AnimatePresence mode="popLayout">
            {filtered.length === 0 ? (
              <motion.p
                key="empty"
                initial={reduceMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reduceMotion ? undefined : { opacity: 0 }}
                className="rounded-2xl border border-dashed border-border bg-muted/30 px-6 py-14 text-center text-sm text-subtle"
              >
                No topics match “{query.trim()}”. Try another word or clear the search.
              </motion.p>
            ) : null}
          </AnimatePresence>

          {CATEGORY_META.map((cat) => {
            const items = sectionsByCategory.get(cat.id) ?? [];
            if (items.length === 0) return null;
            const Icon = cat.icon;
            const pulse = highlightCategory === cat.id;

            return (
              <motion.section
                key={cat.id}
                id={`help-category-${cat.id}`}
                className="scroll-mt-6"
                initial={reduceMotion ? false : { opacity: 0, y: 20 }}
                whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-40px" }}
                transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              >
                <div
                  className={`mb-5 flex flex-wrap items-center gap-3 border-b border-border pb-4 transition-[box-shadow] duration-500 ${
                    pulse ? "rounded-t-xl ring-2 ring-primary/35 ring-offset-2 ring-offset-background" : ""
                  }`}
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/15 text-primary dark:bg-primary/20">
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">{cat.label}</h2>
                    <p className="text-sm text-subtle">{cat.blurb}</p>
                  </div>
                </div>

                <motion.ul
                  className="grid gap-4 sm:grid-cols-2"
                  variants={listContainerVariants}
                  initial={reduceMotion ? false : "hidden"}
                  animate={reduceMotion ? undefined : "show"}
                >
                  {items.map((s) => (
                    <motion.li key={s.title} variants={listItemVariants} layout={!reduceMotion} className="list-none">
                      <article
                        id={`help-${slugify(s.title)}`}
                        className="group ui-hover-lift flex h-full flex-col rounded-2xl border border-border bg-elevated p-5 dark:border-foreground/10"
                      >
                        <div className="mb-3 h-0.5 w-10 rounded-full bg-gradient-to-r from-primary to-primary/40 transition-[width] duration-300 group-hover:w-14" />
                        <h3 className="text-base font-semibold leading-snug text-foreground">{s.title}</h3>
                        <p className="mt-2 flex-1 text-sm leading-relaxed text-subtle">{s.body}</p>
                      </article>
                    </motion.li>
                  ))}
                </motion.ul>
              </motion.section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
