import { useState } from "react";
import { ChevronDown, ChevronUp, LoaderCircle, RotateCcw, Settings2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DEFAULT_LEADERSHIP_PARAMS, LEADERSHIP_PARTS, normalizeLeadershipParams, type Leadership, type LeadershipParams } from "@/lib/sector-charts/leadership";
import { cn } from "@/lib/utils";

const TIER_CLASS = { Strong: "bg-positive/10 text-positive border-positive/40", Average: "bg-watch/15 text-watch border-watch/50", Weak: "bg-failed/10 text-failed border-failed/40" } as const;
const TIER_TEXT = { Strong: "text-positive", Average: "text-watch", Weak: "text-failed" } as const;
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const pts = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));

/** "#1 · 96" coloured by tier. */
export function RankBadge({ lead, className }: { lead: Leadership | undefined; className?: string }) {
  if (!lead) return null;
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold", TIER_CLASS[lead.tier], className)}
      title={`Leadership rank #${lead.rank} in this sector, score ${lead.score}/100 (${lead.tier})`}>
      #{lead.rank} · {lead.score}
    </span>
  );
}

/** Stacked bar of the six parts. */
export function ScoreBar({ lead, width = 200 }: { lead: Pick<Leadership, "parts">; width?: number }) {
  return (
    <span className="inline-flex h-2.5 shrink-0 overflow-hidden rounded-sm bg-muted align-middle" style={{ width }} aria-hidden>
      {LEADERSHIP_PARTS.map(p => <i key={p.k} className="block h-full" style={{ width: (lead.parts[p.k] / 100) * width, background: p.color }} />)}
    </span>
  );
}

const partsText = (lead: Leadership, withLabels: boolean) =>
  LEADERSHIP_PARTS.filter(p => lead.max[p.k] > 0).map(p => `${withLabels ? `${p.short} ` : ""}${pts(lead.parts[p.k])}/${pts(lead.max[p.k])}`).join(" · ");

/** Grey strip on each card: the bar plus "RS 29/30 · Near high 12/15 · …"; reasons on hover. */
export function ScoreStrip({ lead }: { lead: Leadership | undefined }) {
  if (!lead) return null;
  const why = [...lead.good.map(g => `✓ ${g}`), ...lead.bad.map(b => `✗ ${b}`)].join("\n");
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded bg-muted/70 px-2 py-1 text-[10px] text-muted-foreground" title={why || undefined}>
      <ScoreBar lead={lead} width={140} />
      <span className="font-mono">{partsText(lead, true)}</span>
    </div>
  );
}

