import type { Config } from "tailwindcss";

/** Lets `bg-primary/15` and friends work on CSS variables. */
const tone = (name: string) => `color-mix(in srgb, var(${name}) calc(<alpha-value> * 100%), transparent)`;

export default {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        surface: tone("--theme-surface"),
        elevated: tone("--theme-surface-elevated"),
        background: tone("--theme-background"),
        foreground: tone("--theme-foreground"),
        subtle: tone("--theme-text-secondary"),
        alice: tone("--palette-alice"),
        yale: tone("--palette-yale"),
        cerulean: tone("--palette-cerulean"),
        baby: tone("--palette-baby"),
        battleship: tone("--palette-battleship"),
        muted: {
          DEFAULT: tone("--theme-muted"),
          fg: tone("--theme-text-secondary"),
        },
        border: {
          DEFAULT: tone("--theme-border"),
          subtle: tone("--theme-border-subtle"),
          strong: tone("--theme-border-strong"),
        },
        /* Haptimize-style sidebar tokens — primary = emerald CTA; foreground = text on primary */
        lime: { DEFAULT: tone("--lime"), ink: tone("--lime-ink") },
        gold: tone("--theme-gold"),
        loss: tone("--status-loss"),
        primary: {
          DEFAULT: tone("--theme-primary"),
          light: tone("--theme-primary-light"),
          foreground: tone("--theme-primary-foreground"),
        },
        accent: tone("--theme-accent"),
        "neutral-dark": tone("--theme-foreground"),
        "neutral-light": tone("--theme-background"),
        error: tone("--theme-error"),
        "error-bg": tone("--theme-error-bg"),
        /* Marketing + app dark theme — same tokens as `globals.css` `.dark` / scroll tour `#070b12` */
        landing: {
          void: "#060a10",
          deep: "#08111a",
          surface: "#070b12",
          raised: "#0e1a28",
          card: "#122436",
          border: "#24384c",
          line: "#3f3f46",
          fg: "#fafafa",
          muted: "#a1a1aa",
          dim: "#71717a",
          accent: "#22c55e",
          "accent-soft": "#4ade80",
          glow: "rgba(34, 197, 94, 0.45)",
          iris: "#8b5cf6",
          "iris-soft": "rgba(139, 92, 246, 0.35)",
        },
      },
      fontFamily: {
        sans: ["var(--font-hanken)", "system-ui", "sans-serif"],
        mono: ["var(--font-geist-mono)", "monospace"],
      },
      fontWeight: {
        normal: "400",
        medium: "500",
        semibold: "600",
        bold: "600",
      },
      fontSize: {
        xs: ["0.8125rem", { lineHeight: "1.15rem" }],
        sm: ["0.9375rem", { lineHeight: "1.4rem" }],
      },
      transitionTimingFunction: { out: "var(--out)" },
      boxShadow: { pop: "var(--theme-shadow-pop)" },
      keyframes: {
        "landing-marquee-l": {
          "0%": { transform: "translate3d(0,0,0)" },
          "100%": { transform: "translate3d(-50%,0,0)" },
        },
        "landing-marquee-r": {
          "0%": { transform: "translate3d(-50%,0,0)" },
          "100%": { transform: "translate3d(0,0,0)" },
        },
      },
      animation: {
        "landing-marquee-l": "landing-marquee-l 62s linear infinite",
        "landing-marquee-r": "landing-marquee-r 70s linear infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;
