import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Activity, BarChart3, BoxSelect, Check, ChevronDown, Crosshair, Flag, Layers, LayoutList, Mountain, Star, Table2, TrendingDown, TrendingUp, Zap, type LucideIcon } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { CoilMark } from "@/components/CoilMark";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ScreenerSync } from "@/components/ScreenerSync";
import { marketPhase } from "@/lib/display";
import { loadIndexBias } from "@/lib/index-bias/bias.functions";
import type { IndexBiasSet } from "@/lib/index-bias/bias.functions";
import type { BiasResult } from "@/lib/index-bias/ema";
import { cn } from "@/lib/utils";

type Page = "/sector-charts" | "/sector-overview" | "/leadership-board" | "/near-highs" | "/market-breadth" | "/base-scanner" | "/intraday" | "/volume-spikes" | "/vcp" | "/bases" | "/cheat-entry" | "/stage2";
const PAGES: Array<{ to: Page; label: string; short: string; icon: LucideIcon }> = [
  { to: "/sector-charts", label: "Sector charts", short: "Charts", icon: LayoutList },
  { to: "/sector-overview", label: "Sector overview", short: "Overview", icon: Table2 },
  { to: "/leadership-board", label: "Leadership board", short: "Leaders", icon: Star },
  { to: "/near-highs", label: "Near 52W high", short: "52W high", icon: TrendingUp },
  { to: "/market-breadth", label: "Market breadth", short: "Breadth", icon: Activity },
  { to: "/base-scanner", label: "Base scanner", short: "Bases", icon: Crosshair },
  { to: "/intraday", label: "Intraday", short: "Intraday", icon: Zap },
  { to: "/volume-spikes", label: "Volume spikes", short: "Volume", icon: BarChart3 },
  { to: "/vcp", label: "VCP", short: "VCP", icon: Layers },
  { to: "/bases", label: "Base breakouts", short: "Breakouts", icon: BoxSelect },
  { to: "/cheat-entry", label: "Cheat entry", short: "Cheat", icon: Flag },
  { to: "/stage2", label: "Stage 2", short: "Stage 2", icon: Mountain },
];

/** NSE session status; re-checked every minute so it flips at 9:15 and 15:30. */
function MarketStatus() {
  const [phase, setPhase] = useState<ReturnType<typeof marketPhase> | null>(null);
  useEffect(() => {
    setPhase(marketPhase());
    const t = setInterval(() => setPhase(marketPhase()), 60_000);
    return () => clearInterval(t);
  }, []);
  if (!phase) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title={phase.label}>
      <i className={cn("size-2 rounded-full", phase.open ? "bg-positive" : "bg-watch")} />
      <span className="hidden sm:inline">{phase.open ? "Market open" : phase.label.replace(" (weekend)", "")}</span>
    </span>
  );
}

/** NIFTY 500 EMA 10 vs EMA 21 on three charts, 1-min, 5-min and daily: above = longs favoured, below = shorts. Re-checked every minute. */
function IndexBias() {
  const load = useServerFn(loadIndexBias);
  const [b, setB] = useState<IndexBiasSet | null>(null);
  useEffect(() => {
    let live = true;
    const get = () => load().then(r => { if (live) setB(r); }).catch(() => {});
    void get();
    const t = setInterval(get, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [load]);
  if (!b) return null;
  return <>
    {b.m1 && <BiasBadge b={b.m1} label="1-min" short="1m" chart="1-min" daily={false} />}
    {b.m5 && <BiasBadge b={b.m5} label="5-min" short="5m" chart="5-min" daily={false} />}
    {b.daily && <BiasBadge b={b.daily} label="Daily" short="1D" chart="daily" daily />}
  </>;
}

function BiasBadge({ b, label, short, chart, daily }: { b: BiasResult; label: string; short: string; chart: string; daily: boolean }) {
  const long = b.bias === "long", Icon = long ? TrendingUp : TrendingDown, n = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const day = b.at.slice(0, 10), since = b.since && (daily ? b.since.slice(0, 10) : b.since.slice(0, 10) === day ? b.since.slice(11) : b.since);
  const tip = `${label}: ${long ? "longs" : "shorts"} favoured. NIFTY 500, ${chart}: EMA 10 ${n(b.ema10)} ${long ? ">" : "<"} EMA 21 ${n(b.ema21)} · last ${n(b.close)} ${daily ? `on ${day}` : `at ${b.at.slice(11)} on ${day}`}${since ? ` · since ${since}` : ""}`;
  return (
    <span title={tip} aria-label={tip}
      className={cn("flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium", long ? "bg-positive/10 text-positive" : "bg-failed/10 text-failed")}>
      <span className="text-[10px] font-normal opacity-80"><span className="xl:hidden">{short}</span><span className="hidden xl:inline">{label}</span></span>
      <Icon size={13} /><span className="hidden sm:inline">{long ? "Longs" : "Shorts"}</span>
    </span>
  );
}

/** All pages in one dropdown: the button shows the page you are on. */
function PageMenu({ page }: { page: Page }) {
  const current = PAGES.find(p => p.to === page) ?? PAGES[0]!, CurrentIcon = current.icon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="ml-1 flex h-9 min-w-0 items-center gap-2 rounded-md border border-border bg-card px-3 text-[13px] font-medium shadow-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent xl:ml-4" aria-label={`Page: ${current.label}. Open the page menu`}>
        <CurrentIcon size={15} className="shrink-0 text-primary" />
        <span className="truncate">{current.label}</span>
        <ChevronDown size={14} className="shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-56">
        {PAGES.map(p => {
          const on = p.to === page, Icon = p.icon;
          return (
            <DropdownMenuItem key={p.to} asChild>
              <Link to={p.to} aria-current={on ? "page" : undefined} className={cn("flex cursor-pointer items-center gap-2.5 text-[13px]", on && "font-medium text-primary")}>
                <Icon size={15} className={on ? "text-primary" : "text-muted-foreground"} />
                <span className="flex-1">{p.label}</span>
                {on && <Check size={14} />}
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Header on every page: brand, page tabs, market status, Screener sync and theme.
 * `extra`: page-specific status shown on wide screens (e.g. the index change).
 */
export function AppHeader({ page, extra }: { page: Page; extra?: ReactNode }) {
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-3 px-3 md:px-6">
          <Link to="/sector-charts" className="flex shrink-0 items-center gap-2.5" aria-label="Coil home">
            <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground"><CoilMark size={19} /></span>
            <b className="hidden text-sm font-semibold sm:inline">Coil</b>
          </Link>
          <PageMenu page={page} />
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            {extra && <span className="hidden items-center gap-1.5 text-xs text-muted-foreground 2xl:flex">{extra}</span>}
            <IndexBias />
            <MarketStatus />
            <ScreenerSync />
            <ThemeToggle />
          </div>
        </div>
      </header>
    </>
  );
}

/** Main content column, as wide as the header. */
export function AppMain({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <main className={cn("mx-auto max-w-[1600px] space-y-3 px-3 pb-6 pt-4 md:px-6 md:pt-5", className)}>
      <h1 className="sr-only">{title}</h1>
      {children}
    </main>
  );
}

/** Data source and disclaimer line at the bottom of a page. */
export function AppFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="mx-auto max-w-[1600px] border-t border-border px-3 py-4 text-[11px] leading-relaxed text-muted-foreground md:px-6">
      {children}
    </footer>
  );
}
