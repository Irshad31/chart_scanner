import { ChevronDown, ChevronUp, LoaderCircle, TriangleAlert } from "lucide-react";
import type { SectorStrength } from "@/lib/sector-charts/sector.functions";
import { cn } from "@/lib/utils";

const ZONE_COLOR: Record<SectorStrength["zone"], string> = { Leading: "#16a34a", Weakening: "#d97706", Lagging: "#dc2626", Improving: "#2563eb" };
const ZONE_TEXT: Record<SectorStrength["zone"], string> = { Leading: "text-positive", Weakening: "text-watch", Lagging: "text-failed", Improving: "text-[#2563eb]" };
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const LIST_ROWS = 12;

/** Sector ÷ index over 3 months, last month shaded. */
function Spark({ line, up }: { line: number[]; up: boolean }) {
  const w = 110, h = 26, lo = Math.min(...line), hi = Math.max(...line), y = (v: number) => h - 2 - ((v - lo) / (hi - lo || 1)) * (h - 4);
  const x21 = ((line.length - 22) / (line.length - 1)) * w;
  return (
    <svg width={w} height={h} aria-hidden className="shrink-0">
      <rect x={x21} y={0} width={w - x21} height={h} fill={up ? "#16a34a" : "#dc2626"} fillOpacity={0.08} />
      <path d={line.map((v, i) => `${i ? "L" : "M"}${((i / (line.length - 1)) * w).toFixed(1)} ${y(v).toFixed(1)}`).join("")} fill="none" stroke={up ? "#16a34a" : "#dc2626"} strokeWidth={1.6} />
    </svg>
  );
}

function List({ title, sub, rows, up, index, onPick }: { title: string; sub: string; rows: SectorStrength[]; up: boolean; index: string; onPick: (s: string) => void }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border">
      <div className={cn("flex items-baseline gap-2 border-b border-border bg-muted/50 px-3 py-2 text-sm font-semibold", up ? "text-positive" : "text-failed")}>
        {up ? "▲" : "▼"} {title} <span className="text-[11px] font-normal text-muted-foreground">{sub}</span>
      </div>
      <div className="thin-scrollbar overflow-x-auto">
      <table className="w-full min-w-[520px] text-xs">
        <thead className="text-left text-[11px] text-muted-foreground">
          <tr className="border-b border-border">
            <th className="px-3 py-1.5 font-medium">Sector</th><th className="px-2 py-1.5 font-medium">vs {index} · 3M</th>
            <th className="px-2 py-1.5 text-right font-medium" title="Change of the sector vs index line over the last month">Momentum 1M</th>
            <th className="px-2 py-1.5 text-right font-medium" title="Change of the sector vs index line over 3 months">Strength 3M</th>
            <th className="px-3 py-1.5 text-right font-medium" title="Rank by 3-month strength a month ago → now">Rank</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, LIST_ROWS).map(r => { const mv = r.rankAgo - r.rank; return (
            <tr key={r.sector} onClick={() => onPick(r.sector)} className="cursor-pointer border-b border-border/60 hover:bg-accent/60" title={`Open ${r.sector} in Sector charts`}>
              <td className="px-3 py-1 font-sans"><b className="block max-w-[210px] truncate font-medium">{r.sector}</b><span className="whitespace-nowrap text-[10px] text-muted-foreground">{r.stocks} stocks · <span className={ZONE_TEXT[r.zone]}>{r.zone}</span></span></td>
              <td className="px-2 py-1"><Spark line={r.line} up={up} /></td>
              <td className={cn("px-2 py-1 text-right font-mono font-bold", up ? "text-positive" : "text-failed")}>{up ? "▲" : "▼"} {pct(r.momentum)}</td>
              <td className={cn("px-2 py-1 text-right font-mono", r.strength >= 0 ? "text-positive" : "text-failed")}>{pct(r.strength)}</td>
              <td className="whitespace-nowrap px-3 py-1 text-right font-mono">#{r.rankAgo} → <b>#{r.rank}</b> <span className={mv > 0 ? "text-positive" : mv < 0 ? "text-failed" : "text-muted-foreground"}>{mv > 0 ? `↑${mv}` : mv < 0 ? `↓${-mv}` : "="}</span></td>
            </tr>
          ); })}
          {!rows.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">None right now</td></tr>}
        </tbody>
      </table>
      </div>
    </div>
  );
}

