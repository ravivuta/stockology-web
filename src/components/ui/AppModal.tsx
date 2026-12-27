"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion, type Variants } from "framer-motion";

const SIZE_CLASS = {
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
} as const;

export const modalStaggerContainer: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.052, delayChildren: 0.06 },
  },
  exit: {
    opacity: 0,
    transition: { staggerChildren: 0.026, staggerDirection: -1, when: "afterChildren" },
  },
};

export const modalStaggerItem: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] },
  },
  exit: {
    opacity: 0,
    y: 5,
    transition: { duration: 0.15, ease: [0.4, 0, 1, 1] },
  },
};

export function ModalSection({ className, children }: { className?: string; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className} variants={modalStaggerItem}>
      {children}
    </motion.div>
  );
}

export type AppModalProps = {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  size?: keyof typeof SIZE_CLASS;
  className?: string;
  shellClassName?: string;
  panelClassName?: string;
  /** Draws the heading row with a close button. Leave out to compose your own header. */
  title?: React.ReactNode;
  titleId?: string;
  describedById?: string;
  /** When true, wrap children in a stagger root — use `ModalSection` for each block that should step in. */
  stagger?: boolean;
};

export function AppModal({
  open,
  onClose,
  children,
  size = "md",
  className,
  shellClassName,
  panelClassName,
  title,
  titleId: ownTitleId,
  describedById,
  stagger = true,
}: AppModalProps) {
  const reduce = useReducedMotion();
  const instanceId = useId();
  const titleId = ownTitleId ?? (title ? `${instanceId}-title` : undefined);
  const [mounted, setMounted] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Only the window on top closes.
      const shells = document.querySelectorAll("[data-app-modal]");
      if (shells[shells.length - 1]?.contains(panelRef.current)) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Focus moves in, Tab stays in, and focus goes back to the button that opened it.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const id = window.requestAnimationFrame(() => {
      if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(id);
      opener?.focus?.();
    };
  }, [open]);

  function keepTabInside(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab") return;
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex='0']")].filter((el) => el.offsetParent);
    if (!stops.length) return;
    const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
    if (document.activeElement !== edge && !(e.shiftKey && document.activeElement === e.currentTarget)) return;
    e.preventDefault();
    (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
  }

  if (!mounted) return null;

  const backdropEase = [0.22, 1, 0.36, 1] as const;
  const backdropTransition = reduce ? { duration: 0.14 } : { duration: 0.36, ease: backdropEase };

  const panelSpring = reduce ? { duration: 0.16, ease: backdropEase } : { duration: 0.42, ease: backdropEase };

  const panelExit = reduce
    ? { opacity: 0, transition: { duration: 0.14 } }
    : {
        opacity: 0,
        y: 16,
        transition: { duration: 0.24, ease: [0.4, 0, 1, 1] as const },
      };

  const panelShellExit = reduce
    ? { opacity: 0, transition: { duration: 0.14 } }
    : { opacity: 0, transition: { duration: 0.2, ease: backdropEase } };

  const content = (
    <AnimatePresence>
      {open ? (
        <>
          <motion.button
            key={`${instanceId}-backdrop`}
            type="button"
            aria-label="Close dialog"
            className={`no-press fixed inset-0 z-[200] cursor-default bg-black/55 dark:bg-black/70 ${className ?? ""}`.trim()}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={backdropTransition}
            onClick={onClose}
          />
          <motion.div
            key={`${instanceId}-shell`}
            role="dialog"
            data-app-modal=""
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={describedById}
            className={`pointer-events-none fixed inset-0 z-[201] flex items-end justify-center p-0 sm:items-center sm:p-4 ${shellClassName ?? ""}`.trim()}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={panelShellExit}
            transition={backdropTransition}
          >
            <motion.div
              ref={panelRef}
              tabIndex={-1}
              className={`pointer-events-auto flex w-full ${SIZE_CLASS[size]} max-h-[92dvh] flex-col overflow-hidden rounded-t-[20px] border border-border-strong bg-surface shadow-pop outline-none sm:max-h-[min(88dvh,820px)] sm:rounded-[20px] ${panelClassName ?? ""}`.trim()}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 28 }}
              animate={{ opacity: 1, y: 0 }}
              exit={panelExit}
              transition={panelSpring}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={keepTabInside}
            >
              {title ? (
                <div className="flex shrink-0 items-center gap-4 border-b border-border py-3 pl-6 pr-3">
                  <h2 id={titleId} className="min-w-0 flex-1 text-lg font-semibold tracking-[-0.01em]">
                    {title}
                  </h2>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={onClose}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full text-subtle hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-5 w-5" strokeWidth={1.75} />
                  </button>
                </div>
              ) : null}
              {stagger && !reduce ? (
                <motion.div
                  className="flex min-h-0 flex-1 flex-col"
                  variants={modalStaggerContainer}
                  initial="hidden"
                  animate="show"
                  exit="exit"
                >
                  {children}
                </motion.div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
              )}
            </motion.div>
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  );

  return createPortal(content, document.body);
}
