"use client";

import "lenis/dist/lenis.css";
import "./landing/landing.css";

import Lenis from "lenis";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  motion,
  useMotionValueEvent,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from "framer-motion";
import { ChevronDown } from "lucide-react";
import { BrandMark } from "@/components/landing/BrandMark";
import { DashboardPreview } from "@/components/landing/DashboardPreview";
import { DecisionScene } from "@/components/landing/DecisionScene";
import { PriceLandscape } from "@/components/landing/PriceLandscape";
import { ScrubChart } from "@/components/landing/ScrubChart";
import { SIM_RULES, SIM_SPY, dateBetween, percent } from "@/components/landing/sampleData";
import { withAppBasePath } from "@/lib/base-path";
import { FREE_TRACKED_STOCK_LIMIT, PREMIUM_TRACKED_STOCK_LIMIT } from "@/lib/subscription-limits";

const simDay = dateBetween(Date.UTC(2024, 0, 2), Date.UTC(2025, 11, 31));

const FEATURES = [
  ["Watchlist", "Stocks you follow, ranked by quality score and room to target."],
  ["News with context", "Headlines on your stocks, read for tone, next to the macro stories that move them."],
  ["Market outlook", "Tells you how much cash to keep before you add anything new."],
  ["Position sizing", "Limits per stock that scale with your portfolio and how much risk you want."],
  ["Tax aware", "Can hold off on a full sale until your gains are long-term."],
  ["iPhone app", "The same portfolio, with an alert when a stock becomes actionable."],
];

const QUESTIONS = [
  [
    "Does Stocks PM place trades?",
    "No. It gives you recommendations and analysis. You place every trade yourself, through your own broker.",
  ],
  [
    "How secure is my portfolio data?",
    "Your data is encrypted with industry-standard AES-256 encryption in transit (HTTPS) and at rest. We never sell your data.",
  ],
  ["Can I export my data?", "Yes. Download your holdings as a CSV at any time. Your data belongs to you."],
  ["Do I need technical knowledge?", "No. Every recommendation comes with a plain explanation."],
  [
    "Where do the prices come from?",
    "Real-time and historical data from financial data providers including MarketStack and Yahoo Finance.",
  ],
  ["Can I use it on more than one device?", "Yes. Your portfolio syncs, so you can sign in on any browser."],
  ["Can I cancel any time?", "Yes, from your settings."],
];

/** Gliding wheel scroll. Touch and reduced motion keep the browser's own scrolling. */
function useGlide() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lenis = new Lenis({ lerp: 0.085, anchors: true, autoRaf: true });
    return () => lenis.destroy();
  }, []);
}

function Cta({ href, big, children }: { href: string; big?: boolean; children: ReactNode }) {
  return (
    <Link href={withAppBasePath(href)} prefetch={false} className="lp-cta" data-big={big || undefined}>
      <span>{children}</span>
    </Link>
  );
}

function Nav({ hasSession }: { hasSession: boolean }) {
  const { scrollY } = useScroll();
  const [solid, setSolid] = useState(false);
  const [away, setAway] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => {
    const by = y - (scrollY.getPrevious() ?? 0);
    setSolid(y > 24);
    if (y < 200 || by < -2) setAway(false);
    else if (by > 2) setAway(true);
  });

  return (
    <header className="lp-nav" data-solid={solid || undefined} data-away={away || undefined}>
      <nav className="lp-wrap" aria-label="Main">
        <Link href="/" className="lp-logo">
          <BrandMark /> Stocks PM
        </Link>
        <span className="lp-nav-links">
          <a href="#how">How it works</a>
          <a href="#pricing">Pricing</a>
          <Link href="/about">About</Link>
          <Link href="/contact">Contact</Link>
        </span>
        <span className="lp-nav-end">
          {hasSession ? (
            <Cta href="/dashboard">Open dashboard</Cta>
          ) : (
            <>
              <Link href={withAppBasePath("/login")} prefetch={false}>
                Sign in
              </Link>
              <Cta href="/signup">Start free</Cta>
            </>
          )}
        </span>
      </nav>
    </header>
  );
}

