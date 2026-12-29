import { ChartPie, Eye, FlaskConical, Newspaper, AlignLeft, type LucideIcon } from "lucide-react";

export const NAV_ITEMS: { href: string; label: string; icon: LucideIcon; also?: string[] }[] = [
  { href: "/dashboard", label: "Dashboard", icon: AlignLeft },
  { href: "/portfolio", label: "Portfolio", icon: ChartPie, also: ["/csv-help"] },
  { href: "/watchlist", label: "Watchlist", icon: Eye },
  { href: "/news", label: "News", icon: Newspaper },
  { href: "/simulation", label: "Lab", icon: FlaskConical, also: ["/optimization"] },
];
