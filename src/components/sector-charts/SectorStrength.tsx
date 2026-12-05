import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, ChevronUp, LoaderCircle, TriangleAlert } from "lucide-react";
import { Field, Segmented } from "@/components/controls";
import { ROTATION_NOTE, RotationChart } from "@/components/sector-charts/SectorRotation";
import { short } from "@/components/sector-charts/stage-display";
import { loadIndexRotation, type SectorRotation, type SectorStrength } from "@/lib/sector-charts/sector.functions";
import { firstPoint, rotation } from "@/lib/sector-charts/rotation";
import type { DataSource } from "@/lib/sector-charts/types";
import { cn } from "@/lib/utils";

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

export type RotationPrefs = { trail: number; vs: "all" | "index"; sectors: string[] | null; indices: string[] | null };
export const ROTATION_DEFAULTS: RotationPrefs = { trail: 8, vs: "all", sectors: null, indices: null };
const TRAILS = [4, 8, 12] as const, LARGEST = 12;
const lastUpTo = (weeks: string[], date: string | null) => { if (!date) return weeks.length - 1; let i = weeks.length - 1; while (i > 0 && weeks[i]! > date) i--; return i; };

/** Two rotation charts: your sectors (A), then the Nifty sector indices (B), on the same week. */
function Rotation({ data, index, source, prefs, onPrefs, onPick }: {
  data: SectorRotation; index: string; source: DataSource; prefs: RotationPrefs; onPrefs: (p: Partial<RotationPrefs>) => void; onPick: (s: string) => void;
}) {
  const runIdx = useServerFn(loadIndexRotation);
  const idx = useQuery({ queryKey: ["index-rotation", source], queryFn: () => runIdx({ data: { source } }), staleTime: 600_000, retry: 1 });
  const [date, setDate] = useState<string | null>(null); // week shown; null = the latest
  const benchA = useMemo(() => (prefs.vs === "all" ? data.all.map(v => v ?? 0) : data.bench), [data, prefs.vs]);
  const A = useMemo(() => data.rows.map(r => ({ name: r.name, note: `${r.stocks} stocks`, pts: rotation(r.line, benchA) })), [data, benchA]);
  const B = useMemo(() => (idx.data ? idx.data.rows.map(r => ({ name: r.name, pts: rotation(r.line, idx.data.bench) })) : []), [idx.data]);
  const largest = useMemo(() => [...data.rows].sort((a, b) => (b.stocks ?? 0) - (a.stocks ?? 0)).slice(0, LARGEST).map(r => r.name), [data]);
  const first = Math.max(0, Math.min(...A.map(s => firstPoint(s.pts)).filter(i => i >= 0))), endA = lastUpTo(data.weeks, date), weekShown = data.weeks[endA];
  const common = { trail: prefs.trail };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2 text-xs">
        <div><h3 className="text-sm font-semibold">Sector rotation</h3><span className="text-[11px] text-muted-foreground">your sectors on top, the Nifty sector indices below, same week</span></div>
        <Field label="Trail"><Segmented value={prefs.trail} options={TRAILS} label="Trail length in weeks" render={v => `${v} weeks`} onChange={v => onPrefs({ trail: v })} /></Field>
        <Field label={`Week ending ${weekShown ? short(weekShown) : ""}${date ? "" : " (latest)"}`}>
          <span className="flex h-8 items-center gap-2">
            <input type="range" min={first} max={data.weeks.length - 1} value={endA} aria-label="Week shown" className="w-48 accent-primary sm:w-64"
              onChange={e => { const i = Number(e.target.value); setDate(i >= data.weeks.length - 1 ? null : data.weeks[i]!); }} />
            {date && <button type="button" onClick={() => setDate(null)} className="rounded-md border border-border px-2 py-0.5 hover:bg-accent">Latest</button>}
          </span>
        </Field>
      </div>
      <RotationChart {...common} title="Your sectors" noun="sectors" series={A} weeks={data.weeks} end={endA} bench={prefs.vs === "all" ? "all stocks" : index}
        shown={prefs.sectors ?? largest} onShow={names => onPrefs({ sectors: names })} onPick={onPick}
        presets={[{ label: `${LARGEST} largest`, names: largest }, { label: "All", names: A.map(s => s.name) }, { label: "None", names: [] }]}
        controls={<Segmented value={prefs.vs} options={["all", "index"] as const} label="Compare your sectors with" onChange={v => onPrefs({ vs: v })}
          render={v => (v === "all" ? "vs all stocks" : `vs ${index}`)} title={v => (v === "all" ? "The same equal-weight average over every stock: shows which sectors lead the rest of your list" : `The ${index} index, which large companies dominate`)} />}
        footer={<span className="text-muted-foreground">sectors with 5+ stocks, without SME stocks · click a trail to open its charts</span>} />
      {idx.data ? (
        <RotationChart {...common} title="Nifty sector indices" noun="indices" series={B} weeks={idx.data.weeks} end={lastUpTo(idx.data.weeks, weekShown ?? null)} bench="Nifty 500"
          shown={prefs.indices ?? B.map(s => s.name)} onShow={names => onPrefs({ indices: names })}
          presets={[{ label: "All", names: B.map(s => s.name) }, { label: "None", names: [] }]}
          controls={<span className="text-muted-foreground">vs Nifty 500</span>}
          footer={idx.data.missing.length > 0 && <span className="text-muted-foreground" title={idx.data.missing.join(", ")}>{source === "yahoo" ? "Yahoo has" : "Zerodha has"} no price history for {idx.data.missing.length} more: {idx.data.missing.map(n => n.replace("Nifty ", "")).join(", ")}</span>} />
      ) : (
        <div className="rounded-lg border border-border px-3 py-10 text-center text-xs text-muted-foreground">
          {idx.error ? <span className="text-failed">{idx.error.message}</span> : <span className="inline-flex items-center gap-1"><LoaderCircle size={12} className="animate-spin" />Loading the Nifty sector indices…</span>}
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-muted-foreground">{ROTATION_NOTE}</p>
    </div>
  );
}

/** "Sector strength": gaining vs weakening lists and the sector rotation charts. */
export function SectorStrengthSection({ data, state, error, open, onToggle, onPick, source, rotationPrefs, onRotationPrefs }: {
  data: { sectors: SectorStrength[]; rotation: SectorRotation; index: string; asOf: string | null } | null; state: "loading" | "ready" | "error"; error?: string | undefined;
  open: boolean; onToggle: () => void; onPick: (sector: string) => void;
  source: DataSource; rotationPrefs: RotationPrefs; onRotationPrefs: (p: Partial<RotationPrefs>) => void;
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
          {data && <Rotation data={data.rotation} index={index} source={source} prefs={rotationPrefs} onPrefs={onRotationPrefs} onPick={onPick} />}
        </div>
      )}
    </section>
  );
}

