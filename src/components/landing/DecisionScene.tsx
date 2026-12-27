"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { useMotionValueEvent, useScroll } from "framer-motion";
import { DAYS, MSFT, MSFT_RULES as RULES, day2026, dollars, linePath, percent, price } from "./sampleData";

const LO = 360;
const HI = 580;
const top = (v: number) => (1 - (v - LO) / (HI - LO)) * 100;

/** No pinning for reduced motion or screens too short to hold the scene (keep in step with landing.css). */
const STILL = "(prefers-reduced-motion: reduce), (max-height: 619px)";
const useStill = () =>
  useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(STILL);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(STILL).matches,
    () => true
  );

/** A year of one stock, moved by scrolling. The verdict is worked out from the price on that day. */
export function DecisionScene() {
  const wrap = useRef<HTMLDivElement>(null);
  const still = useStill();
  const [scrolledDay, setDay] = useState(0);
  const { scrollYProgress } = useScroll({ target: wrap, offset: ["start start", "end end"] });
  useMotionValueEvent(scrollYProgress, "change", (p) => {
    // Hold on the finished picture for the last part of the scroll.
    setDay(Math.round(Math.min(Math.max((p - 0.03) / 0.8, 0), 1) * (DAYS - 1)));
  });

  const day = still ? DAYS - 1 : scrolledDay;
  const now = MSFT[day];
  const upside = (RULES.target / now - 1) * 100;
  const cheap = now <= RULES.addUnder;
  const roomy = upside > RULES.minUpside;
  const add = cheap && roomy;
  const shares = Math.floor(RULES.perTrade / now);
  const checks = [
    { name: "Quality score", rule: "Needs more than 50", value: "82", ok: true },
    { name: "Room to target", rule: `Needs more than ${RULES.minUpside}%`, value: percent(Math.floor(upside * 10) / 10), ok: roomy },
    { name: "Price", rule: `You add under ${price(RULES.addUnder)}`, value: price(now), ok: cheap },
    { name: "Cash and bonds", rule: "The outlook asks for 10%", value: "14.1%", ok: true },
  ];
  const x = (day / (DAYS - 1)) * 100;

  return (
    <div ref={wrap} className="lp-scene">
      <div className="lp-pin">
        <div className="lp-wrap">
          <h2 className="lp-h2">
            Every stock gets one clear answer.{" "}
            <span>Buy, add, trim, sell or hold, with each check it had to pass.</span>
          </h2>
          <div className="lp-scene-cols">
            <div>
              <div className="lp-scene-head">
                <p>
                  <b>Microsoft</b> <span className="lp-quiet">{day2026(day)}</span>
                </p>
                <p className="lp-scene-price">{price(now)}</p>
              </div>
              <div
                className="lp-plot"
                role="img"
                aria-label="Sample chart: Microsoft falls from $465 to $391.20 over a year and ends under the $406.60 add price"
              >
                <span className="lp-level" data-tone="market" style={{ top: `${top(RULES.target)}%` }}>
                  <i>Analyst target ${RULES.target}</i>
                </span>
                <span className="lp-level" style={{ top: `${top(RULES.average)}%` }}>
                  <i>Your average ${RULES.average}</i>
                </span>
                <span className="lp-zone" data-on={cheap || undefined} style={{ top: `${top(RULES.addUnder)}%` }}>
                  <i>Add under {price(RULES.addUnder)}</i>
                </span>
                <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
                  <path className="lp-line" data-tone="plain" d={linePath(MSFT.slice(0, day + 1), LO, HI, DAYS)} />
                </svg>
                <span className="lp-dot" data-live data-tone={add ? "you" : "plain"} style={{ left: `${x}%`, top: `${top(now)}%` }} />
              </div>
            </div>
            <div className="lp-verdict">
              <p className="lp-verdict-h" data-add={add || undefined}>
                <span className="lp-swap">
                  <span aria-hidden={add}>
                    <b>Hold</b> for now
                  </span>
                  <span aria-hidden={!add}>
                    <b>Add</b> {shares} shares
                  </span>
                </span>
              </p>
              <p className="lp-quiet lp-verdict-sub">
                {add ? `About ${dollars(shares * now)}` : cheap ? "Not enough room to target" : "Waiting for your price"}
              </p>
              <ul>
                {checks.map((c) => (
                  <li key={c.name} data-ok={c.ok || undefined}>
                    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                    <span>
                      {c.name}
                      <small>{c.rule}</small>
                    </span>
                    <strong>{c.value}</strong>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
