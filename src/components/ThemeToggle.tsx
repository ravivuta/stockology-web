"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTheme } from "next-themes";
import { Marker } from "@/components/settings/Marker";
import { cn } from "@/lib/utils";
import {
  readStoredAppearanceMode,
  resolveAppearanceTheme,
  writeAppearanceMode,
  type AppearanceMode,
} from "@/lib/theme-mode";

const OPTIONS: { value: AppearanceMode; label: string; note: string }[] = [
  { value: "auto", label: "Auto", note: "Light 7am to 7pm" },
  { value: "dark", label: "Dark", note: "Always dark" },
  { value: "light", label: "Light", note: "Always light" },
];

/** The daylight tokens live on `:root`, out of reach from inside `.dark`, so the light preview reads them from the stylesheet. */
function daylightTokens(): CSSProperties {
  const tokens: Record<string, string> = {};
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // stylesheet from another origin
    }
    for (const rule of rules) {
      if (!(rule instanceof CSSStyleRule) || !rule.selectorText.split(/,\s*/).includes(":root")) continue;
      for (const name of rule.style) {
        if (/^--(theme|chart)-/.test(name)) tokens[name] = rule.style.getPropertyValue(name);
      }
    }
  }
  return tokens as CSSProperties;
}

/** The Dashboard screen, drawn small with the app's own colors. */
function MiniApp() {
  const line = (y: number, w: number, x: number) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height="3" rx="1.5" fill="var(--theme-border-strong)" />;
  return (
    <svg viewBox="0 0 240 150" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden="true">
      <rect width="240" height="150" fill="var(--theme-background)" />
      <path d="M11 17l5-5 3 3 5-6" fill="none" stroke="var(--chart-you)" strokeWidth="2" strokeLinejoin="round" />
      <rect x="6" y="28" width="38" height="12" rx="3" fill="var(--theme-muted)" />
      <rect x="11" y="32.5" width="20" height="3" rx="1.5" fill="var(--theme-foreground)" />
      {[48, 60, 72].map((y, i) => line(y, 22 - i * 4, 11))}
      <path d="M50 0v150" stroke="var(--theme-border)" />
      <rect x="62" y="14" width="52" height="9" rx="2" fill="var(--theme-foreground)" />
      <rect x="62" y="29" width="26" height="3" rx="1.5" fill="var(--chart-you)" />
      {[46, 64, 82].map((y) => (
        <path key={y} d={`M62 ${y}h116`} stroke="var(--theme-border)" />
      ))}
      <path d="M62 80l12-5 11 4 13-11 12 2 12-9 14 5 13-10 14 3 15-7" fill="none" stroke="var(--chart-market)" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M62 82l12-8 11 5 13-16 12 5 12-13 14 6 13-14 14 4 15-9" fill="none" stroke="var(--chart-you)" strokeWidth="2" strokeLinejoin="round" />
      {[46, 60, 74].map((y) => [line(y, 18, 190), line(y, 10, 220)])}
      {[102, 118, 134].map((y, i) => (
        <g key={y}>
          <path d={`M62 ${y - 7}h168`} stroke="var(--theme-border)" />
          <rect x="62" y={y} width="14" height="3" rx="1.5" fill="var(--theme-foreground)" />
          {line(y, 34 - i * 6, 82)}
          {line(y, 16, 176)}
          <rect x="216" y={y} width="14" height="3" rx="1.5" fill={i === 1 ? "var(--theme-gold)" : "var(--chart-you)"} />
        </g>
      ))}
    </svg>
  );
}

export function ThemeToggle() {
  const { setTheme } = useTheme();
  const group = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<AppearanceMode | null>(null);
  const [daylight, setDaylight] = useState<CSSProperties>({});

  useEffect(() => {
    setMode(readStoredAppearanceMode());
    setDaylight(daylightTokens());
  }, []);

  function applyMode(nextMode: AppearanceMode) {
    setMode(nextMode);
    writeAppearanceMode(nextMode);
    setTheme(nextMode === "auto" ? resolveAppearanceTheme("auto") : nextMode);
  }

  return (
    <div ref={group} role="group" aria-label="Appearance" className="relative grid grid-cols-3 items-start gap-3 sm:gap-5">
      <Marker container={group} value={mode} className="rounded-[14px] border-2 border-primary" />
      {OPTIONS.map(({ value, label, note }) => {
        const active = mode === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => applyMode(value)}
            aria-pressed={active}
            className="group rounded-[14px] text-left"
          >
            <span data-marked={active ? "" : undefined} className="block p-1">
              <span className="relative block aspect-[4/5] overflow-hidden rounded-[10px] border bg-muted border-border-strong group-hover:border-subtle sm:aspect-[8/5]">
                {mode ? (
                  <>
                    {value !== "dark" ? (
                      <span className="absolute inset-0" style={daylight}>
                        <MiniApp />
                      </span>
                    ) : null}
                    {value !== "light" ? (
                      <span className="dark absolute inset-0" style={value === "auto" ? { clipPath: "polygon(62% 0, 100% 0, 100% 100%, 38% 100%)" } : undefined}>
                        <MiniApp />
                      </span>
                    ) : null}
                  </>
                ) : null}
              </span>
            </span>
            <span className={cn("mt-2 block px-1 text-[15px]", active ? "font-medium text-foreground" : "text-subtle group-hover:text-foreground")}>{label}</span>
            <span className="block px-1 text-xs text-subtle">{note}</span>
          </button>
        );
      })}
    </div>
  );
}