/** Strength (3M) vs momentum (1M) map; labels placed greedily so they never overlap. */
function SectorMap({ sectors, index, onPick }: { sectors: SectorStrength[]; index: string; onPick: (s: string) => void }) {
  const pts = sectors.filter(s => s.stocks >= 5);
  if (!pts.length) return null;
  const W = 1200, H = 520, pad = 46;
  const xm = Math.max(1, ...pts.map(p => Math.abs(p.strength))) * 1.12, ym = Math.max(1, ...pts.map(p => Math.abs(p.momentum))) * 1.15;
  const X = (v: number) => pad + ((v + xm) / (2 * xm)) * (W - 2 * pad), Y = (v: number) => H - pad - ((v + ym) / (2 * ym)) * (H - 2 * pad);
  // label the biggest movers and extremes first; skip a label if it would overlap one already placed
  const priority = [...pts].sort((a, b) => Math.abs(b.momentum) + Math.abs(b.strength) / 2 - (Math.abs(a.momentum) + Math.abs(a.strength) / 2));
  const boxes: Array<[number, number, number, number]> = [], labels = new Map<string, { x: number; y: number; anchor: "start" | "end" }>();
  for (const p of priority.slice(0, 22)) {
    const name = p.sector.length > 24 ? `${p.sector.slice(0, 23)}…` : p.sector, w = name.length * 5.6, cx = X(p.strength), cy = Y(p.momentum);
    const anchor = cx + 8 + w > W - pad ? "end" : "start", x0 = anchor === "start" ? cx + 7 : cx - 7 - w;
    const box: [number, number, number, number] = [x0, cy - 8, x0 + w, cy + 4];
    if (boxes.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    boxes.push(box); labels.set(p.sector, { x: anchor === "start" ? cx + 7 : cx - 7, y: cy + 3, anchor });
  }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Sector strength map">
      <rect x={X(0)} y={pad} width={W - pad - X(0)} height={Y(0) - pad} fill="#16a34a" fillOpacity={0.06} />
      <rect x={X(0)} y={Y(0)} width={W - pad - X(0)} height={H - pad - Y(0)} fill="#d97706" fillOpacity={0.07} />
      <rect x={pad} y={Y(0)} width={X(0) - pad} height={H - pad - Y(0)} fill="#dc2626" fillOpacity={0.06} />
      <rect x={pad} y={pad} width={X(0) - pad} height={Y(0) - pad} fill="#2563eb" fillOpacity={0.06} />
      <line x1={pad} x2={W - pad} y1={Y(0)} y2={Y(0)} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
      <line x1={X(0)} x2={X(0)} y1={pad} y2={H - pad} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
      <text x={W - pad - 6} y={pad + 16} textAnchor="end" fontSize={12} fontWeight={700} fill="#16a34a">LEADING · strong &amp; getting stronger</text>
      <text x={W - pad - 6} y={H - pad - 8} textAnchor="end" fontSize={12} fontWeight={700} fill="#d97706">WEAKENING · strong but fading</text>
      <text x={pad + 6} y={H - pad - 8} fontSize={12} fontWeight={700} fill="#dc2626">LAGGING · weak &amp; getting weaker</text>
      <text x={pad + 6} y={pad + 16} fontSize={12} fontWeight={700} fill="#2563eb">IMPROVING · weak but gaining</text>
      <text x={W / 2} y={H - 10} textAnchor="middle" fontSize={11} fill="var(--muted-foreground)">Strength: vs {index} over 3 months →</text>
      <text x={14} y={H / 2} textAnchor="middle" fontSize={11} fill="var(--muted-foreground)" transform={`rotate(-90 14 ${H / 2})`}>Momentum: last month →</text>
      {pts.map(p => (
        <g key={p.sector} onClick={() => onPick(p.sector)} className="cursor-pointer">
          <title>{`${p.sector} · ${p.stocks} stocks · ${p.zone}\nStrength 3M ${pct(p.strength)} · Momentum 1M ${pct(p.momentum)} · rank #${p.rankAgo} → #${p.rank}`}</title>
          <circle cx={X(p.strength)} cy={Y(p.momentum)} r={3 + Math.sqrt(p.stocks)} fill={ZONE_COLOR[p.zone]} fillOpacity={0.75} />
          {labels.has(p.sector) && <text x={labels.get(p.sector)!.x} y={labels.get(p.sector)!.y} textAnchor={labels.get(p.sector)!.anchor} fontSize={10.5} fill="var(--foreground)">{p.sector.length > 24 ? `${p.sector.slice(0, 23)}…` : p.sector}</text>}
        </g>
      ))}
    </svg>
  );
}

