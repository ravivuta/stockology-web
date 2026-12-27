"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, X } from "lucide-react";
import { closeTrade, useTradeDialog } from "@/components/trade/openTrade";
import { TradeForm, type SavedTrade } from "@/components/trade/TradeForm";
import { AppModal } from "@/components/ui/AppModal";
import { Button, IconButton } from "@/components/ui/kit";

const NOTICE_MS = 10_000;

/** The app's one trade window, and the confirmation with Undo that follows a save. */
export function TradeDialog() {
  const request = useTradeDialog((s) => s.request);
  // Each opening starts a fresh form, also when the last one is still closing.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const opening = useMemo(() => Math.random(), [request]);
  const [notice, setNotice] = useState<{ text: string; undo?: SavedTrade["undo"] } | null>(null);

  return (
    <>
      <AppModal open={request != null} onClose={closeTrade} title="Record a trade">
        {request ? <TradeForm key={opening} request={request} onSaved={setNotice} /> : null}
      </AppModal>
      <Notice
        notice={request ? null : notice}
        onClose={() => setNotice(null)}
        onUndo={() =>
          setNotice({ text: notice?.undo?.() ? "Trade undone" : "Your portfolio has changed since, so this trade can’t be undone here" })
        }
      />
    </>
  );
}

function Notice({
  notice,
  onClose,
  onUndo,
}: {
  notice: { text: string; undo?: SavedTrade["undo"] } | null;
  onClose: () => void;
  onUndo: () => void;
}) {
  const reduce = useReducedMotion();
  const [held, setHeld] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => setHeld(false), [notice]);
  useEffect(() => {
    if (!notice || held) return;
    const timer = setTimeout(onClose, NOTICE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice, held]);
  if (!mounted) return null;

  return createPortal(
    <div role="status" className="app-interactive-ui pointer-events-none fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[210] flex justify-center lg:bottom-6">
      <AnimatePresence mode="wait">
        {notice ? (
          <motion.div
            key={notice.text}
            className="pointer-events-auto flex max-w-full items-center gap-3 rounded-2xl border border-border-strong bg-elevated py-1.5 pl-4 pr-1.5 text-[15px] text-foreground shadow-pop"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
          >
            <Check aria-hidden="true" className="h-5 w-5 shrink-0 text-primary" strokeWidth={1.75} />
            <span className="min-w-0 py-1.5">{notice.text}</span>
            {notice.undo ? (
              <Button look="quiet" onClick={onUndo} className="px-4 text-foreground">
                Undo
              </Button>
            ) : null}
            <IconButton label="Close" onClick={onClose}>
              <X className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </IconButton>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>,
    document.body
  );
}