/** Summary line and ranking table for the sector (can be collapsed), with the Settings button. */
export function LeadershipPanel({ scores, state, error, indexName, open, onToggle, onPick, params, onParams }: {
  scores: Leadership[]; state: "loading" | "ready" | "error"; error?: string | undefined; indexName: string;
  open: boolean; onToggle: () => void; onPick: (symbol: string) => void;
  params: LeadershipParams; onParams: (p: LeadershipParams) => void;
}) {
  const [settings, setSettings] = useState(false);
  const top = scores[0], n = (t: Leadership["tier"]) => scores.filter(s => s.tier === t).length;
  const avg = scores.length ? Math.round(scores.reduce((a, s) => a + s.score, 0) / scores.length) : null;
  const custom = JSON.stringify(params) !== JSON.stringify(DEFAULT_LEADERSHIP_PARAMS);
  return (
    <section aria-label="Leadership ranking" className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-xs">
        <h2 className="text-sm font-semibold">Leadership ranking</h2>
        {state === "loading" && <span className="flex items-center gap-1 text-muted-foreground"><LoaderCircle size={12} className="animate-spin" />Scoring the sector on daily data…</span>}
        {state === "error" && <span className="flex items-center gap-1 text-failed"><TriangleAlert size={12} />{error}</span>}
        {state === "ready" && top && <>
          <span className="flex items-center gap-1.5">Top pick <b className="font-mono">{top.symbol}</b> <RankBadge lead={top} /></span>
          <span>Strong (≥{params.strong}) <b className="font-mono text-positive">{n("Strong")}</b></span>
          <span>Average ({params.average}–{params.strong - 1}) <b className="font-mono text-watch">{n("Average")}</b></span>
          <span>Weak (&lt;{params.average}) <b className="font-mono text-failed">{n("Weak")}</b></span>
          <span className="hidden sm:inline">Sector average <b className="font-mono">{avg}</b></span>
        </>}
        <span className="ml-auto flex items-center gap-1">
          <button type="button" onClick={() => setSettings(true)} className={cn("flex h-7 items-center gap-1 rounded-md px-2 font-medium hover:bg-accent hover:text-foreground", custom ? "text-primary" : "text-muted-foreground")}
            title="Change the parts, weights and thresholds of the score">
            <Settings2 size={14} />Settings{custom && " (custom)"}
          </button>
          <button type="button" onClick={onToggle} aria-expanded={open} className="flex h-7 items-center gap-1 rounded-md px-2 font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
            {open ? <>Hide table <ChevronUp size={14} /></> : <>Show table <ChevronDown size={14} /></>}
          </button>
        </span>
      </div>
      {open && state === "ready" && scores.length > 0 && <>
        <div className="thin-scrollbar max-h-[420px] overflow-auto border-t border-border">
          <table className="w-full min-w-[760px] text-xs">
            <thead className="sticky top-0 z-10 bg-muted text-left text-[11px] text-muted-foreground">
              <tr><th className="px-3 py-1.5">#</th><th className="px-3 py-1.5">Stock</th><th className="px-3 py-1.5">Score</th><th className="px-3 py-1.5">Breakdown</th><th className="px-3 py-1.5">Why it ranks here</th><th className="px-3 py-1.5 text-right">vs {indexName}*</th></tr>
            </thead>
            <tbody>
              {scores.map(s => (
                <tr key={s.symbol} onClick={() => onPick(s.symbol)} className="cursor-pointer border-t border-border hover:bg-accent/60" title={`Open ${s.symbol} in Focus view`}>
                  <td className="px-3 py-1.5 font-mono text-sm font-bold text-muted-foreground">{s.rank}</td>
                  <td className="px-3 py-1.5 font-mono font-semibold">{s.symbol}</td>
                  <td className="px-3 py-1.5"><RankBadge lead={s} /><div className={cn("mt-0.5 text-[10px] font-semibold", TIER_TEXT[s.tier])}>{s.tier}</div></td>
                  <td className="px-3 py-1.5"><ScoreBar lead={s} width={220} /><div className="mt-0.5 font-mono text-[10px] text-muted-foreground">{partsText(s, false)}</div></td>
                  <td className="max-w-[460px] px-3 py-1.5 text-[11px]">
                    {s.good.map(g => <span key={g} className="mr-2 inline-block text-positive">✓ {g}</span>)}
                    {s.bad.map(b => <span key={b} className="mr-2 inline-block text-failed">✗ {b}</span>)}
                  </td>
                  <td className={cn("px-3 py-1.5 text-right font-mono", s.rsVsIndex >= 0 ? "text-positive" : "text-failed")}>{pct(s.rsVsIndex)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
          {LEADERSHIP_PARTS.filter(p => (top?.max[p.k] ?? 1) > 0).map(p => <span key={p.k} className="flex items-center gap-1"><i className="block size-2.5 rounded-sm" style={{ background: p.color }} />{p.label} ({pts(top?.max[p.k] ?? 0)})</span>)}
          <span>* weighted RS: {params.rsPeriods.w1}% 1W · {params.rsPeriods.m1}% 1M · {params.rsPeriods.m3}% 3M · {params.rsPeriods.m6}% 6M, on daily data</span>
          <span className="w-full text-[10px]">Ranks current leader traits (a checklist, not a forecast): a 2024–26 backtest found no reliable edge in predicting which stock outperforms its sector next.</span>
        </div>
      </>}
      <LeadershipSettings open={settings} onOpenChange={setSettings} params={params} onSave={onParams} />
    </section>
  );
}

// ---------------------------------------------------------------- settings dialog

function Num({ label, value, onChange, min, max, step = 1, suffix, hint }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; suffix?: string; hint?: string }) {
  return (
    <label className="flex flex-col gap-1 text-xs" title={hint}>
      <span className="text-muted-foreground">{label}</span>
      <span className="flex items-center gap-1">
        <input type="number" value={Number.isFinite(value) ? value : ""} min={min} max={max} step={step}
          onChange={e => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
          className="h-8 w-20 rounded-md border border-input bg-card px-2 font-mono text-xs outline-none focus:ring-2 focus:ring-ring" />
        {suffix && <span className="text-muted-foreground">{suffix}</span>}
      </span>
    </label>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <fieldset className="rounded-md border border-border p-3">
      <legend className="px-1 text-xs font-semibold">{title}</legend>
      {note && <p className="mb-2 text-[11px] text-muted-foreground">{note}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-3">{children}</div>
    </fieldset>
  );
}

/** Dialog to change the Leadership score's parts, weights and thresholds. */
export function LeadershipSettings({ open, onOpenChange, params, onSave }: { open: boolean; onOpenChange: (o: boolean) => void; params: LeadershipParams; onSave: (p: LeadershipParams) => void }) {
  const [p, setP] = useState(params);
  const [seenOpen, setSeenOpen] = useState(false);
  if (open && !seenOpen) { setSeenOpen(true); setP(params); } // fresh copy each time it opens
  if (!open && seenOpen) setSeenOpen(false);
  const set = (patch: Partial<LeadershipParams>) => setP(x => ({ ...x, ...patch }));
  const wSum = Object.values(p.weights).reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0);
  const rSum = Object.values(p.rsPeriods).reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0);
  const save = () => { onSave(normalizeLeadershipParams(p)); onOpenChange(false); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Leadership score settings</DialogTitle>
          <DialogDescription>Changes apply to the ranking, badges and sort on every sector, and are saved in this browser.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Group title="Part weights (points)" note={`Total ${wSum}; scores are scaled so the maximum is always 100. Set a part to 0 to leave it out.`}>
            {LEADERSHIP_PARTS.map(x => (
              <Num key={x.k} label={x.label} value={p.weights[x.k]} min={0} max={100} onChange={v => set({ weights: { ...p.weights, [x.k]: v } })} />
            ))}
          </Group>
          <Group title="Relative strength" note={`Weighted return mix over 1W / 1M / 3M / 6M (total ${rSum}%, scaled to 100%), and how the RS points split between rank among sector peers and beating the index.`}>
            <Num label="1 week" value={p.rsPeriods.w1} min={0} max={100} suffix="%" onChange={v => set({ rsPeriods: { ...p.rsPeriods, w1: v } })} />
            <Num label="1 month" value={p.rsPeriods.m1} min={0} max={100} suffix="%" onChange={v => set({ rsPeriods: { ...p.rsPeriods, m1: v } })} />
            <Num label="3 months" value={p.rsPeriods.m3} min={0} max={100} suffix="%" onChange={v => set({ rsPeriods: { ...p.rsPeriods, m3: v } })} />
            <Num label="6 months" value={p.rsPeriods.m6} min={0} max={100} suffix="%" onChange={v => set({ rsPeriods: { ...p.rsPeriods, m6: v } })} />
            <Num label="From peer rank" value={p.rsPeerShare} min={0} max={100} suffix={`% (index ${Math.max(0, 100 - (p.rsPeerShare || 0))}%)`} onChange={v => set({ rsPeerShare: v })} />
          </Group>
          <Group title="Near 52-week high">
            <Num label="Full points within" value={p.highFull} min={0} max={50} suffix="% of high" onChange={v => set({ highFull: v })} />
            <Num label="Zero points beyond" value={p.highZero} min={1} max={90} suffix="% below" onChange={v => set({ highZero: v })} />
          </Group>
          <Group title="Accumulation" note="Heavy-volume up days (buying) vs down days (selling), and total up-day vs down-day volume.">
            <Num label="Heavy day: volume ≥" value={p.accVolX} min={1} max={5} step={0.1} suffix="× average" onChange={v => set({ accVolX: v })} />
            <Num label="Look back" value={p.accDays} min={10} max={120} suffix="days" onChange={v => set({ accDays: v })} />
          </Group>
          <Group title="Earnings" note="Quarterly sales and PAT growth from the Screener sync (half the points each).">
            <Num label="Full points at growth" value={p.earnFull} min={1} max={500} suffix="%" onChange={v => set({ earnFull: v })} />
          </Group>
          <Group title="Not overextended" note="Distance of the price above its 50-day EMA.">
            <Num label="Full points up to" value={p.extOk} min={0} max={50} suffix="% above" onChange={v => set({ extOk: v })} />
            <Num label="Zero points at" value={p.extZero} min={1} max={100} suffix="% above" onChange={v => set({ extZero: v })} />
          </Group>
          <Group title="Tiers">
            <Num label="Strong at score ≥" value={p.strong} min={1} max={100} onChange={v => set({ strong: v })} />
            <Num label="Average at score ≥" value={p.average} min={0} max={100} onChange={v => set({ average: v })} />
          </Group>
        </div>
        <DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
          <Button variant="ghost" onClick={() => setP(DEFAULT_LEADERSHIP_PARAMS)}><RotateCcw size={14} />Reset to defaults</Button>
          <span className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant="primary" onClick={save}>Apply</Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