/** "Sector strength": gaining vs weakening lists and the strength/momentum map. */
export function SectorStrengthSection({ data, state, error, open, onToggle, onPick }: {
  data: { sectors: SectorStrength[]; index: string; asOf: string | null } | null; state: "loading" | "ready" | "error"; error?: string | undefined;
  open: boolean; onToggle: () => void; onPick: (sector: string) => void;
}) {
  const sectors = data?.sectors ?? [], index = data?.index ?? "Nifty 500";
  const gaining = sectors.filter(s => s.momentum > 0).sort((a, b) => b.momentum - a.momentum);
  const weakening = sectors.filter(s => s.momentum < 0).sort((a, b) => a.momentum - b.momentum);
  const count = (z: SectorStrength["zone"]) => sectors.filter(s => s.zone === z).length;
  return (
    <section aria-label="Sector strength" className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-xs">
        <h2 className="text-sm font-semibold">Sector strength</h2>
        {state === "loading" && <span className="flex items-center gap-1 text-muted-foreground"><LoaderCircle size={12} className="animate-spin" />Working out each sector vs {index}…</span>}
        {state === "error" && <span className="flex items-center gap-1 text-failed"><TriangleAlert size={12} />{error}</span>}
        {state === "ready" && <>
          {(["Leading", "Improving", "Weakening", "Lagging"] as const).map(z => <span key={z} className={ZONE_TEXT[z]}>{z} <b className="font-mono text-sm">{count(z)}</b></span>)}
          <span className="hidden text-muted-foreground lg:inline">Momentum = last month, strength = 3 months, each sector's equal-weight index vs {index}{data?.asOf ? ` · to ${data.asOf}` : ""}</span>
        </>}
        <button type="button" onClick={onToggle} aria-expanded={open} className="ml-auto flex h-7 items-center gap-1 rounded-md px-2 font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
          {open ? <>Hide <ChevronUp size={14} /></> : <>Show <ChevronDown size={14} /></>}
        </button>
      </div>
      {open && state === "ready" && sectors.length > 0 && (
        <div className="space-y-3 border-t border-border p-3">
          <div className="grid gap-3 xl:grid-cols-2">
            <List title="Gaining strength" sub="rising vs the index over the last month" rows={gaining} up index={index} onPick={onPick} />
            <List title="Weakening" sub="falling vs the index over the last month" rows={weakening} up={false} index={index} onPick={onPick} />
          </div>
          <div className="overflow-hidden rounded-lg border border-border">
            <div className="border-b border-border bg-muted/50 px-3 py-2 text-sm font-semibold">Sector map <span className="block text-[11px] font-normal text-muted-foreground sm:inline">sectors with 5+ stocks · dot size = stocks · hover a dot for details, click to open</span></div>
            <div className="thin-scrollbar overflow-x-auto"><div className="min-w-[640px]"><SectorMap sectors={sectors} index={index} onPick={onPick} /></div></div>
          </div>
        </div>
      )}
    </section>
  );
}

