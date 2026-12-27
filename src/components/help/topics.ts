import type { ShortlistHeartAppearance } from "@/components/stock/ShortlistHeart";

/** A paragraph, or a [term, explanation] row. A row can show the shortlist heart it explains. */
export type HelpBlock = string | readonly [term: string, text: string, heart?: ShortlistHeartAppearance];
export type HelpTopic = { title: string; body: readonly HelpBlock[] };
export type HelpGroup = { id: string; label: string; topics: readonly HelpTopic[] };

export const HELP_GROUPS: readonly HelpGroup[] = [
  {
    id: "overview",
    label: "Overview",
    topics: [
      {
        title: "How Stocks PM works",
        body: [
          "Buy good-quality stocks when they still have more upside, and sell a holding that is in profit so the cash can buy current good-quality stocks.",
          "Quality is the composite score. A stock Buy or Add needs leftover upside above 25% to the analyst target, and a score above 50 when a score is available. You pick the symbols you follow. The app applies that rule with position sizing and timing.",
        ],
      },
      {
        title: "Current strategy",
        body: [
          ["Rebuilt from current scores", "The shortlist is rebuilt from current scores. A holding is not kept on the ranked shortlist just because you own it. A pin keeps the name on the shortlist."],
          ["After a price rise", "Leftover upside falls. With a moat score, that can lower the score and drop the holding out of the slots. On High risk, a name that qualified only because leftover upside was above 25% can also leave."],
          ["When Add pauses", "Add is paused when a holding is outside the shortlist. It is also paused when leftover upside is 25% or less, even if the holding is still shortlisted."],
          ["Selling outside the shortlist", "When shortlist limiting and the risk filter are both on, a profitable holding outside the shortlist can be sold in full when price is above the moving average and either its gain percent is already larger than leftover upside, or cash equivalents are under 20% of the invested amount."],
          ["With tax consideration on", "That full sale waits until the oldest taxable gain lot is more than 365 days old."],
          ["Investor mode", "Still aims at the analyst target and skips the Trader early sells, but this outside-shortlist sale can still apply."],
          ["Loss rotation", "Can sell an underwater holding outside the shortlist when its score is below 50 and a shortlisted holding has a loss within 2 percentage points. It then adds to that shortlisted holding if its score is above 50 and it still has room under twice the stock limit."],
        ],
      },
      {
        title: "Getting started",
        body: [
          "Add stocks to your watchlist, set your portfolio size, and let the app analyze market data to provide personalized recommendations.",
          "To bring in what you already own, use Import CSV in the top bar. Record each buy or sell with Record trade, also in the top bar. Today shows your total value and next moves.",
          "On the web, quotes refresh automatically about every 5 minutes while the app is open. iOS can also notify you when recommendations become actionable.",
        ],
      },
    ],
  },
  {
    id: "stock-detail",
    label: "Stock detail",
    topics: [
      {
        title: "What a stock’s page shows",
        body: [
          "Open any stock to see its details.",
          ["Recommendation", "Current action, its size, and why: every check it passed or failed."],
          ["Price and market data", "The price chart with its range options, key numbers, analyst ratings, score and latest news."],
          ["Your position", "What you hold, what you paid, and each purchase. Record trades from here too."],
          ["Rules", "The settings used for this stock."],
          "On the web, Portfolio and Watchlist rows start folded. Expand a row for a short summary, or select the stock to open its full details.",
        ],
      },
      {
        title: "Recording trades",
        body: [
          "Use Record trade in the top bar, or record a buy or sell from a stock’s details.",
          "A sell asks for the account when the stock is held in more than one account, then sells the oldest open lots in that account first and adds the proceeds to that account’s cash.",
        ],
      },
      {
        title: "A stock’s rules",
        body: [
          "Each stock has its own rules, shown at the end of its details.",
          ["Average price line", "The moving average, in days, that a price is compared with before a position is started."],
          ["Add discount", "How far below your average price to wait before adding to a position. Higher is more patient, because it needs a deeper pullback."],
          ["Most to hold", "The targeted holding size."],
          ["Most per trade", "The amount for each Buy or Add."],
          "Run an optimization to find better combinations from past prices, or change them yourself with Edit rules.",
        ],
      },
    ],
  },
  {
    id: "portfolio",
    label: "Portfolio and limits",
    topics: [
      {
        title: "Portfolio size",
        body: [
          "Total capital used to size positions and run backtests. Position sizing and limits scale off this value. The app recommends an optimal watchlist size (7 to 75 stocks) based on your portfolio size for proper diversification.",
        ],
      },
      {
        title: "Shortlist hearts and ticker colors",
        body: [
          ["Green, no slash", "Shortlisted by risk and score.", "automatic"],
          ["Blue, no slash", "You pinned it to the shortlist.", "manual"],
          ["Blue, with a slash", "Risk and score had shortlisted it, and you took it off.", "removedAuto"],
          ["Normal text color, with a slash", "Not shortlisted.", "outside"],
          ["Filled or outline", "The heart is filled when you hold the stock and an outline when you do not."],
          ["Tickers", "Use the same colors on Watchlist, Portfolio and everywhere else. An outlined ticker is an ETF."],
          "Pins and exclusions are kept when the shortlist is rebuilt. Selecting the heart asks before a change.",
          ["Removing a watchlist name", "Frees its slot for the next ranked name. An ETF you do not hold can be removed too."],
          ["Removing a holding", "Excludes an app-shortlisted holding, including an ETF. Its recommendations, including Sell and Trim, stop until it is allowed again."],
          ["Unpinning", "If risk and score still shortlist the holding, the heart turns green. If it would not qualify, the heart uses the normal text color and gets a slash."],
        ],
      },
      {
        title: "Shortlist size limit",
        body: [
          "A setting that limits the shortlist to the watchlist size for your portfolio. When it is off, qualifying names across your watchlist can receive recommendations.",
          ["ETFs", "With Targeted ETF share on, every ETF and mutual fund treated as an ETF stays on the shortlist. Those ETFs share one slot budget equal to the desired ETF percent. Each ETF’s stock limit is that budget divided by how many ETFs you hold. The ETF share target is independent of risk appetite. The app stays within about 10 points of that share. With no ETFs, no slots are reserved."],
          ["Stocks", "Individual-stock slots stay the rest, and adding ETFs does not take more of them. Only the remaining slots go to non-ETF names that pass the risk filter when it is on and score above 50, highest score first."],
          ["Holdings", "A holding is not kept on that ranked shortlist just because you own it. After a price rise it can leave if its score, rank, or risk fit falls. A pin keeps it on the shortlist. Holdings outside the shortlist have Add paused and can still show Trim or Sell."],
        ],
      },
      {
        title: "Composite score",
        body: [
          "Stocks are ranked by the composite score. What goes into it depends on the data available.",
          ["With a moat score", "Moat 20, ROE 15, debt/equity 10, PEG or PEGY 10, upside 25, analyst 15, and market cap 5. Missing parts contribute 0."],
          ["With quality metrics but no moat score", "When at least one quality metric is available (ROE, debt/equity, profit margin, PEG): Analyst 25, Market Cap 15, Quality 60. Inside quality: ROE 35, debt/equity 30, margin 20, and PEG or PEGY 15, renormalized if a metric is missing."],
          ["With neither, or an ETF", "Analyst 60, Market Cap 40."],
          ["Leftover upside", "Without a moat score, leftover upside to the analyst target is not part of the score. It is still a Buy and Add gate, and stocks need more than 25% expected return. With a moat score, upside points are the share of 40% leftover upside, capped at the full 25, so a price rise that cuts leftover upside lowers that score."],
          ["Which target is used", "The analyst high target when the analyst rating is 4.5 or higher. If the analyst rating is missing, a moat score of 80 or higher uses the high target. Otherwise the median target. A price change does not switch that target."],
          ["PEG and PEGY", "PEGY replaces PEG when the payout is under 51%: price divided by earnings growth plus dividend yield. A higher payout keeps plain PEG."],
          ["ROE", "About 15% is treated as a pass."],
        ],
      },
      {
        title: "Stock limit",
        body: [
          "Stock limit = (portfolio size ÷ recommended watchlist size) × risk multiplier. The multiplier for stocks is a cap factor times a beta factor, never below 0.30×.",
          ["Company size", "$50B and up 1.0×, $10B and up 0.90×, $2B and up 0.60×, $300M and up 0.45×, smaller or unknown 0.35×."],
          ["Beta", "1.2 to 1.5 0.85×, 1.5 to 2.0 0.70×, 2.0 and up 0.55×."],
          ["ETFs", "The desired ETF share of the portfolio, divided by how many ETFs you hold. More ETFs make each limit smaller. There is no 3-slot floor."],
        ],
      },
      {
        title: "Transaction limit",
        body: [
          "The most to spend or sell in one trade.",
          ["ETFs", "25% of the stock limit."],
          ["Stocks", "25% of the stock limit. 18% when market cap is under $10B or beta is 1.5 or higher. 15% when market cap is under $2B or beta is 2.0 or higher."],
        ],
      },
    ],
  },
  {
    id: "filters",
    label: "Filters and lists",
    topics: [
      {
        title: "Filtering your lists",
        body: [
          ["Shortlisted", "Names currently in your shortlist, including pins. It does not change recommendations by itself. Shortlist limiting is what limits Buy and Add to the highest-scored names."],
          ["Not shortlisted", "Names outside the shortlist."],
          ["Owned", "Only symbols where quantity is greater than zero."],
          ["Actionable", "Only stocks with a Buy, Add, Sell, or Trim recommendation. Leaves out waiting states."],
          ["No recommendation", "Stocks without any recommendation data."],
          "Use filters together to see the complete shortlist, shortlisted holdings, or names outside the shortlist.",
        ],
      },
      {
        title: "How stocks get shortlisted",
        body: [
          "Stocks PM filters your watchlist to focus on high-quality opportunities. When disabled, all qualifying stocks receive recommendations.",
          ["Risk screen", "When Shortlist by Risk Appetite is on in Settings, stocks are screened by market capitalization and analyst ratings. High risk can also keep a name when leftover upside is above 25%, or when market cap is at least $10 billion and the analyst rating is at least 3.5."],
          ["Ranking", "Uses the same composite score as the rest of the app. Without a moat score, leftover upside is the 25% expected-return gate for Buy and Add, not a ranking factor. With a moat score, it is 25 points of the ranking score."],
          ["Slots", "When shortlist limiting and Targeted ETF share are on, every ETF stays on the shortlist and those ETFs share one slot budget equal to the desired ETF percent. Only the remaining slots are filled by non-ETF names that pass the risk filter and score above 50, highest score first."],
          ["Leaving the shortlist", "A holding can leave after a price rise. It still receives a recommendation: Add is paused, and Trim or Sell can still apply. A watchlist name that is not held gets no recommendation once it leaves."],
        ],
      },
    ],
  },
  {
    id: "signals",
    label: "Recommendations",
    topics: [
      {
        title: "What each recommendation means",
        body: [
          "Recommendations are based on trend, targets, and position size versus limits.",
          ["Buy", "Start a position. A stock needs leftover upside above 25%."],
          ["Add", "Buy more of a holding. Needs leftover upside above 25%. Paused when the holding is outside the shortlist, and also when leftover upside is 25% or less."],
          ["Trim", "Sell part of a holding. Called REDUCE in the iPhone app."],
          ["Sell", "Sell the holding."],
          ["Wait", "Nothing to do yet."],
          "Investing mode controls whether RSI and company AI news are available. With RSI on in Trader mode, Buy is never blocked by RSI, Add can pause when holdings are already above the stock limit, and some Sell signals wait for overbought RSI to start reversing.",
        ],
      },
      {
        title: "Investing mode",
        body: [
          ["Investor (Long-term)", "Holds toward the analyst target, or your stock profit-target fallback when no analyst target exists. It turns off RSI and company AI news. Market outlook can stay on. A holding that has left the shortlist can still be sold in profit under the outside-shortlist rule, so the cash can buy a current shortlisted name."],
          ["Trader", "Makes RSI and company AI news available. It can sell earlier when RSI is overbought with little leftover upside, or when score, RSI, and AI are all weak."],
        ],
      },
      {
        title: "Using AI news scores",
        body: [
          "Trader mode and Premium. Uses each company’s news score only. A fresh score below 50 can turn Buy or Add into Wait. A score of 65 or higher can delay a Sell near the target. Missing, stale, or ETF scores do not change the action.",
          "This switch does not turn market outlook on or off.",
        ],
      },
      {
        title: "A stock’s AI score",
        body: [
          "Each non-ETF stock can have a 0 to 100 score from recent company news and related events. Only scores refreshed within about 3 days are used. When the setting is on:",
          ["Buy and Add", "If the score is below 50 (cautious to bearish), an otherwise valid buy becomes Wait."],
          ["Sell at or near the target", "If the score is 65 or higher (bullish), Sell can wait while news still looks constructive."],
          "Missing, zero, stale, or ETF scores do not block actions. See News and the stock’s details for the digest behind the score.",
        ],
      },
      {
        title: "Market outlook",
        body: [
          "Premium, and available in both investing modes. Built from the S&P 500 and Russell 2000 versus their 200-day averages, index RSI(14), and a macro news score. Each outlook has a fixed cash-equivalent target:",
          ["Bullish", "10%"],
          ["Mildly bullish", "30%"],
          ["Neutral", "25%"],
          ["Mildly bearish", "35%"],
          ["Strongly bearish", "50%"],
          "Turning Use market outlook off hides it from recommendations and does not turn company AI news on or off.",
        ],
      },
      {
        title: "How market outlook changes recommendations",
        body: [
          "When Use market outlook is on, new Buy and Add steps pause while cash equivalents are below the current outlook target. Once cash is back at target, buys can resume.",
          "In a Mildly bearish or Strongly bearish outlook the app also sells profitable holdings outside the shortlist until the cash gap is filled, then may trim an oversized holding. It does not sell a shortlisted name just because one-year upside is low.",
        ],
      },
    ],
  },
  {
    id: "lab",
    label: "Lab",
    topics: [
      {
        title: "Simulation and optimization",
        body: [
          ["Simulation", "Replays the rules on past prices, for your watchlist or a single stock."],
          ["Optimization", "Tries many settings (moving average days, percent below average for rebuying, limits) on historical data to find better combinations for returns and risk. Apply the optimized settings to update the stock’s strategy."],
        ],
      },
    ],
  },
  {
    id: "account",
    label: "Settings and alerts",
    topics: [
      {
        title: "Notifications",
        body: [
          "Receive iOS notifications when recommendations change from Wait to actionable (Buy, Add, Sell or Trim). Enable notifications in iOS Settings for alerts even when the app is closed.",
        ],
      },
      {
        title: "Settings and what they change",
        body: [
          ["Shortlist & Limit stocks for Portfolio size", "On, Buy and Add stay inside the ideal watchlist for your portfolio size. Off, qualifying names across the watchlist can be recommended."],
          ["Diversify shortlist by sector", "After score rank, at most 25% of stock slots come from one sector. Sector-focused ETFs count; broad ETFs do not. Pinned names stay. A holding is not kept on the shortlist by this cap just because you own it."],
          ["Shortlist by Risk Appetite", "Low keeps larger, higher-rated companies. Medium adds more large caps. High is the widest set, and can also keep a name when leftover upside is above 25%."],
          ["Desired split of ETFs and individual stocks", "Sets one ETF share independently of risk appetite. When shortlist limiting is on, ETFs share one slot budget equal to that percent. Each ETF’s stock limit is that budget divided by how many ETFs you hold, so adding ETFs makes each ETF limit smaller and does not take more stock slots. Only the leftover slots go to stocks that pass the risk filter and score above 50. Off, each ETF still uses 3 slots if the shortlist limit is on, without scaling to the percent."],
          ["Investing mode", "Investor (Long-term) holds toward the analyst target and turns off RSI and company AI news. A profitable holding that has left the shortlist can still be sold. Trader makes those options available."],
          ["Use market outlook", "Premium, either mode. A weak outlook can pause new buys until cash equivalents reach the fixed target for that outlook."],
          ["Use RSI", "Trader only. Fixed period 14, oversold 30, overbought 70, buffer 5, rising days 2. It does not block the first Buy."],
          ["Company AI news", "Trader and Premium. A weak company score can pause that stock’s Buy or Add."],
          ["Tax consideration", "Avoids a full Sell of short-term taxable lots under 365 days. Retirement accounts are unchanged, and Trim can still use long-term, retirement, or loss lots."],
          ["ETF profit target", "Sell when the ETF gain reaches that percent."],
          ["Stock profit target", "Used only when there is no analyst target."],
          ["Timezone", "Sets how dates and market hours are shown."],
        ],
      },
    ],
  },
];

export const topicText = ({ title, body }: HelpTopic) => [title, ...body.flatMap((b) => (typeof b === "string" ? b : b.slice(0, 2)))].join(" ");
