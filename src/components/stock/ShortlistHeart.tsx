"use client";

import { Heart, HeartOff } from "lucide-react";
import { cn } from "@/lib/utils";

export type ShortlistHeartAppearance = "manual" | "automatic" | "outside" | "removedAuto";

/** Fill means held. A slash means not shortlisted. Blue is a pin or a manual removal of an auto shortlist. Green is auto shortlisted. */
export function ShortlistHeart({
  held,
  appearance,
  className,
}: {
  held: boolean;
  appearance: ShortlistHeartAppearance;
  className?: string;
}) {
  const slashed = appearance === "outside" || appearance === "removedAuto";
  const Icon = slashed ? HeartOff : Heart;
  const colorClass =
    appearance === "manual" || appearance === "removedAuto"
      ? "text-blue-600 dark:text-blue-400"
      : appearance === "automatic"
        ? "text-emerald-600 dark:text-emerald-400"
        : "text-foreground dark:text-white";
  return (
    <Icon
      className={cn("shrink-0", colorClass, held && "fill-current", className)}
      aria-hidden
    />
  );
}

export function shortlistHeartAppearance({
  pinned,
  excluded,
  autoShortlisted,
  shortlisted,
}: {
  pinned: boolean;
  excluded: boolean;
  autoShortlisted: boolean;
  shortlisted: boolean;
}): ShortlistHeartAppearance {
  if (pinned) return "manual";
  if (excluded && autoShortlisted) return "removedAuto";
  if (shortlisted) return "automatic";
  return "outside";
}
