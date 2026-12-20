"use client";

import { Heart, HeartOff } from "lucide-react";
import { cn } from "@/lib/utils";

/** Standard-color heart. Fill means held. A slash means not shortlisted. */
export function ShortlistHeart({
  held,
  shortlisted,
  className,
}: {
  held: boolean;
  shortlisted: boolean;
  className?: string;
}) {
  const Icon = shortlisted ? Heart : HeartOff;
  return (
    <Icon
      className={cn(
        "shrink-0 text-foreground dark:text-white",
        held && "fill-current",
        className
      )}
      aria-hidden
    />
  );
}
