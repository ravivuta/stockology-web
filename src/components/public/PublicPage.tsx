import Link from "next/link";
import type { ReactNode } from "react";
import { BrandMark } from "@/components/landing/BrandMark";
import { Button } from "@/components/ui/kit";
import { withAppBasePath } from "@/lib/base-path";

const PAGES = [
  ["/", "Home"],
  ["/about", "About"],
  ["/contact", "Contact"],
  ["/privacy", "Privacy"],
  ["/terms", "Terms"],
] as const;

const quietLink = "inline-flex min-h-11 items-center underline-offset-4 hover:text-foreground hover:underline";

/** Page outside the signed-in app: brand and way back on top, title beside a readable column of text. */
export function PublicPage({ path, title, children }: { path: string; title: string; children: ReactNode }) {
  return (
    <div className="app-interactive-ui flex min-h-dvh flex-col bg-background text-foreground">
      <header className="mx-auto flex h-[72px] w-full max-w-[1240px] shrink-0 items-center gap-5 px-5 text-[15px] font-medium sm:gap-6 sm:px-8">
        <Link href="/" aria-label="Stocks PM home" className="ui-press mr-auto inline-flex min-h-11 items-center gap-2.5 text-[17px] font-semibold tracking-[-0.01em]">
          <BrandMark />
          Stocks PM
        </Link>
        <Link href="/" className={`${quietLink} text-subtle max-sm:hidden`}>
          Back to home
        </Link>
        <Link href={withAppBasePath("/login")} prefetch={false} className={quietLink}>
          Sign in
        </Link>
        <Button href={withAppBasePath("/signup")} look="primary">
          Sign up
        </Button>
      </header>

      <main className="page-in mx-auto grid w-full max-w-[1240px] flex-1 content-start gap-x-12 gap-y-8 px-5 pb-24 pt-14 sm:px-8 sm:pt-24 lg:grid-cols-[4fr_7fr] lg:pb-32">
        <h1 className="text-[2.5rem] leading-[1.1] tracking-[-0.03em] sm:text-[2.875rem] lg:-mt-2.5">{title}</h1>
        <div className="max-w-[66ch] text-[17px] leading-[1.7]">{children}</div>
      </main>

      <footer className="mx-auto w-full max-w-[1240px] px-5 pb-8 sm:px-8">
        <div className="flex flex-wrap items-center gap-x-7 border-t border-border pt-4 text-sm text-subtle">
          {PAGES.map(([href, label]) => (
            <Link
              key={href}
              href={href}
              aria-current={href === path ? "page" : undefined}
              className={`${quietLink} aria-[current=page]:text-foreground`}
            >
              {label}
            </Link>
          ))}
          <p className="flex min-h-11 items-center sm:ml-auto">© 2026 AppAiTech</p>
        </div>
      </footer>
    </div>
  );
}
