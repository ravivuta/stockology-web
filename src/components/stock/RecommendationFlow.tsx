"use client";

import { Check } from "lucide-react";
import { AppModal } from "@/components/ui/AppModal";
import { recommendationOutlineClass } from "@/lib/recommendation";
import { cn } from "@/lib/utils";
import type { DecisionStep, Flow, FlowNode } from "@/components/stock/recommendationPaths";

/** The checks this stock went through, left to right on a wide screen and top to bottom otherwise. */
export function DecisionPath({ steps, result, action }: { steps: DecisionStep[]; result: string; action: string }) {
  return (
    <ol className="xl:flex">
      {steps.map((step, i) => (
        <li key={step.title} className="rise flex gap-4 xl:min-w-0 xl:flex-1 xl:flex-col xl:gap-3" style={{ "--i": i } as React.CSSProperties}>
          <span className="flex flex-col items-center xl:flex-row" aria-hidden="true">
            <span
              className={cn(
                "grid h-6 w-6 shrink-0 place-items-center rounded-full",
                step.changed ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "bg-sky-500/15 text-sky-700 dark:text-sky-400"
              )}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <span className="w-px flex-1 bg-border-strong xl:mx-1.5 xl:h-px xl:w-auto" />
          </span>
          <span className="min-w-0 pb-5 xl:pb-0 xl:pr-5">
            <span className="block text-[15px] font-medium leading-snug">{step.title}</span>
            <span className="mt-0.5 block text-sm text-subtle">{step.detail}</span>
          </span>
        </li>
      ))}
      <li className="shrink-0 xl:-mt-2">
        <span
          className={cn("inline-flex min-h-10 items-center rounded-full px-4 text-[15px] font-medium", recommendationOutlineClass(action))}
        >
          {result}
        </span>
      </li>
    </ol>
  );
}

type Stop = { node: FlowNode; ask: string; note?: string; end?: { node: FlowNode | null; when: string; word: string; note: string } };

const START: Stop[] = [
  { node: "excluded", ask: "Did you turn it off?", end: { node: null, when: "Yes", word: "Wait", note: "Nothing is suggested because you turned it off" } },
  { node: "history", ask: "Is there enough price history?", end: { node: "wait_history", when: "No", word: "Wait", note: "More prices are needed" } },
  { node: "levels", ask: "Work out the levels", note: "Average price line, next buy price, target and upside" },
];
const NOT_HELD: Stop[] = [
  {
    node: "entry",
    ask: "Is the price at or under its average line, and do the buy checks pass?",
    end: { node: "buy", when: "Yes", word: "Buy", note: "All buy checks passed" },
  },
  { node: "wait_buy", ask: "Otherwise, wait", note: "A buy check is not met yet" },
];
const HELD: Stop[] = [
  {
    node: "exit",
    ask: "Has it hit its target, or does RSI say sell?",
    end: { node: "sell", when: "Yes", word: "Sell or trim", note: "Time to take profit" },
  },
  {
    node: "add_check",
    ask: "Is the price at or under your next buy price, and do the add checks pass?",
    end: { node: "add", when: "Yes", word: "Add", note: "Lowers your average price" },
  },
  {
    node: "trim_check",
    ask: "Is the holding over your limit, and do the trim checks pass?",
    end: { node: "trim", when: "Yes", word: "Trim", note: "Brings the holding back to size" },
  },
  { node: "hold", ask: "Otherwise, wait", note: "Nothing to do yet" },
];
const FINISH: Stop[] = [
  { node: "shortlist", ask: "Apply your shortlist and risk rules", note: "Can change a buy, add, wait or sell" },
  { node: "outlook", ask: "Apply the market outlook", note: "Can sell or trim when your cash is under its target" },
  { node: "final", ask: "Show the recommendation", note: "With its reasons and every check" },
];

const WAITS: FlowNode[] = ["wait_history", "wait_buy", "hold"];
const PATH = "bg-sky-400";
const ACTION = "bg-emerald-500";
const WAIT = "bg-[color:var(--status-loss)]";
const CHANGED = "bg-amber-500";

function Stops({ stops, flow }: { stops: Stop[]; flow?: Flow }) {
  return (
    <ol>
      {stops.map((s) => {
        const on = flow?.nodes.has(s.node);
        const ends = s.end?.node != null && flow?.result === s.end.node;
        const changed = (s.node === "shortlist" && flow?.shortlistChanged) || (s.node === "outlook" && flow?.outlookChanged);
        const dot = changed ? CHANGED : flow?.result === s.node ? (WAITS.includes(s.node) ? WAIT : ACTION) : PATH;
        return (
          <li key={s.node} aria-current={flow?.result === s.node ? "step" : undefined} className="group flex gap-4">
            <span className="flex flex-col items-center" aria-hidden="true">
              <span className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", on ? dot : "border-2 border-border-strong")} />
              <span className={cn("mt-1.5 w-0.5 flex-1 group-last:hidden", on && !ends ? PATH : "bg-border-strong")} />
            </span>
            <div className="min-w-0 flex-1 pb-6 group-last:pb-0">
              <p className={cn("text-[15px]", on && "font-medium", flow && !on && "text-subtle")}>{s.ask}</p>
              {s.note ? <p className="text-sm text-subtle">{s.note}</p> : null}
              {s.end ? (
                <p className={cn("mt-1.5 flex flex-wrap items-center gap-x-2 text-sm", ends ? "font-medium" : "text-subtle")}>
                  {ends ? <span aria-hidden="true" className={cn("h-2.5 w-2.5 rounded-full", WAITS.includes(s.end.node!) ? WAIT : ACTION)} /> : null}
                  <span>
                    {s.end.when}: {s.end.word}
                  </span>
                  <span className="font-normal text-subtle">{s.end.note}</span>
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const PART = "mb-4 text-base font-semibold";

/** Every branch of the decision. With `flow`, the way one stock took is marked. */
export function RecommendationTreeModal({ open, onClose, symbol, flow }: { open: boolean; onClose: () => void; symbol: string; flow?: Flow }) {
  return (
    <AppModal open={open} onClose={onClose} title="How a recommendation is made" size="xl">
      <div className="min-h-0 overflow-y-auto px-6 pb-8 pt-3">
        {flow ? (
          <ul className="mb-7 flex flex-wrap gap-x-5 gap-y-1 text-sm text-subtle">
            {[
              [PATH, `The way ${symbol} went`],
              [ACTION, "Ends in a trade"],
              [WAIT, "Ends in a wait"],
              [CHANGED, "Changed by a rule"],
            ].map(([color, text]) => (
              <li key={text} className="flex items-center gap-2">
                <span aria-hidden="true" className={cn("h-2.5 w-2.5 rounded-full", color)} />
                {text}
              </li>
            ))}
          </ul>
        ) : null}
        <h3 className={PART}>First</h3>
        <Stops stops={START} flow={flow} />
        <div className="my-8 grid gap-x-12 gap-y-8 border-y border-border py-8 md:grid-cols-2">
          <div>
            <h3 className={PART}>If you don’t hold it</h3>
            <Stops stops={NOT_HELD} flow={flow} />
          </div>
          <div>
            <h3 className={PART}>If you hold it</h3>
            <Stops stops={HELD} flow={flow} />
          </div>
        </div>
        <h3 className={PART}>Last</h3>
        <Stops stops={FINISH} flow={flow} />
      </div>
    </AppModal>
  );
}
