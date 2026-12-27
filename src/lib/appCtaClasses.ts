import type { ClassValue } from "clsx";
import { cn } from "@/lib/utils";

/** Fill for the one primary action on a screen. */
export const APP_CTA_FILL = "bg-lime font-semibold text-lime-ink hover:shadow-[0_6px_32px_-4px_#c6f24e59]";

export function appCtaButton(...extra: ClassValue[]) {
  return cn(
    "ui-press inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-sm disabled:opacity-45",
    APP_CTA_FILL,
    ...extra
  );
}

/** Pill that switches a filter on and off. */
export function glassFilterToggle(active: boolean, ...extra: ClassValue[]) {
  return cn(
    "inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-sm",
    active ? "bg-muted font-medium text-foreground" : "text-subtle hover:text-foreground",
    extra
  );
}
