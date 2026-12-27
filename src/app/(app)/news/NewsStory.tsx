import Link from "next/link";
import { cn } from "@/lib/utils";
import { formatNewsRelativeDate, sentimentDotClass, type NewsFeedItem } from "@/lib/news-feed";
import { formatCurrency, formatWholePercent } from "@/lib/numberFormat";
import { safeHttpUrlForHref } from "@/lib/safe-external-url";
import { Change } from "@/components/ui/kit";
import type { StockHolding } from "@/store/portfolioStore";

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

/** Headline, then stock, price and share. The group heading uses the same columns. */
export const STORY_GRID = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-5 md:grid-cols-[minmax(0,1fr)_272px] md:gap-x-6";
export const STOCK_GRID = "md:grid md:grid-cols-[minmax(0,1fr)_68px_70px] md:gap-x-3";

export function NewsStory({
  item,
  day,
  lead,
  index,
  stock,
  share,
  tickerClass,
  showSentiment,
}: {
  item: NewsFeedItem;
  day: NewsDay;
  lead: boolean;
  index: number;
  stock: StockHolding | undefined;
  /** Percent of the whole portfolio, or null when it is not owned. */
  share: number | null;
  tickerClass: string;
  showSentiment: boolean;
}) {
  const href = safeHttpUrlForHref(item.url);
  const tone = showSentiment ? sentimentShortLabel(item.sentiment) : null;
  const time = storyTime(item, day);
  const change = stock?.dailyChangePercent;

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
        <a href={href} target="_blank" rel="noopener noreferrer" className="group col-span-2 block rounded-sm md:col-span-1">
          {headline}
        </a>
      ) : (
        <div className="col-span-2 md:col-span-1">{headline}</div>
      )}

      <p
        className={cn(
          "mt-2 flex flex-wrap content-start items-center gap-x-3.5 text-sm text-subtle md:col-start-1 md:mt-1.5",
          lead && "md:mt-3"
        )}
      >
        <span>{item.source}</span>
        {time ? <time dateTime={item.publishedAtRaw}>{time}</time> : null}
        {tone ? <SentimentMark sentiment={tone} title={item.sentiment ?? undefined}>{tone}</SentimentMark> : null}
      </p>

      {item.symbol === "MACRO" ? (
        <p className={cn("mt-2 text-sm text-subtle md:col-start-2 md:mt-0 md:row-span-2 md:row-start-1", lead ? "md:pt-1.5" : "md:pt-0.5")}>
          Whole market
        </p>
      ) : (
        <Link
          href={`/stock/${encodeURIComponent(item.symbol)}`}
          className={cn(
            "group/stock mt-2 flex min-h-11 w-32 flex-wrap content-start justify-end gap-x-2 rounded-sm text-right text-sm md:col-start-2 md:row-span-2 md:row-start-1 md:mt-0 md:w-auto md:self-start md:text-left",
            lead ? "md:pt-1.5" : "md:pt-0.5",
            STOCK_GRID
          )}
        >
          <span className="min-w-0">
            <span className={cn("inline-block underline-offset-4 group-hover/stock:underline", tickerClass)}>{item.symbol}</span>
            {item.companyName ? (
              <span className="hidden truncate text-subtle md:block" title={item.companyName}>
                {item.companyName}
              </span>
            ) : null}
          </span>
          <span className="md:text-right">
            {stock?.lastPrice ? <span className="hidden md:block">{formatCurrency(stock.lastPrice)}</span> : null}
            {change != null && Number.isFinite(change) ? (
              <Change value={change} className="block">
                <span className="sr-only">Today </span>
                {formatWholePercent(change, true)}
              </Change>
            ) : null}
          </span>
          <span className="basis-full text-subtle md:text-right">
            {share == null ? (
              "Watching"
            ) : (
              <>
                <span className="md:text-foreground">{share < 0.1 ? "Under 0.1%" : formatWholePercent(share)}</span>
                <span className="md:sr-only"> of total</span>
              </>
            )}
          </span>
        </Link>
      )}
    </li>
  );
}
