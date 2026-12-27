import type { ReactNode } from "react";
import { Button, Disclosure, PageHeader } from "@/components/ui/kit";

const HEADERS: { name: string; use: string }[] = [
  { name: "purchaseDate", use: "The day of the trade, such as 2024-09-01." },
  { name: "status", use: "open or closed." },
  { name: "transaction", use: "BUY, ADD, SELL, SOLD or REDUCE." },
  { name: "symbol", use: "The ticker." },
  { name: "qty", use: "Number of shares." },
  { name: "price", use: "Price of one share." },
  { name: "account", use: "The account name, on every row." },
  { name: "retirementAccount", use: "yes, no, retirement or taxable." },
];

export default function CsvHelpPage() {
  return (
    <>
      <PageHeader title="CSV files">
        <Button href="/portfolio?import=1">Import holdings</Button>
      </PageHeader>

      <div className="max-w-[72ch] space-y-14 text-[15px]">
        <p className="text-lg leading-relaxed">
          Import works from Portfolio for holdings and from Watchlist for symbols. Export gives you a file in the same layout as the Stocks PM mobile
          app, so either one can read the other’s.
        </p>

        <Section title="A file from your broker">
          <p>
            Only a ticker column is required. It can be called symbol, ticker or code. Shares and price are optional, and a row without shares goes on
            your watchlist.
          </p>
          <p>Average cost, cost basis, last price and similar headers are recognized as the price. Spacing and capital letters do not matter.</p>
          <Example rows={[["Symbol", "Quantity", "Average cost"], ["AAPL", "20", "190.00"], ["VOO", "12.5", "504.10"]]} />
        </Section>

        <Section title="A file with every buy and sell">
          <p>This is what the mobile app shares from its portfolio. Each buy stays a separate lot with its own date and account.</p>
          <dl className="border-t border-border">
            {HEADERS.map(({ name, use }) => (
              <div key={name} className="grid gap-x-6 border-b border-border-subtle py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
                <dt className="font-mono text-sm text-foreground">{name}</dt>
                <dd>{use}</dd>
              </div>
            ))}
          </dl>
          <Example rows={[["purchaseDate", "transaction", "symbol", "qty", "price"], ["2024-03-04", "BUY", "AAPL", "50", "171.20"], ["2024-09-01", "SELL", "AAPL", "20", "190.00"]]} />
          <div className="border-t border-border">
            <Disclosure title="How sales are matched">
              <div className="space-y-3">
                <p>
                  For each account and symbol, buys and sells are read in date order. A SELL, SOLD or REDUCE row closes matching open lots, oldest first,
                  even when an open row for that lot is also in the file. The sale stays on the account named on the row.
                </p>
                <p>A sell whose status is open is applied even if an earlier import stored that sale as history and left the lots open.</p>
                <p>A file without a status column that contains buys and sells is applied in date order on first import.</p>
              </div>
            </Disclosure>
            <Disclosure title="What happens to cash">
              <div className="space-y-3">
                <p>Cash follows each sale once: the account is credited shares × sale price.</p>
                <p>If a holding is reduced or left out without a SELL row, the missing shares count as sold and are credited at the current last price.</p>
              </div>
            </Disclosure>
            <Disclosure title="Importing the same file again">
              <div className="space-y-3">
                <p>Importing the same export again does not apply a buy or sell twice. Closed lots stored by an earlier import are not reopened.</p>
                <p>
                  The first import of an export that already lists remaining open lots and closed sales keeps those remaining lots and stores the closed
                  rows as history.
                </p>
              </div>
            </Disclosure>
          </div>
        </Section>

        <Section title="A full export from the mobile app">
          <p>
            When the headers include <Code>Symbol</Code>, <Code>Quantity</Code>, <Code>AverageCost</Code>, <Code>ShortSMA</Code> and{" "}
            <Code>DynamicFactor</Code>, your strategy settings come across too.
          </p>
          <p>
            <Code>StockLimit</Code>, <Code>TransactionLimit</Code>, <Code>TargetPrice</Code>, <Code>Name</Code>, <Code>Account</Code> and the account type
            are applied when they are there.
          </p>
        </Section>

        <Section title="What export includes">
          <p>Export CSV on Portfolio downloads your holdings with their open and closed lots. On Watchlist it downloads the symbols you follow but do not own.</p>
        </Section>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 text-subtle">
      <h2 className="text-2xl tracking-[-0.02em] text-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Code({ children }: { children: string }) {
  return <code className="font-mono text-sm text-foreground">{children}</code>;
}

function Example({ rows: [head, ...body] }: { rows: string[][] }) {
  return (
    <div className="overflow-x-auto rounded-xl bg-surface px-5 py-3">
      <table className="w-full font-mono text-sm">
        <caption className="sr-only">Example file</caption>
        <thead>
          <tr>
            {head.map((cell) => (
              <th key={cell} scope="col" className="whitespace-nowrap py-2 pr-6 text-left font-normal text-subtle">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="text-foreground">
          {body.map((row) => (
            <tr key={row.join()}>
              {row.map((cell, i) => (
                <td key={i} className="whitespace-nowrap border-t border-border-subtle py-2 pr-6">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
