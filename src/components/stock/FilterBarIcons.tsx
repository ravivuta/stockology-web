"use client";

import { Heart, HeartOff, Zap } from "lucide-react";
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
