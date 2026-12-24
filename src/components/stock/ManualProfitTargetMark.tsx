import { AlertTriangle } from "lucide-react";
import { MANUAL_PROFIT_TARGET_HELP } from "@/lib/ios-recommendation";
import { cn } from "@/lib/utils";

export function ManualProfitTargetMark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0", className)} title={MANUAL_PROFIT_TARGET_HELP}>
      <AlertTriangle className="h-3.5 w-3.5 text-yellow-500" aria-hidden="true" />
      <span className="sr-only">{MANUAL_PROFIT_TARGET_HELP}</span>
    </span>
  );
}
