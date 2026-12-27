"use client";

import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { AnimatePresence, animate, motion, useReducedMotion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;

/* ── Actions ─────────────────────────────────────────────────────────── */

const LOOK = {
  /** One per view: the thing to do next. */
  primary: "bg-lime font-semibold text-lime-ink hover:shadow-[0_6px_32px_-4px_#c6f24e59]",
  outline: "border border-border-strong font-medium text-foreground hover:border-subtle hover:bg-muted",
  quiet: "font-medium text-subtle hover:bg-muted hover:text-foreground",
  danger: "border border-error/40 font-medium text-error hover:bg-error-bg",
} as const;

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: keyof typeof LOOK;
  small?: boolean;
  /** Renders a link that looks the same. */
  href?: string;
};

export function Button({ look = "outline", small, href, className, type = "button", children, ...rest }: ButtonProps) {
  const classes = cn(
    "ui-press inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full disabled:pointer-events-none disabled:opacity-45",
    small ? "min-h-9 px-3.5 text-sm" : "min-h-11 px-5 text-[15px]",
    LOOK[look],
    className
  );
  if (href) {
    return (
      <Link href={href} className={classes} aria-label={rest["aria-label"]} title={rest.title}>
        {children}
      </Link>
    );
  }
  return (
    <button type={type} className={classes} {...rest}>
      {children}
    </button>
  );
}

