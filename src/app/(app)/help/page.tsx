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
    body: "Buy good-quality stocks when they still have more upside, and sell a holding that is in profit so the cash can buy current good-quality stocks. Quality is the composite score. A stock BUY or ADD needs leftover upside above 25% to the analyst target, and a score above 50 when a score is available. You pick the symbols you follow; the app applies that rule with position sizing and timing.",
  },
  {
    category: "overview",
    title: "Current strategy",
    body: "The shortlist is rebuilt from current scores. A holding is not kept on the ranked shortlist just because you own it. After a price rise, leftover upside falls. With a moat score, that can lower the score and drop the holding out of the slots. On High risk, a name that qualified only because leftover upside was above 25% can also leave. A pin keeps the name on the shortlist. When a holding is outside the shortlist, ADD is paused. ADD is also paused when leftover upside is 25% or less, even if the holding is still shortlisted. When shortlist limiting and the risk filter are both on, a profitable holding outside the shortlist can be sold in full when price is above the moving average and either its gain percent is already larger than leftover upside, or cash equivalents are under 20% of the invested amount. If tax consideration is on, that full sale waits until the oldest taxable gain lot is more than 365 days old. Investor mode still aims at the analyst target and skips the Trader early sells, but this outside-shortlist sale can still apply. Loss rotation can sell an underwater holding outside the shortlist when its score is below 50 and a shortlisted holding has a loss within 2 percentage points, then ADD to that shortlisted holding if its score is above 50 and it still has room under twice the stock limit.",
  },
  {
    category: "overview",
    title: "Getting Started",
    body: "Add stocks to your watchlist, set your portfolio size, and let the app analyze market data to provide personalized recommendations. On the web, quotes refresh automatically about every 5 minutes while the app is open. iOS can also notify you when recommendations become actionable.",
  },
  {
    category: "stock-detail",
    title: "Stock Detail Tabs",
    body: "Tap any stock card to view detailed information in 4 organized tabs: Recommendation (current action and analysis), Snapshot (price and market data), Holdings (position details and trade recording), Strategy (read-only parameters that can only be updated via optimization). On the web, Portfolio and Watchlist rows start folded. Expand a row to see the price chart with its range options, the recommendation comment under the chart, holding information, and latest news. Tap the ticker to open the full stock detail.",
  },
  {
    category: "portfolio",
    title: "Portfolio Size",
    body: "Total capital used to size positions and run backtests. Position sizing and limits scale off this value. The app recommends an optimal watchlist size (10-100 stocks) based on your portfolio size for proper diversification.",
  },
  {
    category: "portfolio",
    title: "Shortlist heart",
    body: "On stock detail and Watchlist rows, the heart is filled when you hold the name and an outline when you do not. A blue heart with no slash means you pinned the name. A green heart with no slash means risk and score shortlisted it. A heart in the normal text color with a slash means it is not shortlisted. A blue heart with a slash means you removed a name that risk and score had shortlisted. Pins and exclusions are kept when the shortlist is rebuilt. The Symbol column tooltip explains ticker colors on Watchlist and Portfolio. On Watchlist, green is shortlisted by risk and score, blue is a name you pinned or a name you removed from that auto shortlist, and the normal text color is a name that is not shortlisted. On Portfolio, green is a holding shortlisted by risk and score, blue is a holding you pinned or a holding you removed from that auto shortlist, and the normal text color is a holding outside the shortlist that you did not remove from the auto shortlist. Portfolio has no white tickers because every row is a holding. Portfolio rows do not show the heart; open the holding to see it. Next to the ticker, App Shortlisted is green, You Shortlisted is blue, Excluded is blue, and Not Shortlisted uses the normal text color. A holding outside the shortlist is Not Shortlisted unless it is pinned or you removed it from the auto shortlist. An excluded name shows Excluded : Add to Shortlist. Remove from shortlist sits next to App Shortlisted, including an app-shortlisted holding or ETF holding. An unheld ETF can be removed. Tapping the heart asks before a change. Removing a watchlist name frees its slot for the next ranked name. Removing an app-shortlisted holding excludes it, and recommendations including SELL and REDUCE stop until it is allowed again. A pinned holding can be unpinned. If risk and score still shortlist it, the heart turns green. If it would not qualify, the heart uses the normal text color and gets a slash. On Watchlist, labeled toolbar buttons filter the list. Actionable shows a bolt before the label, filled when that filter is on. Shortlisted shows a heart before the label: a grey outline heart for All stocks, a filled heart for Shortlisted, and a filled heart with a slash for Not shortlisted. Holdings shows a briefcase before the label: a grey outline briefcase for All names, a filled briefcase for Holdings, and a briefcase with a slash for Not holdings. All stocks cycles all names, Shortlisted including pins, and Not shortlisted. All names cycles every name, Holdings, and Not holdings. Use them together to see the complete shortlist, shortlisted holdings, or names outside the shortlist. On Portfolio, Actionable shows the same bolt before the label. All holdings shows the same heart before the label and cycles every holding, Shortlisted including pins, and Not shortlisted.",
  },
  {
    category: "portfolio",
    title: "Enforce Ideal Watchlist Size",
    body: "Setting that limits the shortlist to the watchlist size for your portfolio. With Targeted ETF share on, every ETF and mutual fund treated as an ETF stays on the shortlist. Those ETFs share one slot budget equal to the desired ETF percent. Each ETF’s stock limit is that budget divided by how many ETFs you hold. Individual-stock slots stay the rest, and adding ETFs does not take more of them. Changing risk raises the desired split to the default if it is below it (Low 62% ETFs, Medium 38%, High 12%) and leaves it unchanged if already above. The app stays within about 10 points of that share. With no ETFs, no slots are reserved. Only the remaining slots go to non-ETF names that pass the risk filter when it is on and score above 50, highest score first. A holding is not kept on that ranked shortlist just because you own it. After a price rise it can leave if its score, rank, or risk fit falls. A pin keeps it on the shortlist. Holdings outside the shortlist have ADD paused and can still show REDUCE/SELL. When the limit is off, qualifying names across your watchlist can receive recommendations.",
  },
  {
    category: "portfolio",
    title: "Composite Score",
    body: "Stocks are ranked by the composite score. Without a moat score, leftover upside vs the analyst target is not part of the score; it is still a BUY/ADD gate, and stocks need more than 25% expected return. When a moat score is present, leftover upside is part of the score. When at least one quality metric is available (ROE, debt/equity, profit margin, PEG) and no moat score is present, weighting is Analyst 25, Market Cap 15, Quality 60. Inside quality, legs are ROE 35, debt/equity 30, margin 20, and PEG or PEGY 15, renormalized if a metric is missing. PEGY replaces PEG when the payout is under 51%: price divided by earnings growth plus dividend yield. A higher payout keeps plain PEG. When a moat score is present, weighting is Moat 20, ROE 15, debt/equity 10, PEG or PEGY 10, upside 25, analyst 15, and market cap 5 (missing legs contribute 0). Upside points are the share of 40% leftover upside, capped at the full 25, so a price rise that cuts leftover upside lowers that score. Leftover upside uses the analyst high target when the analyst rating is 4.5 or higher. If the analyst rating is missing, a moat score of 80 or higher uses the high target. Otherwise leftover upside uses the median target. A price change does not switch that target. ROE of about 15% is treated as a pass. If none of those quality metrics are available or the symbol is an ETF, scoring falls back to Analyst 60, Market Cap 40.",
  },
  {
    category: "portfolio",
    title: "Stock Limit Calculation",
    body: "Stock Limit = (Portfolio Size ÷ Recommended Watchlist Size) × Risk Multiplier. An ETF stock limit is the desired ETF share of the portfolio, divided by how many ETFs you hold. More ETFs make each limit smaller. There is no 3-slot floor. Stocks multiply a cap factor by a beta factor (floor 0.30×): mega-cap $50B+ 1.0×, large $10B+ 0.90×, mid $2B+ 0.60×, small $300M+ 0.45×, micro/unknown 0.35×; beta 1.2–1.5 0.85×, 1.5–2.0 0.70×, 2.0+ 0.55×.",
  },
  {
    category: "portfolio",
    title: "Transaction Limit",
    body: "Maximum dollars per individual buy/sell. ETFs use 25% of Stock Limit. Stocks use 25% of Stock Limit, or 18% when market cap is under $10B or beta is 1.5+, or 15% when cap is under $2B or beta is 2.0+.",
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
    body: "Watchlist filter that shows names currently in your shortlist, including pins. It does not change recommendations by itself. Shortlist limiting is what limits BUY and ADD to the highest-scored names.",
  },
  {
    category: "filters",
    title: "No Recommendation Filter",
    body: "Shows stocks without any recommendation data.",
  },
  {
    category: "filters",
    title: "Stock Shortlisting Process",
    body: "Stocks PM filters your watchlist to focus on high-quality opportunities. When Shortlist by Risk Appetite is enabled in Settings, stocks are screened based on market capitalization and analyst ratings. High risk can also keep a name when leftover upside is above 25%, or when market cap is at least $10 billion and the analyst rating is at least 3.5. Composite score ranking uses the same score as the rest of the app. Without a moat score, leftover upside is the 25% expected-return gate for BUY/ADD, not a ranking factor. With a moat score, leftover upside is 25 points of the ranking score. When shortlist limiting is on and Targeted ETF share is on, every ETF stays on the shortlist and those ETFs share one slot budget equal to the desired ETF percent. Each ETF’s stock limit is that budget divided by how many ETFs you hold. Individual-stock slots stay the rest. Changing risk raises the desired split to the default if it is below it (Low 62% ETFs, Medium 38%, High 12%) and leaves it unchanged if already above. The app stays within about 10 points of that share. Only the remaining slots are filled by non-ETF names that pass the risk filter and score above 50, highest score first. A holding can leave that shortlist after a price rise. A watchlist name that is not held gets no recommendation once it leaves. A holding outside the shortlist still receives a recommendation: ADD is paused, and REDUCE or SELL can still apply. When disabled, all qualifying stocks receive recommendations.",
  },
  {
    category: "signals",
    title: "Recommendations",
    body: "High-level actions (BUY/ADD/SELL/REDUCE/WAIT) based on trend, targets, and position size versus limits. A stock BUY or ADD needs leftover upside above 25%. ADD is paused when the holding is outside the shortlist, and also when leftover upside is 25% or less. Investing mode controls whether RSI and company AI news are available. With RSI on in Trader mode, BUY is never blocked by RSI, ADD can pause when holdings are already above Stock Limit, and some SELL signals wait for overbought RSI to start reversing.",
  },
  {
    category: "signals",
    title: "Investing mode",
    body: "Investor (Long-term) holds toward the analyst target, or your stock profit-target fallback when no analyst target exists. It turns off RSI and company AI news. Market outlook can stay on. A holding that has left the shortlist can still be sold in profit under the outside-shortlist rule, so the cash can buy a current shortlisted name. Trader makes RSI and company AI news available and can sell earlier when RSI is overbought with little leftover upside, or when score, RSI, and AI are all weak.",
  },
  {
    category: "signals",
    title: "Use AI (sentiment score) for recommendations",
    body: "Trader mode and Premium. Uses each company’s news score only. A fresh score below 50 can turn BUY or ADD into WAIT. A score of 65 or higher can delay a SELL near the target. Missing, stale, or ETF scores do not change the action. This switch does not turn market outlook on or off.",
  },
  {
    category: "signals",
    title: "Stock-specific AI score",
    body: "Each non-ETF stock can have a 0–100 score from recent company news (and related event context). Only scores refreshed within about 3 days are used. When the setting is on: (1) BUY/ADD — if the score is below 50 (cautious to bearish), an otherwise valid buy becomes WAIT; (2) SELL at/near analyst target — if the score is 65 or higher (bullish), SELL can wait while news still looks constructive. Missing, zero, stale, or ETF scores do not block actions. See News and stock detail for the digest behind the score.",
  },
  {
    category: "signals",
    title: "Market outlook (indexes + macro)",
    body: "Premium, and available in both Investing modes. Built from the S&P 500 and Russell 2000 versus their 200-day averages, index RSI(14), and a macro news score. Labels are Bullish, Mildly bullish, Neutral, Mildly bearish, and Strongly bearish. Cash-equivalent targets are fixed at 10%, 30%, 25%, 35%, and 50%. Turning Use market outlook off hides it from recommendations and does not turn company AI news on or off.",
  },
  {
    category: "signals",
    title: "How market outlook changes recommendations",
    body: "When Use market outlook is on, new BUY/ADD pause while cash equivalents are below the current outlook target. Once cash is back at target, buys can resume. In a Mildly bearish or Strongly bearish outlook the app also sells profitable holdings outside the shortlist until the cash gap is filled, then may trim an oversized holding. It does not sell a shortlisted name just because one-year upside is low.",
  },
  {
    category: "stock-detail",
    title: "Trade Recording",
    body: "Record a buy or sell from each stock's detail view. A sell asks for the account when the stock is held in more than one account, then sells the oldest open lots in that account first and adds the proceeds to that account's cash.",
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
    title: "Settings and what they change",
    body: "Shortlist & Limit stocks for Portfolio size: on, BUY and ADD stay inside the ideal watchlist for your portfolio size. Off, qualifying names across the watchlist can be recommended. Diversify shortlist by sector: after score rank, at most 25% of stock slots come from one sector. Sector-focused ETFs count; broad ETFs do not. Pinned names stay. A holding is not kept on the shortlist by this cap just because you own it. Shortlist by Risk Appetite: Low keeps larger, higher-rated companies; Medium adds more large caps; High is the widest set, and can also keep a name when leftover upside is above 25%. Desired split of ETFs and individual stocks sets one ETF share. Changing risk raises it to the default if below it (Low 62% ETFs, Medium 38%, High 12%) and leaves it unchanged if already above. When shortlist limiting is on, ETFs share one slot budget equal to the desired ETF percent. Each ETF’s stock limit is that budget divided by how many ETFs you hold. Individual-stock slots stay the rest. Adding ETFs makes each ETF limit smaller and does not take more stock slots. Only the leftover slots go to stocks that pass the risk filter and score above 50. Off, each ETF still uses 3 slots if the shortlist limit is on, without scaling to the percent. Investing mode: Investor (Long-term) holds toward the analyst target and turns off RSI and company AI news. A profitable holding that has left the shortlist can still be sold. Trader makes those options available. Use market outlook: Premium, either mode. A weak outlook can pause new buys until cash equivalents reach the fixed target for that outlook. Use RSI: Trader only, fixed period 14, oversold 30, overbought 70, buffer 5, rising days 2. It does not block the first BUY. Company AI news: Trader and Premium. A weak company score can pause that stock’s BUY or ADD. Tax consideration: avoids a full SELL of short-term taxable lots under 365 days. Retirement accounts are unchanged, and REDUCE can still use long-term, retirement, or loss lots. ETF profit target: SELL when the ETF gain reaches that percent. Stock profit target: used only when there is no analyst target. Timezone sets how dates and market hours are shown.",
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
