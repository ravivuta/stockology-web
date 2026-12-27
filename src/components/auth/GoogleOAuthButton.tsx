import { GoogleGMark } from "@/components/auth/GoogleGMark";

export function GoogleOAuthButton({
  loading,
  disabled = false,
  onClick,
  label,
}: {
  loading: boolean;
  disabled?: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      disabled={loading || disabled}
      aria-busy={loading}
      onClick={onClick}
      className="flex min-h-[52px] w-full items-center justify-center gap-3 rounded-full bg-foreground px-6 text-base font-semibold text-background hover:bg-foreground/90 disabled:pointer-events-none disabled:opacity-55"
    >
      <GoogleGMark className="h-5 w-5 shrink-0" />
      {loading ? "Opening Google…" : label}
    </button>
  );
}
