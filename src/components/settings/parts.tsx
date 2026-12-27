"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import { Info, X } from "lucide-react";
import { Marker } from "@/components/settings/Marker";
import { Collapse, IconButton, SectionTitle, Switch } from "@/components/ui/kit";
import { cn } from "@/lib/utils";

export function SettingsSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} tabIndex={-1} aria-label={title} className="scroll-mt-36 pt-14 outline-none first:pt-0 lg:scroll-mt-28">
      <SectionTitle>{title}</SectionTitle>
      {children}
    </section>
  );
}

/** Name and help on the left, control on the right. `wide` controls drop below the name on phones. */
export function SettingRow({
  title,
  tag,
  note,
  details,
  control,
  wide,
  children,
}: {
  title: string;
  /** Short word beside the name, such as "Premium". */
  tag?: string;
  note?: ReactNode;
  /** The full rules, behind an info button. */
  details?: ReactNode;
  control?: ReactNode;
  wide?: boolean;
  /** Anything that belongs to this setting and needs the full width. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const lastWord = title.lastIndexOf(" ") + 1;
  return (
    <div className="border-t border-border py-4">
      <div className={cn("flex gap-x-8 gap-y-3", wide ? "flex-col sm:flex-row sm:items-center" : "items-center")}>
        <div className="min-w-0 flex-1">
          <div className="min-h-6 text-[15px] leading-6">
            {title.slice(0, lastWord)}
            {/* The last word keeps the icon company when a long name wraps. */}
            <span className="whitespace-nowrap">
              {title.slice(lastWord)}
              {tag ? <span className="ml-2 text-xs text-gold">{tag}</span> : null}
              {details ? (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={detailsId}
                  aria-label={`How it works: ${title}`}
                  title="How it works"
                  onClick={() => setOpen(!open)}
                  className={cn(
                    "relative -top-0.5 -my-3 -ml-1.5 inline-flex h-11 w-11 items-center justify-center rounded-full align-middle hover:text-foreground",
                    open ? "text-foreground" : "text-subtle"
                  )}
                >
                  <Info aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
                </button>
              ) : null}
            </span>
          </div>
          {note ? <div className="max-w-[60ch] text-sm text-subtle">{note}</div> : null}
        </div>
        {control ? <div className={cn("shrink-0", wide && "max-sm:w-full")}>{control}</div> : null}
      </div>
      {details ? (
        <div id={detailsId}>
          <Collapse open={open}>
            <div className="max-w-[68ch] space-y-2 pt-3 text-sm text-subtle">{details}</div>
          </Collapse>
        </div>
      ) : null}
      {children}
    </div>
  );
}

export function SwitchRow({
  checked,
  onChange,
  ...row
}: Omit<Parameters<typeof SettingRow>[0], "control" | "wide"> & { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <SettingRow
      {...row}
      control={<Switch checked={checked} onChange={onChange} label={<span className="sr-only">{row.title}</span>} />}
    />
  );
}

/** Outcome of an action, next to the thing that caused it. */
export function Notice({ tone = "plain", onDismiss, children }: { tone?: "plain" | "good" | "error"; onDismiss?: () => void; children: ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "page-in mt-3 flex items-center gap-2 text-sm",
        tone === "error" ? "text-error" : tone === "good" ? "text-primary" : "text-foreground"
      )}
    >
      <p className="max-w-[68ch]">{children}</p>
      {onDismiss ? (
        <IconButton label="Dismiss" onClick={onDismiss} className="-my-2">
          <X aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
        </IconButton>
      ) : null}
    </div>
  );
}

/** Beside the content on desktop, a strip under the top bar on phones. Follows the scroll position. */
export function SectionIndex({ sections }: { sections: readonly { id: string; label: string }[] }) {
  const reduce = useReducedMotion();
  const [active, setActive] = useState(sections[0].id);
  const strip = useRef<HTMLDivElement>(null);
  /** While a click is scrolling the page, the highlight stays on the clicked section. */
  const held = useRef(false);

  useEffect(() => {
    const follow = () => {
      // An open dialog locks the body, which makes the page look scrolled to its end.
      if (held.current || document.body.style.overflow === "hidden") return;
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      const passed = sections.filter(({ id }) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < 220);
      setActive((atEnd && window.scrollY > 0 ? sections[sections.length - 1] : (passed[passed.length - 1] ?? sections[0])).id);
    };
    const release = () => {
      held.current = false;
    };
    // Runs now, and again when loading content changes the page's height.
    const resized = new ResizeObserver(follow);
    resized.observe(document.body);
    window.addEventListener("scroll", follow, { passive: true });
    window.addEventListener("wheel", release, { passive: true });
    window.addEventListener("touchmove", release, { passive: true });
    window.addEventListener("keydown", release);
    return () => {
      resized.disconnect();
      window.removeEventListener("scroll", follow);
      window.removeEventListener("wheel", release);
      window.removeEventListener("touchmove", release);
      window.removeEventListener("keydown", release);
    };
  }, [sections]);

  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>("[aria-current]");
    if (el) strip.current?.scrollTo({ left: el.offsetLeft - 48, behavior: reduce ? "auto" : "smooth" });
  }, [active, reduce]);

  function go(id: string) {
    held.current = true;
    setActive(id);
    const el = document.getElementById(id);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }

  return (
    <nav
      aria-label="Settings sections"
      className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-20 -mx-4 mb-8 border-b border-border bg-background sm:-mx-6 lg:order-2 lg:top-28 lg:mx-0 lg:mb-0 lg:self-start lg:border-0"
    >
      <div ref={strip} className="relative flex overflow-x-auto px-2 py-1 [scrollbar-width:none] sm:px-4 lg:flex-col lg:p-0">
        <Marker container={strip} value={active} className="rounded-[10px] bg-muted" />
        {sections.map(({ id, label }) => (
          <button
            key={id}
            data-marked={active === id ? "" : undefined}
            type="button"
            aria-current={active === id ? "true" : undefined}
            onClick={() => go(id)}
            className={cn(
              "relative min-h-11 shrink-0 whitespace-nowrap rounded-[10px] px-3 text-left text-sm lg:min-h-10",
              active === id ? "font-medium text-foreground" : "text-subtle hover:text-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </nav>
  );
}
