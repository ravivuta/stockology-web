import Link from "next/link";
import { cn } from "@/lib/utils";
import { formatNewsRelativeDate, sentimentDotClass, type NewsFeedItem } from "@/lib/news-feed";
import { safeHttpUrlForHref } from "@/lib/safe-external-url";

export type Tone = "Bullish" | "Bearish" | "Neutral";

export function sentimentShortLabel(sentiment: string | null): Tone | null {
  if (!sentiment?.trim()) return null;
  const s = sentiment.toLowerCase();
  if (s === "positive" || s === "bullish") return "Bullish";
  if (s === "negative" || s === "bearish") return "Bearish";
  return "Neutral";
}

/** The dot always comes with its word, so the meaning never rests on color. */
export function SentimentMark({ sentiment, children, title }: { sentiment: string; children: React.ReactNode; title?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-subtle" title={title}>
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", sentimentDotClass(sentiment))} aria-hidden="true" />
      {children}
    </span>
  );
}

export type NewsDay = "Today" | "Yesterday" | "Earlier";

export function newsDay(d: Date, now = new Date()): NewsDay {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (d >= midnight) return "Today";
  midnight.setDate(midnight.getDate() - 1);
  return d >= midnight ? "Yesterday" : "Earlier";
}

/** The day heading already says "Yesterday", so those rows give the time instead, when there is one. */
function storyTime(item: NewsFeedItem, day: NewsDay): string {
  if (day !== "Yesterday") return formatNewsRelativeDate(item.publishedAt);
  return item.publishedAtRaw.includes(":") ? item.publishedAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
}

/** Headline-first rows with source/time/symbol metadata. */
export const STORY_GRID = "grid grid-cols-1";

export function NewsStory({
  item,
  day,
  lead,
  index,
  tickerClass,
  showSentiment,
}: {
  item: NewsFeedItem;
  day: NewsDay;
  lead: boolean;
  index: number;
  tickerClass: string;
  showSentiment: boolean;
}) {
  const href = safeHttpUrlForHref(item.url);
  const tone = showSentiment ? sentimentShortLabel(item.sentiment) : null;
  const time = storyTime(item, day);

  const headline = (
    <h3
      className={cn(
        "text-pretty decoration-border-strong decoration-1 underline-offset-4 group-hover:underline",
        lead ? "text-[1.625rem] leading-[1.2] tracking-[-0.02em] md:text-[1.875rem]" : "text-[1.0625rem] font-medium leading-6"
      )}
    >
      {item.title}
      {href ? <span className="sr-only"> (opens in a new tab)</span> : null}
    </h3>
  );

  return (
    <li
      className={cn("rise border-t border-border-subtle", lead ? "py-6" : "py-4", STORY_GRID)}
      style={{ "--i": index } as React.CSSProperties}
    >
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="group block rounded-sm">
          {headline}
        </a>
      ) : (
        <div>{headline}</div>
      )}

      <p
        className={cn(
          "mt-2 flex flex-wrap content-start items-center gap-x-3.5 gap-y-1 text-sm text-subtle",
          lead && "md:mt-3"
        )}
      >
        {item.symbol !== "MACRO" ? (
          <Link href={`/stock/${encodeURIComponent(item.symbol)}`} className={cn("font-medium underline-offset-4 hover:underline", tickerClass)}>
            {item.symbol}
          </Link>
        ) : (
          <span>Whole market</span>
        )}
        <span>{item.source}</span>
        {time ? <time dateTime={item.publishedAtRaw}>{time}</time> : null}
        {tone ? <SentimentMark sentiment={tone} title={item.sentiment ?? undefined}>{tone}</SentimentMark> : null}
      </p>
    </li>
  );
}
