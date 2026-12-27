"use client";

import { useEffect, useMemo, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { Search } from "lucide-react";
import { HELP_GROUPS, topicText, type HelpBlock } from "@/components/help/topics";
import { ShortlistHeart } from "@/components/stock/ShortlistHeart";
import { Button, Disclosure, EmptyState, PageHeader } from "@/components/ui/kit";
import { cn } from "@/lib/utils";

/** With this few results there is nothing left to choose, so answers open by themselves. */
const OPEN_AT = 3;

function Marked({ text, query }: { text: string; query: string }) {
  if (!query) return text;
  const lower = text.toLowerCase();
  const out = [];
  let from = 0;
  for (let at = lower.indexOf(query); at !== -1; at = lower.indexOf(query, from)) {
    out.push(text.slice(from, at), <mark key={at} className="rounded-sm bg-primary/20 text-inherit">{text.slice(at, at + query.length)}</mark>);
    from = at + query.length;
  }
  return [...out, text.slice(from)];
}

/** Consecutive [term, text] rows become one list; strings stay paragraphs. */
function Answer({ body, query }: { body: readonly HelpBlock[]; query: string }) {
  return (
    <div className="space-y-3 leading-relaxed xl:w-[700px]">
      {body.map((block, i) =>
        typeof block === "string" ? (
          <p key={i} className="max-w-[68ch]">
            <Marked text={block} query={query} />
          </p>
        ) : (
          <p key={i} className="gap-6 sm:max-lg:grid sm:max-lg:grid-cols-[11rem_1fr] xl:grid xl:grid-cols-[12rem_1fr]">
            <strong className={cn("block font-medium text-foreground", block[2] && "relative pl-7")}>
              {block[2] ? <ShortlistHeart held={false} appearance={block[2]} className="absolute left-0 top-[3px] h-[18px] w-[18px]" /> : null}
              <Marked text={block[0]} query={query} />
            </strong>
            <span>
              <Marked text={block[1]} query={query} />
            </span>
          </p>
        )
      )}
    </div>
  );
}

export default function HelpPage() {
  const reduce = useReducedMotion();
  const [text, setText] = useState("");
  const [current, setCurrent] = useState(HELP_GROUPS[0].id);
  const query = text.trim().toLowerCase();

  const groups = useMemo(
    () =>
      HELP_GROUPS.map((group) => ({ ...group, topics: group.topics.filter((t) => topicText(t).toLowerCase().includes(query)) })).filter(
        (group) => group.topics.length > 0
      ),
    [query]
  );
  const count = groups.reduce((n, group) => n + group.topics.length, 0);
  const open = query !== "" && count <= OPEN_AT;

  // Marks the group whose heading last passed under the top bar.
  useEffect(() => {
    const onScroll = () => {
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      const passed = groups.filter(({ id }) => (document.getElementById(`help-${id}`)?.getBoundingClientRect().top ?? Infinity) < 160);
      const next = (atEnd && window.scrollY > 0 ? groups : passed).at(-1) ?? groups[0];
      if (next) setCurrent(next.id);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [groups]);

  return (
    <>
      <PageHeader title="Help">
        <Button href="/csv-help">CSV format guide</Button>
      </PageHeader>

      <div className="relative max-w-[640px]">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-subtle" strokeWidth={1.75} aria-hidden="true" />
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search help"
          aria-label="Search help"
          className="field-input min-h-[52px] w-full !pl-12"
        />
      </div>
      <p role="status" className="mt-2 min-h-[1.4rem] text-sm text-subtle">
        {query && count > 0 ? `${count} ${count === 1 ? "topic" : "topics"}` : null}
      </p>

      {count === 0 ? (
        <div className="mt-6">
          <EmptyState title={`Nothing matches “${text.trim()}”`} action={<Button onClick={() => setText("")}>Clear search</Button>}>
            Try a shorter or more common word.
          </EmptyState>
        </div>
      ) : (
        <div className="mt-6 grid gap-x-16 lg:grid-cols-[12rem_minmax(0,1fr)]">
          <nav aria-label="Help topics" className="sticky top-28 hidden self-start lg:block">
            <ul className="-ml-3">
              {groups.map(({ id, label }) => (
                <li key={id}>
                  <button
                    type="button"
                    aria-current={current === id ? "true" : undefined}
                    onClick={() =>
                      document.getElementById(`help-${id}`)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" })
                    }
                    className={cn(
                      "min-h-10 w-full rounded-lg px-3 text-left text-[15px]",
                      current === id ? "bg-muted font-medium text-foreground" : "text-subtle hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <div className="max-w-[820px] space-y-12">
            {groups.map(({ id, label, topics }) => (
              <section key={id} id={`help-${id}`} aria-labelledby={`help-${id}-title`} className="scroll-mt-24">
                <h2 id={`help-${id}-title`} className="border-b border-border pb-3 text-xl tracking-[-0.015em]">
                  {label}
                </h2>
                {topics.map((topic) => (
                  // The key remounts a row when results narrow enough to open on their own.
                  <Disclosure key={`${topic.title}${open}`} title={<Marked text={topic.title} query={query} />} defaultOpen={open}>
                    <Answer body={topic.body} query={query} />
                  </Disclosure>
                ))}
              </section>
            ))}
            <p className="text-[15px] text-subtle">
              Still stuck?{" "}
              <a href="/contact" className="inline-flex min-h-11 items-center text-foreground underline decoration-border-strong underline-offset-4 hover:decoration-foreground">
                Contact us
              </a>
            </p>
          </div>
        </div>
      )}
    </>
  );
}