function Word({
  progress,
  from,
  to,
  children,
}: {
  progress: MotionValue<number>;
  from: number;
  to: number;
  children: string;
}) {
  const opacity = useTransform(progress, [from, to], [0.14, 1]);
  return <motion.span style={{ opacity }}>{children} </motion.span>;
}

/** Heading whose words light up as they are scrolled into reading position. */
function LitHeading({ strong, rest }: { strong: string; rest: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 0.92", "end 0.55"] });
  const lead = strong.split(" ");
  const tail = rest.split(" ");
  const total = lead.length + tail.length;
  const word = (text: string, i: number) => (
    <Word key={i} progress={scrollYProgress} from={i / total} to={Math.min((i + 2.5) / total, 1)}>
      {text}
    </Word>
  );

  return (
    <h2 ref={ref} className="lp-h2 lp-lit">
      {lead.map(word)}
      <span>{tail.map((t, i) => word(t, i + lead.length))}</span>
    </h2>
  );
}

function Hero({ hasSession }: { hasSession: boolean }) {
  const { scrollY } = useScroll();
  const glide = useSpring(scrollY, { stiffness: 220, damping: 40, mass: 0.4 });
  const copyY = useTransform(glide, [0, 700], [0, 170]);
  const copyFade = useTransform(glide, [120, 520], [1, 0]);
  const tilt = useTransform(glide, [0, 620], [17, 0]);
  const scale = useTransform(glide, [0, 620], [0.93, 1]);
  const sceneY = useTransform(glide, [0, 1100], [0, 190]);

  return (
    <>
      <section className="lp-hero">
        <motion.div className="lp-land" style={{ y: sceneY }}>
          <PriceLandscape />
        </motion.div>
        <motion.div className="lp-wrap lp-hero-copy" style={{ y: copyY, opacity: copyFade }}>
          <h1>
            <span className="lp-rise">
              <span>Know what to buy, what</span>
            </span>{" "}
            <span className="lp-rise">
              <span>to hold and when to let&nbsp;go</span>
            </span>
          </h1>
          <p>
            Stocks PM checks every stock you follow against your own rules, then shows you the next move and how it got
            there.
          </p>
          <div className="lp-actions">
            <Cta href={hasSession ? "/dashboard" : "/signup"} big>
              {hasSession ? "Open dashboard" : "Start free"}
            </Cta>
            <a href="#how" className="lp-ghost">
              See how it decides
            </a>
          </div>
        </motion.div>
      </section>
      <div className="lp-wrap lp-stage">
        <motion.div className="lp-tilt" style={{ rotateX: tilt, scale }}>
          <DashboardPreview />
        </motion.div>
      </div>
    </>
  );
}

const SIM_LO = Math.min(...SIM_RULES, ...SIM_SPY) - 1;
const SIM_HI = Math.max(...SIM_RULES, ...SIM_SPY) + 1;

function Simulation() {
  const [at, setAt] = useState<number | null>(null);
  const day = at ?? SIM_RULES.length - 1;
  return (
    <section className="lp-wrap lp-sim">
      <LitHeading
        strong="Test the rules on years you already know."
        rest="Simulate your whole watchlist or a single stock, then let optimization find the settings that suited it."
      />
      <div className="lp-panel">
        <div className="lp-sim-head">
          <b>Watchlist simulation</b>
          <span className="lp-quiet">{at === null ? "Jan 2024 to Dec 2025" : simDay(at)}</span>
        </div>
        <ScrubChart
          label="Sample simulation: your rules against the S&P 500"
          series={[
            { name: "Your rules", values: SIM_RULES, tone: "you" },
            { name: "S&P 500", values: SIM_SPY, tone: "market" },
          ]}
          lo={SIM_LO}
          hi={SIM_HI}
          format={percent}
          at={at}
          onScrub={setAt}
          tip={(i) => (
            <span>
              Difference <b>{percent(SIM_RULES[i] - SIM_SPY[i])}</b>
            </span>
          )}
        />
        <div className="lp-sim-foot">
          <span data-tone="you">Your rules {percent(SIM_RULES[day])}</span>
          <span data-tone="market">S&amp;P 500 {percent(SIM_SPY[day])}</span>
          <span className="lp-quiet">Sample data</span>
        </div>
      </div>
    </section>
  );
}

function Features() {
  return (
    <section className="lp-wrap lp-features">
      <LitHeading
        strong="Everything you hold, in one place."
        rest="Import a CSV from your broker, group it by account, and take it all back out whenever you like."
      />
      <dl>
        {FEATURES.map(([name, text], i) => (
          <div key={name}>
            <dt>
              <motion.i
                aria-hidden="true"
                initial={{ clipPath: "inset(0 100% 0 0)" }}
                whileInView={{ clipPath: "inset(0 0% 0 0)" }}
                viewport={{ once: true, margin: "0px 0px -12% 0px" }}
                transition={{ duration: 1.2, delay: (i % 3) * 0.12, ease: [0.22, 1, 0.36, 1] }}
              />
              {name}
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Pricing({ hasSession }: { hasSession: boolean }) {
  return (
    <section id="pricing" className="lp-pricing">
      <div className="lp-land">
        <PriceLandscape horizon={0.2} />
      </div>
      <div className="lp-wrap">
        <div>
          <h2>Free to use</h2>
          <p>
            Follow up to {FREE_TRACKED_STOCK_LIMIT} companies with no card. Subscribe to follow {PREMIUM_TRACKED_STOCK_LIMIT} and
            add Lab replays, AI news scores and the market outlook.
          </p>
          <Cta href={hasSession ? "/dashboard" : "/signup"} big>
            {hasSession ? "Open dashboard" : "Start free"}
          </Cta>
        </div>
        <dl className="lp-panel">
          <div>
            <dt>
              Free <small>No card</small>
            </dt>
            <dd>$0</dd>
          </div>
          <div>
            <dt>
              Yearly <small data-tone="market">Saves 27%</small>
            </dt>
            <dd>$34.99</dd>
          </div>
          <div>
            <dt>
              Monthly <small>Cancel any time</small>
            </dt>
            <dd>$3.99</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

function Questions() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="lp-wrap lp-faq">
      <h2>Questions</h2>
      <div>
        {QUESTIONS.map(([question, answer], i) => (
          <div key={question} data-open={open === i || undefined}>
            <h3>
              <button
                type="button"
                className="no-ui-hover"
                aria-expanded={open === i}
                aria-controls={`answer-${i}`}
                onClick={() => setOpen(open === i ? null : i)}
              >
                {question}
                <ChevronDown size={18} aria-hidden="true" />
              </button>
            </h3>
            <div id={`answer-${i}`} className="lp-answer" inert={open !== i}>
              <p>{answer}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Landing({ hasSession }: { hasSession: boolean }) {
  useGlide();
  return (
    <div className="lp">
      <Nav hasSession={hasSession} />
      <main>
        <Hero hasSession={hasSession} />
        <section id="how">
          <DecisionScene />
        </section>
        <Simulation />
        <Features />
        <Pricing hasSession={hasSession} />
        <Questions />
      </main>
      <footer className="lp-wrap lp-foot">
        <BrandMark size={20} />
        <p>
          Educational only, not investment advice. Stocks PM never places trades or moves money. Sample data shown.
          <br />© 2026 AppAiTech. All rights reserved.
        </p>
        <Link href="/about">About</Link>
        <Link href="/contact">Contact</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
      </footer>
    </div>
  );
}
