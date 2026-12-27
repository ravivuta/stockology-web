"use client";

import { ArrowDown } from "lucide-react";
import { cn } from "@/lib/utils";

export type SortDirection = "asc" | "desc";

type Props<T extends string> = {
  label: string;
  column: T;
  activeColumn: T;
  direction: SortDirection;
  onSort: (column: T) => void;
  align?: "left" | "center" | "right";
  className?: string;
  title?: string;
};

export function SortableHeaderCell<T extends string>({
  label,
  column,
  activeColumn,
  direction,
  onSort,
  align = "left",
  className,
  title,
}: Props<T>) {
  const active = column === activeColumn;
  const ariaSort = active ? (direction === "asc" ? "ascending" : "descending") : "none";

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={cn(
        "h-11 whitespace-nowrap px-3 text-xs font-normal text-subtle first:pl-0 last:pr-0",
        align === "right" ? "text-right tabular-nums" : align === "center" ? "text-center" : "text-left",
        className
      )}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        title={title}
        className={cn(
          "relative inline-flex min-h-11 items-center hover:text-foreground",
          align === "right" ? "ml-auto justify-end" : align === "center" ? "mx-auto justify-center" : "justify-start"
        )}
      >
        <span className={cn(active && "text-foreground")}>{label}</span>
        {/* The arrow hangs in the gap so labels line up with the figures below. */}
        <ArrowDown
          aria-hidden="true"
          className={cn("absolute h-3 w-3 transition-transform duration-300", active ? "text-foreground" : "opacity-0", direction === "asc" && "rotate-180", align === "right" ? "-left-4" : "-right-4")}
        />
      </button>
    </th>
  );
}
