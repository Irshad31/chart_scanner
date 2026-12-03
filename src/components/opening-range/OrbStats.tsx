import { ShieldAlert } from "lucide-react";
import { td, th, upDown } from "@/components/base-scanner/common";
import { RANGES, TARGETS, type StatGroup, type TargetR } from "@/lib/opening-range/types";
import { cn } from "@/lib/utils";

const GROUPS: Record<StatGroup["group"], string> = { ALL: "All breakouts", LONG: "Long", SHORT: "Short", LOW: "0–3 checks pass", MID: "4–5 checks pass", FULL: "All 6 checks pass" };

// The quiet-base rule (QUIET in quiet-base.ts) on stocks trading ₹10 cr+ a day, 4 Nov to 2 Dec 2026
// (19 sessions), after 0.1% costs. Saved from a test, not recalculated: rerun it if the rule changes.
const QUIET_TEST: Array<[group: string, trades: number, ...Array<[winRate: number, avgR: number]>]> = [
  ["All breakouts", 1836, [50.9, -0.13], [43.6, -0.1], [40.9, -0.09]],
  ["Long", 737, [41.7, -0.3], [34.6, -0.3], [31.5, -0.3]],
  ["Short", 1099, [57.1, -0.01], [49.7, 0.03], [47.2, 0.06]],
  ["1 of 3 checks pass", 828, [49.3, -0.16], [41.5, -0.16], [38.5, -0.14]],
  ["2 of 3 checks pass", 723, [51.6, -0.11], [44.4, -0.09], [41.9, -0.05]],
  ["All 3 checks pass", 228, [54.4, -0.03], [49.6, 0.04], [46.9, 0.01]],
];
export function QuietStats() {
  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">How quiet-base breakouts did, 4 Nov to 2 Dec 2026</h2>
        <p className="mt-1 max-w-4xl text-xs text-muted-foreground">Every signal over 19 sessions (about 97 a day): enter at the 1-min breakout candle's close, stop at the other side of the base, out at 3:15, with 0.1% of the price taken off for costs. This is a saved test result; the Setups view shows how the session you pick did.</p>
      </div>
      <div className="thin-scrollbar overflow-auto">
        <table className="w-full text-xs">
          <thead className="bg-muted text-muted-foreground"><tr>{["Group", "Trades", ...TARGETS.flatMap(r => [`${r}R target: win rate`, "Avg. R"])].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {QUIET_TEST.map(([group, trades, ...results]) => (
              <tr key={group} className="border-t border-border">
                <td className="whitespace-nowrap px-3 py-2 font-medium">{group}</td><td className={td}>{trades}</td>
                {results.flatMap(([win, avg], i) => [<td key={`${i}w`} className={cn(td, "border-l border-border")}>{win}%</td>, <td key={`${i}a`} className={cn(td, upDown(avg))}>{avg > 0 ? "+" : ""}{avg}R</td>])}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="m-3 flex gap-3 rounded-md border border-watch/30 bg-watch/10 p-3">
        <ShieldAlert size={16} className="mt-0.5 shrink-0 text-watch" />
        <div className="max-w-4xl space-y-1 text-xs text-muted-foreground">
          <b className="block font-semibold text-foreground">Taking every signal lost money after costs</b>
          <p>The stop is close (about 0.7% away on average), so costs take about 0.16R from each trade. Trades that passed all three checks did best and about broke even, but 228 trades in one month is a small sample.</p>
          <p>Shorts did far better than longs in this period. That may be the market in November, not the setup. Paper trade first.</p>
        </div>
      </div>
    </section>
  );
}

export function OrbStats({ stats, sessions, target }: { stats: StatGroup[]; sessions: number; target: TargetR }) {
  const t = TARGETS.indexOf(target);
  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">How breakouts did over the last {sessions} finished sessions ({target}R target)</h2>
        <p className="mt-1 max-w-4xl text-xs text-muted-foreground">Every breakout across the stock list: enter at the breakout candle's close, stop at the other side of the range, out at 3:15. 0.1% of the price is taken off each trade for costs. A win is any trade that made money after costs.</p>
      </div>
      <div className="thin-scrollbar overflow-auto">
        <table className="w-full text-xs">
          <thead className="bg-muted text-muted-foreground">
            <tr><th className={th}>Group</th>{RANGES.flatMap(r => [`${r}-min: trades`, "Win rate", "Avg. R"].map(h => <th key={`${r}${h}`} className={th}>{h}</th>))}</tr>
          </thead>
          <tbody>
            {(Object.keys(GROUPS) as Array<StatGroup["group"]>).map(g => (
              <tr key={g} className="border-t border-border">
                <td className="whitespace-nowrap px-3 py-2 font-medium">{GROUPS[g]}</td>
                {RANGES.flatMap(r => {
                  const s = stats.find(x => x.range === r && x.group === g)?.results[t], has = !!s?.signals;
                  return [
                    <td key={`${r}n`} className={cn(td, "border-l border-border")}>{s?.signals ?? 0}</td>,
                    <td key={`${r}w`} className={td}>{has ? `${s.winRate}%` : "—"}</td>,
                    <td key={`${r}a`} className={cn(td, has && upDown(s.avgR))}>{has ? `${s.avgR > 0 ? "+" : ""}${s.avgR}R` : "—"}</td>,
                  ];
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="m-3 flex gap-3 rounded-md border border-watch/30 bg-watch/10 p-3">
        <ShieldAlert size={16} className="mt-0.5 shrink-0 text-watch" />
        <div className="max-w-4xl space-y-1 text-xs text-muted-foreground">
          <b className="block font-semibold text-foreground">The checks have not been shown to raise the win rate</b>
          <p>They were chosen on 17 sessions (21 Oct to 13 Nov 2026), where trades passing all six won 56–58% at 1R. On the next 12 sessions (16 Nov to 2 Dec), which were not used to choose them, the same trades won 47–49% and lost 0.04–0.07R each on average after costs. Breakouts with no checks did about the same.</p>
          <p>A win rate only means something next to the average R. A closer target wins more often but earns less each time. Paper trade first.</p>
        </div>
      </div>
    </section>
  );
}
