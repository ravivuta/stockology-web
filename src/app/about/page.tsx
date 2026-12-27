import type { Metadata } from "next";
import { PublicPage } from "@/components/public/PublicPage";

export const metadata: Metadata = {
  title: "About — Stocks PM by AppAiTech",
  description: "Learn about AppAiTech and the Stocks PM portfolio management app.",
};

const BUILDS = [
  "Portfolio tracking and allocation analysis",
  "Rules that buy good-quality stocks when they still have more upside, and sell a holding that is in profit so the cash can buy current good-quality stocks",
  "Backtesting and paper-trading simulation",
  "Watchlist management and stock screening",
  "S&P 500 benchmark comparison",
];

export default function AboutPage() {
  return (
    <PublicPage path="/about" title="About AppAiTech">
      <p className="text-[1.375rem] leading-[1.5] tracking-[-0.01em]">
        AppAiTech builds intelligent tools that help everyday investors manage their portfolios with the precision of
        professional money managers.
      </p>
      <p className="mt-6">
        Our flagship product, Stocks PM, combines rules-based portfolio optimization, backtesting simulation, and
        real-time market data into one accessible app, available on iOS and now on the web.
      </p>

      <h2 className="mt-14 text-2xl tracking-[-0.02em]">Our mission</h2>
      <p className="mt-3">
        We believe that data-driven investing should be accessible to everyone, not just institutional traders. Stocks PM
        helps you understand your portfolio, size your positions, and make more informed decisions, without the noise.
      </p>

      <h2 className="mt-14 text-2xl tracking-[-0.02em]">What we build</h2>
      <ul className="mt-4 border-t border-border">
        {BUILDS.map((item) => (
          <li key={item} className="border-b border-border py-3.5 leading-normal">
            {item}
          </li>
        ))}
      </ul>

      <p className="mt-14 text-[15px] leading-relaxed text-subtle">
        <strong className="font-semibold text-foreground">Educational &amp; practice trading only.</strong> Stocks PM is
        designed for learning and simulated portfolio tracking. No real money or actual trades are involved. Nothing on
        this site constitutes financial advice.
      </p>
    </PublicPage>
  );
}
