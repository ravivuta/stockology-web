"use client";

import { useState } from "react";
import { AlignLeft, ChartPie, Eye, FlaskConical, Newspaper, Search } from "lucide-react";
import { BrandMark } from "./BrandMark";
import { ScrubChart } from "./ScrubChart";
import { DAYS, SPY, YOU, day2026, dollars, linePath, percent } from "./sampleData";

const TOTAL = 279_500;
const RANGES = [
  { name: "1M", days: 22 },
  { name: "3M", days: 64 },
  { name: "6M", days: 127 },
  { name: "1Y", days: DAYS },
];

const NAV = [
  { name: "Today", Icon: AlignLeft },
  { name: "Portfolio", Icon: ChartPie },
  { name: "Watchlist", Icon: Eye },
  { name: "News", Icon: Newspaper },
  { name: "Lab", Icon: FlaskConical },
];

const MOVES = [
  { act: "Add", name: "Microsoft", shares: "8 shares", why: "$15.40 under your add price", about: "about $3,130" },
  { act: "Buy", name: "Adobe", shares: "6 shares", why: "Under its 50-day average", about: "about $2,113" },
  { act: "Trim", name: "Nvidia", shares: "20 shares", why: "Over its size limit", about: "about $3,648" },
  { act: "Sell", name: "Chevron", shares: "All 50 shares", why: "Passed its $182 target", about: "about $9,230" },
];

const HOLDINGS = [
  { symbol: "VOO", name: "Vanguard S&P 500", price: "$648.00", today: "+0.31%", value: "$52,351", gain: "+22.1%", next: "Hold" },
  { symbol: "NVDA", name: "Nvidia", price: "$182.40", today: "+1.64%", value: "$31,600", gain: "+64.2%", next: "Trim 20" },
  { symbol: "MSFT", name: "Microsoft", price: "$391.20", today: "−0.42%", value: "$28,949", gain: "−8.6%", next: "Add 8" },
  { symbol: "GOOGL", name: "Alphabet", price: "$318.50", today: "+0.54%", value: "$19,800", gain: "+31.0%", next: "Hold" },
];

const SPARKS = HOLDINGS.map((h, i) => {
  const cut = YOU.filter((_, d) => d % 5 === 0).map((v, d) => v * (h.gain.startsWith("−") ? -1 : 1) + SPY[(d * 7 + i * 40) % DAYS] * 0.5);
  return linePath(cut, Math.min(...cut), Math.max(...cut));
});

/** Rebase so the first visible day reads 0%. */
const windowOf = (values: number[], days: number) => {
  const cut = values.slice(-days);
  return cut.map((v) => ((100 + v) / (100 + cut[0]) - 1) * 100);
};

/** The product, rebuilt for the landing page with sample data. The chart and its ranges really work. */
export function DashboardPreview() {
  const [range, setRange] = useState(RANGES[3]);
  const [at, setAt] = useState<number | null>(null);

  const you = windowOf(YOU, range.days);
  const market = windowOf(SPY, range.days);
  const step = range.days > 100 ? 5 : 2;
  const all = [...you, ...market];
  const lo = Math.floor(Math.min(...all) / step) * step;
  const hi = Math.ceil(Math.max(...all) / step) * step;
  const ticks = Array.from({ length: (hi - lo) / step + 1 }, (_, i) => lo + i * step);
  const end = range.days - 1;
  const index = at ?? end;
  const value = (TOTAL / (1 + you[end] / 100)) * (1 + you[index] / 100);

  return (
    <div className="lp-app" role="group" aria-label="Preview of the dashboard with sample data">
      <aside className="lp-app-side" aria-hidden="true">
        <p className="lp-app-brand">
          <BrandMark size={20} /> Stocks PM
        </p>
        <ul>
          {NAV.map(({ name, Icon }, i) => (
            <li key={name} data-on={i === 0 || undefined}>
              <Icon size={17} /> {name}
            </li>
          ))}
        </ul>
        <dl>
          <div>
            <dt>Brokerage</dt>
            <dd>$142,300</dd>
          </div>
          <div>
            <dt>Roth IRA</dt>
            <dd>$84,700</dd>
          </div>
          <div>
            <dt>Rollover IRA</dt>
            <dd>$52,500</dd>
          </div>
        </dl>
      </aside>
      <div className="lp-app-main">
        <div className="lp-app-bar" aria-hidden="true">
          <span className="lp-app-search">
            <Search size={16} /> Search a symbol
          </span>
          <span className="lp-app-ghost">Import CSV</span>
          <span className="lp-app-cta">Record trade</span>
        </div>
        <div className="lp-app-cols">
          <div className="lp-app-chart">
            <p className="lp-quiet">{at === null ? "Total value" : day2026(DAYS - range.days + index)}</p>
            <p className="lp-app-total">{dollars(value)}</p>
            <div className="lp-app-sub">
              <p>
                <b data-down={you[index] < 0 || undefined}>{percent(you[index])}</b>{" "}
                <span className="lp-quiet">{percent(market[index])} S&amp;P 500</span>
              </p>
              <div className="lp-ranges" role="group" aria-label="Chart range">
                {RANGES.map((r) => (
                  <button
                    key={r.name}
                    type="button"
                    className="no-ui-hover"
                    aria-pressed={r === range}
                    onClick={() => {
                      setRange(r);
                      setAt(null);
                    }}
                  >
                    {r.name}
                  </button>
                ))}
              </div>
            </div>
            <ScrubChart
              label="Sample portfolio return against the S&P 500"
              series={[
                { name: "You", values: you, tone: "you" },
                { name: "S&P 500", values: market, tone: "market" },
              ]}
              lo={lo}
              hi={hi}
              ticks={ticks}
              format={percent}
              at={at}
              onScrub={setAt}
              tip={(i) => (
                <>
                  <span className="lp-quiet">{day2026(DAYS - range.days + i)}</span>
                  <span>
                    You <b>{percent(you[i])}</b>
                  </span>
                  <span>
                    S&amp;P 500 <b data-tone="market">{percent(market[i])}</b>
                  </span>
                </>
              )}
            />
          </div>
          <div className="lp-app-moves">
            <p className="lp-app-h">Next moves</p>
            <ul>
              {MOVES.map((m) => (
                <li key={m.name}>
                  <span>
                    <b data-act={m.act}>{m.act}</b> <strong>{m.name}</strong>
                    <small>{m.why}</small>
                  </span>
                  <span>
                    {m.shares}
                    <small>{m.about}</small>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <table className="lp-app-table">
          <thead>
            <tr>
              <th scope="col">Company</th>
              <th scope="col">Price</th>
              <th scope="col">Today</th>
              <th scope="col">1 year</th>
              <th scope="col">Value</th>
              <th scope="col">Gain</th>
              <th scope="col">Next step</th>
            </tr>
          </thead>
          <tbody>
            {HOLDINGS.map((h, i) => (
              <tr key={h.symbol}>
                <th scope="row">
                  <b>{h.symbol}</b> <span>{h.name}</span>
                </th>
                <td>{h.price}</td>
                <td data-down={h.today.startsWith("−") || undefined}>{h.today}</td>
                <td>
                  <svg className="lp-spark" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
                    <path d={SPARKS[i]} data-down={h.gain.startsWith("−") || undefined} />
                  </svg>
                </td>
                <td>{h.value}</td>
                <td data-gain={!h.gain.startsWith("−") || undefined} data-down={h.gain.startsWith("−") || undefined}>
                  {h.gain}
                </td>
                <td data-act={h.next.split(" ")[0]}>{h.next}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