/** Round 44px button for a lone icon. `label` is read out and shown on hover. */
export function IconButton({
  label,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-subtle hover:bg-muted hover:text-foreground disabled:opacity-40",
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/* ── Page structure ──────────────────────────────────────────────────── */

export function PageHeader({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-7 flex flex-wrap items-center gap-x-4 gap-y-3">
      <h1 className={cn("text-[2rem] leading-tight tracking-[-0.025em] sm:text-[2.25rem]", !note && "mr-auto")}>{title}</h1>
      {note ? <p className="mr-auto text-sm text-subtle">{note}</p> : null}
      {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
    </header>
  );
}

export function SectionTitle({ children, note, action }: { children: ReactNode; note?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
      <h2 className={cn("text-base font-semibold", !note && "mr-auto")}>{children}</h2>
      {note ? <span className="mr-auto text-sm text-subtle">{note}</span> : null}
      {action ? <div className="flex flex-wrap items-center gap-1">{action}</div> : null}
    </div>
  );
}

/** Label over value. Lay several out in a grid or flex row; do not box each one. */
export function Stat({ label, children, note, className }: { label: ReactNode; children: ReactNode; note?: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-subtle">{label}</dt>
      <dd className="mt-0.5 text-[15px]">{children}</dd>
      {note ? <dd className="text-xs text-subtle">{note}</dd> : null}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="page-in flex flex-col items-start gap-3 border-y border-border py-14">
      {/* A flat price line: nothing has moved yet. */}
      <svg viewBox="0 0 240 24" className="mb-2 h-6 w-60 max-w-full" fill="none" aria-hidden="true">
        <path d="M0 12h228" stroke="var(--theme-border-strong)" strokeWidth="1.5" strokeDasharray="2 6" strokeLinecap="round" />
        <circle cx="234" cy="12" r="4" fill="var(--chart-you)" />
      </svg>
      <h2 className="text-2xl tracking-[-0.02em]">{title}</h2>
      {children ? <div className="max-w-[52ch] text-[15px] text-subtle">{children}</div> : null}
      {action ? <div className="mt-2 flex flex-wrap gap-2">{action}</div> : null}
    </div>
  );
}

/* ── Choosing ────────────────────────────────────────────────────────── */

/** Pick one of a few. The highlight slides to the choice. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: readonly { value: T; label: ReactNode; title?: string; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const id = useId();
  const reduce = useReducedMotion();
  return (
    <div role="group" aria-label={label} className={cn("inline-flex max-w-full overflow-x-auto [scrollbar-width:none]", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          disabled={o.disabled}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "relative min-h-9 shrink-0 whitespace-nowrap rounded-full px-3.5 text-sm disabled:opacity-40",
            o.value === value ? "font-medium text-foreground" : "text-subtle hover:text-foreground"
          )}
        >
          {o.value === value ? (
            <motion.span
              layoutId={id}
              layoutDependency={value}
              className="absolute inset-0 rounded-full bg-muted"
              transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38 }}
            />
          ) : null}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  note,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  note?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={cn("flex min-h-11 items-center gap-6 py-2", disabled ? "opacity-50" : "cursor-pointer")}>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]">{label}</span>
        {note ? <span className="block max-w-[62ch] text-sm text-subtle">{note}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        aria-hidden="true"
        className="relative h-7 w-12 shrink-0 rounded-full bg-border-strong transition-colors duration-200 after:absolute after:left-1 after:top-1 after:h-5 after:w-5 after:rounded-full after:bg-foreground after:transition-transform after:duration-300 after:[transition-timing-function:var(--spring)] peer-checked:bg-lime peer-checked:after:translate-x-5 peer-checked:after:bg-lime-ink peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary"
      />
    </label>
  );
}

/** Label, input and message. Pass `children` to use a select or custom control styled with `field-input`. */
export function Field({
  label,
  note,
  error,
  children,
  className,
  action,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "children"> & {
  label: ReactNode;
  note?: ReactNode;
  error?: ReactNode;
  /** Small control on the label row, such as "Use current price". */
  action?: ReactNode;
  children?: (id: string, describedBy: string | undefined) => ReactNode;
}) {
  const id = useId();
  const message = error || note;
  const describedBy = message ? `${id}-note` : undefined;
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
        <label htmlFor={id} className="text-subtle">
          {label}
        </label>
        {action}
      </div>
      {children ? (
        children(id, describedBy)
      ) : (
        <input
          id={id}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          className={cn("field-input w-full", error && "border-error")}
          {...input}
        />
      )}
      {message ? (
        <p id={describedBy} role={error ? "alert" : undefined} className={cn("mt-1.5 text-sm", error ? "text-error" : "text-subtle")}>
          {message}
        </p>
      ) : null}
    </div>
  );
}

/* ── Motion ──────────────────────────────────────────────────────────── */

/** Opens and closes by height. Children unmount when closed. */
export function Collapse({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          className={cn("overflow-hidden", className)}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0, transition: { duration: reduce ? 0 : 0.2, ease: EASE } }}
          transition={{ duration: reduce ? 0 : 0.34, ease: EASE }}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export function Disclosure({ title, children, defaultOpen = false }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="no-press flex min-h-14 w-full items-center gap-4 py-3 text-left text-[15px] font-medium"
      >
        <span className="flex-1">{title}</span>
        <Chevron open={open} />
      </button>
      <Collapse open={open}>
        <div className="max-w-[68ch] pb-5 text-[15px] text-subtle">{children}</div>
      </Collapse>
    </div>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <ChevronDown
      aria-hidden="true"
      className={cn("h-[18px] w-[18px] shrink-0 text-subtle transition-transform duration-300 ease-out", open && "rotate-180")}
    />
  );
}

/** A number that rolls to its next value. The first render is instant. */
export function Figure({ value, format, className }: { value: number; format: (n: number) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  const reduce = useReducedMotion();
  const formatRef = useRef(format);
  formatRef.current = format;

  useEffect(() => {
    const from = shown.current;
    if (from === value || reduce || !Number.isFinite(from) || !Number.isFinite(value)) {
      shown.current = value;
      if (ref.current) ref.current.textContent = formatRef.current(value);
      return;
    }
    const run = animate(from, value, {
      duration: 0.6,
      ease: EASE,
      onUpdate: (n) => {
        shown.current = n;
        if (ref.current) ref.current.textContent = formatRef.current(n);
      },
    });
    return () => run.stop();
  }, [value, reduce]);

  return (
    <span ref={ref} className={className} suppressHydrationWarning>
      {format(shown.current)}
    </span>
  );
}

/** Lime gain, red loss, plain when flat. Pass the text already formatted and signed. */
export function Change({ value, children, className }: { value: number | null | undefined; children: ReactNode; className?: string }) {
  return <span className={cn(value ? (value > 0 ? "text-primary" : "text-loss") : "text-subtle", className)}>{children}</span>;
}

/** Tiny trend line for a table row. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return <span className={cn("inline-block h-6 w-20", className)} />;
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo || 1;
  const d = values
    .map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * 80).toFixed(1)} ${(22 - ((v - lo) / span) * 20).toFixed(1)}`)
    .join("");
  const up = values[values.length - 1] >= values[0];
  return (
    <svg viewBox="0 0 80 24" preserveAspectRatio="none" className={cn("inline-block h-6 w-20 overflow-visible", className)} aria-hidden="true">
      <path d={d} fill="none" stroke={up ? "var(--chart-you)" : "var(--chart-loss)"} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
