import { useMemo, useState } from "react";
import { Command } from "cmdk";
import { Search, X } from "lucide-react";
import type { SectorGroup } from "@/lib/stock-list";

type Hit = { symbol: string; name: string; sector: string };
const MAX_RESULTS = 30;

/** Rank: exact symbol, symbol prefix, name word prefix, symbol contains, name contains. */
function rank(h: Hit, q: string) {
  const sym = h.symbol.toUpperCase(), name = h.name.toUpperCase();
  if (sym === q) return 0;
  if (sym.startsWith(q)) return 1;
  if (name.startsWith(q) || name.includes(` ${q}`)) return 2;
  if (sym.includes(q)) return 3;
  if (name.includes(q)) return 4;
  return -1;
}

/**
 * Search box for stocks across every sector. Picking one calls `onPick`; the
 * page then jumps to that stock's sector. Press "/" anywhere to focus it.
 */
export function StockSearch({ sectors, onPick }: { sectors: SectorGroup[]; onPick: (symbol: string, sector: string) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const all = useMemo(() => sectors.flatMap(g => g.stocks.map(s => ({ ...s, sector: g.sector }))), [sectors]);
  const hits = useMemo(() => {
    const query = q.trim().toUpperCase();
    if (!query) return [];
    return all
      .map(h => ({ h, r: rank(h, query) }))
      .filter(x => x.r >= 0)
      .sort((a, b) => a.r - b.r || a.h.symbol.localeCompare(b.h.symbol))
      .slice(0, MAX_RESULTS)
      .map(x => x.h);
  }, [all, q]);
  const pick = (h: Hit) => { onPick(h.symbol, h.sector); setQ(""); setOpen(false); (document.activeElement as HTMLElement | null)?.blur(); };

  return (
    <div className="flex w-full min-w-0 flex-col gap-1 lg:w-[300px] xl:w-[340px]">
      <span className="text-[11px] font-medium text-muted-foreground">Find a stock <span className="font-normal">· all sectors</span></span>
      <Command shouldFilter={false} loop className="relative" onKeyDown={e => { if (e.key === "Escape") { setOpen(false); (e.target as HTMLElement).blur(); } }}>
        <div className="flex h-9 items-center gap-2 rounded-md border border-input bg-card px-3 focus-within:border-primary focus-within:ring-2 focus-within:ring-ring/40">
          <Search size={14} className="shrink-0 text-muted-foreground" />
          <Command.Input id="stock-search" value={q} onValueChange={v => { setQ(v); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
            placeholder="Symbol or company name" aria-label="Search stocks in all sectors"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
          {q ? <button type="button" aria-label="Clear search" onMouseDown={e => e.preventDefault()} onClick={() => setQ("")} className="text-muted-foreground hover:text-foreground"><X size={14} /></button>
            : <kbd className="hidden rounded border border-border px-1.5 font-mono text-[10px] text-muted-foreground sm:inline">/</kbd>}
        </div>
        {open && q.trim() && (
          // Keep focus in the input while clicking a result.
          <Command.List onMouseDown={e => e.preventDefault()}
            className="absolute left-0 right-0 top-full z-50 mt-1 max-h-[360px] overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-lg">
            <Command.Empty className="px-3 py-6 text-center text-xs text-muted-foreground">No stock matches “{q.trim()}”.</Command.Empty>
            {hits.map(h => (
              <Command.Item key={h.symbol} value={h.symbol} onSelect={() => pick(h)}
                className="flex cursor-pointer items-center gap-3 rounded px-2 py-1.5 text-xs data-[selected=true]:bg-accent">
                <b className="w-24 shrink-0 truncate font-mono">{h.symbol}</b>
                <span className="min-w-0 flex-1 truncate">{h.name}</span>
                <span className="max-w-[120px] shrink-0 truncate text-[10px] text-muted-foreground">{h.sector}</span>
              </Command.Item>
            ))}
          </Command.List>
        )}
      </Command>
    </div>
  );
}
