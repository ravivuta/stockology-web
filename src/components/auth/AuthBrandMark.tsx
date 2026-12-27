import { TransitionLink } from "@/components/TransitionLink";
import { BrandMark } from "@/components/landing/BrandMark";

export function AuthBrandMark() {
  return (
    <TransitionLink
      href="/"
      prefetch={false}
      aria-label="Stocks PM home"
      className="ui-press inline-flex min-h-11 items-center gap-2.5 text-[17px] font-semibold tracking-[-0.01em]"
    >
      <BrandMark />
      Stocks PM
    </TransitionLink>
  );
}
