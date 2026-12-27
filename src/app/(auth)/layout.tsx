import { AuthBrandMark } from "@/components/auth/AuthBrandMark";
import { PriceLandscape } from "@/components/landing/PriceLandscape";

/** `dark` is set here too, so a saved light theme never flashes before the forced one applies. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="dark app-interactive-ui relative min-h-dvh overflow-hidden bg-background text-foreground [color-scheme:dark]">
      <div className="mx-auto flex min-h-dvh max-w-[1240px] flex-col px-5 sm:px-8">
        <header className="relative z-10 flex h-[72px] shrink-0 items-center">
          <AuthBrandMark />
        </header>
        <main className="relative z-10 flex w-full max-w-[400px] flex-col justify-center pb-10 pt-8 sm:pt-16 lg:flex-1 lg:pb-[104px] lg:pt-8">
          {children}
        </main>
        {/* The landing page's scene: beside the form on wide screens, under it on narrow ones. */}
        <div className="relative -mx-5 min-h-44 flex-1 overflow-hidden [mask-image:linear-gradient(180deg,transparent,#000_45%)] sm:-mx-8 lg:absolute lg:inset-y-0 lg:left-[36%] lg:right-0 lg:mx-0 lg:[mask-image:linear-gradient(90deg,transparent,#000_52%)]">
          <PriceLandscape className="absolute inset-x-0 -top-20 block h-[460px] w-full lg:top-0 lg:h-full" horizon={0.4} />
        </div>
      </div>
    </div>
  );
}
