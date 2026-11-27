import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { MarketState, Setup, StockSummary } from "@/lib/intraday/types";
import { fmt, sectorRows, type Period } from "@/lib/sectors";

// A diverging bar: gains grow right of the centre line, losses grow left.
function Bar({ value, max, marker }: { value: number; max: number; marker?: number | null }) {
  const w = max > 0 ? Math.min(50, (Math.abs(value) / max) * 50) : 0;
  const m = marker != null && max > 0 ? 50 + Math.max(-50, Math.min(50, (marker / max) * 50)) : null;
  return (
    <span className="relative block h-3">
      <span className="absolute inset-y-[-4px] left-1/2 border-l border-border" />
      <span className={`absolute top-0 h-3 rounded-sm ${value >= 0 ? "left-1/2 bg-positive" : "right-1/2 bg-failed"}`} style={{ width: `${w}%` }} />
      {m != null && <span className="absolute inset-y-[-4px] border-l border-dashed border-foreground/60" style={{ left: `${m}%` }} />}
    </span>
  );
}

export function Sectors({ stocks, setups, market, onPick }: { stocks: StockSummary[]; setups: Setup[]; market: MarketState[]; onPick: (sector: string) => void }) {
  const [period, setPeriod] = useState<Period>("today");
  const [allSectors, setAllSectors] = useState(false);
  const rows = useMemo(() => sectorRows(stocks, setups, period).filter(r => allSectors || r.stocks >= 3), [stocks, setups, period, allSectors]);
  const nifty = market.find(m => m.symbol === "^NSEI");
  const niftyValue = nifty ? (period === "today" ? nifty.changePct : nifty.hourChangePct) : null;
  const max = Math.max(0.01, ...rows.map(r => Math.abs(r.avg)), Math.abs(niftyValue ?? 0));
  const up = rows.filter(r => r.avg > 0).length, beat = niftyValue == null ? null : rows.filter(r => r.avg > niftyValue).length;
  const label = period === "today" ? "vs previous close" : "over the last hour";

  return (
    <div className="space-y-4">
      <section className="workspace">
        <div className="workspace-head">
          <div>
            <h2>Sector performance</h2>
            <p>
              Average % change of each sector's stocks {label}, best at the top. {rows.length} sectors shown: {up} up, {rows.length - up} down
              {beat != null && niftyValue != null ? `; ${beat} beating Nifty 50 (${fmt(niftyValue)})` : ""}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1" role="group" aria-label="Period">
              <Button size="sm" variant={period === "today" ? "active" : "ghost"} aria-pressed={period === "today"} onClick={() => setPeriod("today")}>Today</Button>
              <Button size="sm" variant={period === "hour" ? "active" : "ghost"} aria-pressed={period === "hour"} onClick={() => setPeriod("hour")}>Last hour</Button>
            </div>
            <label className="flex items-center gap-1 text-xs text-muted-foreground">
              <input type="checkbox" checked={allSectors} onChange={e => setAllSectors(e.target.checked)} /> Include sectors with 1–2 stocks
            </label>
          </div>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        {/* A: ranked bars */}
        <section className="info-panel">
          <div className="panel-heading">
            <h3>A · Ranked by average change</h3>
            <span className="text-[10px] text-muted-foreground">Dashed line: Nifty 50</span>
          </div>
          <div className="p-3">
            {rows.map(r => (
              <div key={r.sector} className="grid h-[22px] grid-cols-[minmax(0,11rem)_minmax(0,1fr)_4rem] items-center gap-2" title={`${r.sector}: ${r.stocks} stocks, ${fmt(r.avg)}`}>
                <span className="truncate text-[11px]">{r.sector} <span className="text-muted-foreground">{r.stocks}</span></span>
                <Bar value={r.avg} max={max} marker={niftyValue} />
                <span className={`text-right font-mono text-[11px] ${r.avg >= 0 ? "text-positive" : "text-failed"}`}>{fmt(r.avg)}</span>
              </div>
            ))}
            {rows.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">No sector data for this session.</p>}
          </div>
        </section>

        {/* B: ranked bars with breadth and setups */}
        <section className="info-panel">
          <div className="panel-heading">
            <h3>B · Breadth and setups</h3>
            <span className="flex items-center gap-1 text-[10px] text-muted-foreground"><ListFilter size={12} /> Tap a sector to see its setups</span>
          </div>
          <div className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_3.5rem_4rem_2.5rem] gap-2 border-b border-border px-3 py-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">
            <span>Sector</span><span className="text-center">Avg. change</span><span className="text-right">%</span><span className="text-center">Up / down</span><span className="text-right">Setups</span>
          </div>
          <div className="p-1.5">
            {rows.map(r => {
              const total = r.up + r.down, upShare = total ? (r.up / total) * 100 : 50;
              return (
                <button key={r.sector} type="button" onClick={() => onPick(r.sector)}
                  className="grid h-[24px] w-full grid-cols-[minmax(0,9rem)_minmax(0,1fr)_3.5rem_4rem_2.5rem] items-center gap-2 rounded px-1.5 text-left hover:bg-muted"
                  title={`${r.sector}: ${r.up} up, ${r.down} down · best ${r.best}, worst ${r.worst}`}>
                  <span className="truncate text-[11px]">{r.sector}</span>
                  <Bar value={r.avg} max={max} />
                  <span className={`text-right font-mono text-[11px] ${r.avg >= 0 ? "text-positive" : "text-failed"}`}>{r.avg > 0 ? "+" : ""}{r.avg.toFixed(2)}</span>
                  <span className="flex items-center gap-1">
                    <span className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-failed"><span className="bg-positive" style={{ width: `${upShare}%` }} /></span>
                    <span className="w-7 text-right font-mono text-[10px] text-muted-foreground">{r.up}/{r.down}</span>
                  </span>
                  <span className="text-right">
                    {r.setups > 0 ? <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] text-primary">{r.setups}</span> : <span className="text-[10px] text-muted-foreground">–</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between border-t border-border px-3 py-2 text-[10px] text-muted-foreground">
            <span className="flex items-center gap-2"><span className="flex items-center gap-1"><ArrowUpRight size={11} className="text-positive" />stocks up</span><span className="flex items-center gap-1"><ArrowDownRight size={11} className="text-failed" />stocks down</span></span>
            <span>Setups = forming + breakouts this session</span>
          </div>
        </section>
      </div>
    </div>
  );
}
