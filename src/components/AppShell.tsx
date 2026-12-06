import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Activity, BoxSelect, Boxes, Crosshair, Flag, Layers, LayoutList, Star, Table2, TrendingUp, Zap, type LucideIcon } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ScreenerSync } from "@/components/ScreenerSync";
import { marketPhase } from "@/lib/display";
import { cn } from "@/lib/utils";

type Page = "/sector-charts" | "/sector-overview" | "/leadership-board" | "/near-highs" | "/market-breadth" | "/base-scanner" | "/intraday" | "/vcp" | "/bases" | "/cheat-entry";
const PAGES: Array<{ to: Page; label: string; short: string; icon: LucideIcon }> = [
  { to: "/sector-charts", label: "Sector charts", short: "Charts", icon: LayoutList },
  { to: "/sector-overview", label: "Sector overview", short: "Overview", icon: Table2 },
  { to: "/leadership-board", label: "Leadership board", short: "Leaders", icon: Star },
  { to: "/near-highs", label: "Near 52W high", short: "52W high", icon: TrendingUp },
  { to: "/market-breadth", label: "Market breadth", short: "Breadth", icon: Activity },
  { to: "/base-scanner", label: "Base scanner", short: "Bases", icon: Crosshair },
  { to: "/intraday", label: "Intraday", short: "Intraday", icon: Zap },
  { to: "/vcp", label: "VCP", short: "VCP", icon: Layers },
  { to: "/bases", label: "Base breakouts", short: "Breakouts", icon: BoxSelect },
  { to: "/cheat-entry", label: "Cheat entry", short: "Cheat", icon: Flag },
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

/**
 * Header on every page: brand, page tabs, market status, Screener sync and theme.
 * Below md the tabs move to a bar fixed at the bottom of the screen.
 * `extra`: page-specific status shown on wide screens (e.g. the index change).
 */
export function AppHeader({ page, extra }: { page: Page; extra?: ReactNode }) {
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-3 px-3 md:px-6">
          <Link to="/sector-charts" className="flex shrink-0 items-center gap-2.5" aria-label="NSE Sector Charts home">
            <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground"><Boxes size={17} /></span>
            <b className="text-sm font-semibold md:hidden xl:inline">NSE Sector Charts</b>
          </Link>
          <nav aria-label="Pages" className="ml-2 hidden h-full items-stretch md:flex xl:ml-6">
            {PAGES.map(p => {
              const on = p.to === page, Icon = p.icon;
              return (
                <Link key={p.to} to={p.to} aria-current={on ? "page" : undefined} title={p.label}
                  className={cn("relative flex items-center gap-1.5 px-2 text-[13px] font-medium transition-colors lg:px-3",
                    on ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
                  <Icon size={14} className={cn("hidden lg:block", on && "text-primary")} />
                  <span className={cn("whitespace-nowrap", !extra && "min-[1600px]:hidden")}>{p.short}</span>{!extra && <span className="hidden whitespace-nowrap min-[1600px]:inline">{p.label}</span>}
                  {on && <i className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            {extra && <span className="hidden items-center gap-1.5 text-xs text-muted-foreground 2xl:flex">{extra}</span>}
            <MarketStatus />
            <ScreenerSync />
            <ThemeToggle />
          </div>
        </div>
      </header>
      <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {PAGES.map(p => {
          const on = p.to === page, Icon = p.icon;
          return (
            <Link key={p.to} to={p.to} aria-current={on ? "page" : undefined}
              className={cn("flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium", on ? "text-primary" : "text-muted-foreground")}>
              <Icon size={18} /><span className="truncate">{p.short}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}

/** Main content column, as wide as the header. (Room for the mobile tab bar: body padding in styles.css.) */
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
