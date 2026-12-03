import { LineChart, LoaderCircle } from "lucide-react";
import { DirBadge, FilterIcon, Metrics, OutcomeBadge, Panel, Points } from "@/components/base-scanner/common";
import { OrbChart, OrbLegend } from "@/components/opening-range/OrbChart";
import { money, rupees0 } from "@/lib/base-scanner/display";
import { positionSize, type RiskSettings } from "@/lib/base-scanner/risk";
import { TARGETS, checkLabels, type OrbBar, type OrbSetup, type QuietBar, type TargetR } from "@/lib/opening-range/types";

export function OrbDetail({ setup, bars, failed, target, risk }: { setup: OrbSetup | null; bars: Array<OrbBar | QuietBar> | undefined; failed: boolean; target: TargetR; risk: RiskSettings }) {
  if (!setup) return <section className="rounded-lg border border-border bg-card"><div className="empty-state"><LineChart size={20} /><p>Pick a stock to see its chart and trade plan.</p></div></section>;
  const base = setup.range === "BASE", zone = base ? "base" : "range", long = setup.side === "LONG", waiting = setup.kind === "WAITING", size = positionSize(risk, setup.entry, setup.stop, target), result = setup.results[TARGETS.indexOf(target)];
  return (
    <div className="min-w-0 space-y-3">
      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-2.5">
          <b className="font-mono text-lg font-semibold">{setup.symbol}</b>
          <span className="min-w-0 truncate text-xs text-muted-foreground">{setup.name} · {setup.sector}</span>
          <span className="ml-auto text-xs text-muted-foreground">{setup.session} · last <b className="font-mono text-sm text-foreground">{money(setup.price)}</b></span>
        </div>
        {bars?.length ? <div className="p-2"><OrbChart bars={bars} setup={setup} target={target} /></div>
          : <div className="empty-state h-[360px]">{failed ? <p>Could not load this chart from Yahoo Finance.</p> : <><LoaderCircle className="animate-spin" size={18} /><p>Loading chart…</p></>}</div>}
        <OrbLegend range={setup.range} />
      </section>
      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title="Trade plan" aside={<DirBadge dir={setup.side} />}>
          <Metrics items={[
            [waiting ? "Status" : "Breakout", waiting ? `Waiting, ${setup.distancePct}% away` : `${setup.time} candle`],
            ["Result after costs", result ? <OutcomeBadge outcome={result.outcome} r={Number(result.r.toFixed(2))} /> : "—"],
            [waiting ? `Trigger (close ${long ? "above" : "below"})` : "Entry", money(setup.entry)],
            [`Stop (${zone} ${long ? "low" : "high"})`, money(setup.stop), "text-failed"],
            [`Target (${target}R)`, money(Number(size.target.toFixed(2))), "text-positive"],
            ["Risk / share", `${money(setup.risk)} (${setup.riskPct}%)`],
          ]} />
          <Points items={[
            ...(waiting ? [{ ok: true, text: `Wait for a ${base ? 1 : 5}-min candle to close ${long ? "above" : "below"} ${money(setup.entry)}. The real entry is that close, so recheck the stop distance and size.` }] : []),
            { text: "Exit by 3:15 if neither the stop nor the target is hit." },
          ]} />
        </Panel>
        <Panel title="Position size" aside={`${risk.riskPct}% of ${rupees0(risk.capital)}`}>
          <Metrics items={[
            ["Quantity", `${size.qty.toLocaleString("en-IN")} shares`],
            ["Capital at risk", rupees0(size.actualRisk)],
            ["Position value", rupees0(size.exposure)],
            [`Reward at ${target}R`, rupees0(size.reward), "text-positive"],
          ]} />
          <Points items={[
            { ok: !size.needsLeverage, text: size.tooBigForMargin ? "Even with 5× MIS margin this is more than your capital: skip or reduce size." : size.needsLeverage ? `Needs MIS margin (about ${rupees0(size.marginNeeded)} at 5×).` : "Fits within your capital without leverage." },
            ...(!long ? [{ text: "Shorts are MIS only: cover before the 3:15–3:20 square-off." }] : []),
            { text: "Capital and risk % come from Base scanner → Risk & rules." },
          ]} />
        </Panel>
        <Panel title="Checks" aside={`${setup.passed}/${setup.checks.length} pass`}>
          <ul className="space-y-2 px-3 py-2.5 text-xs">
            {setup.checks.map(c => (
              <li key={c.key} className="flex items-start gap-2"><FilterIcon state={c.ok ? "pass" : "fail"} /><span><b className="font-medium">{checkLabels[c.key]}</b><span className="block text-[11px] text-muted-foreground">{c.note}</span></span></li>
            ))}
          </ul>
          <p className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">Context, not a proven edge: see Stats.</p>
        </Panel>
      </div>
    </div>
  );
}
