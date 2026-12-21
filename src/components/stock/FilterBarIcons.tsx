"use client";

import { Briefcase, Heart, HeartOff, Zap } from "lucide-react";
import { cn } from "@/lib/utils";

const iconClass = "h-3 w-3 shrink-0";

/** Outline bolt when off. Filled bolt when Actionable is on. */
export function ActionableFilterIcon({ active }: { active: boolean }) {
  return (
    <Zap
      className={cn(iconClass, !active && "text-subtle", active && "fill-current")}
      aria-hidden
    />
  );
}

/** Grey outline heart for All. Filled heart for Shortlisted. Filled heart with a slash for Not shortlisted. */
export function ShortlistFilterHeartIcon({
  active,
  notShortlisted,
}: {
  active: boolean;
  notShortlisted: boolean;
}) {
  const Icon = notShortlisted ? HeartOff : Heart;
  return (
    <Icon
      className={cn(iconClass, !active && "text-subtle", active && "fill-current")}
      aria-hidden
    />
  );
}

/** Grey outline briefcase for All. Filled briefcase for Holdings. Slash for Not holdings. */
export function HoldingsFilterBriefcaseIcon({
  filter,
}: {
  filter: "" | "held" | "unheld";
}) {
  const active = filter !== "";
  return (
    <span className={cn("relative inline-flex", !active && "text-subtle")} aria-hidden>
      <Briefcase
        className={cn(iconClass, filter === "held" && "fill-current")}
      />
      {filter === "unheld" ? (
        <span className="pointer-events-none absolute left-1/2 top-1/2 h-[1.5px] w-[13px] -translate-x-1/2 -translate-y-1/2 -rotate-[52deg] rounded-full bg-current" />
      ) : null}
    </span>
  );
}
