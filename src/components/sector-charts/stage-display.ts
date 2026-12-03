// Colours and wording of sector stages, shared by the timeline and its chart.
import type { Stage, StageRun } from "@/lib/sector-charts/stages";

export const STAGE_COLOR: Record<Stage, string> = { Improving: "var(--stage-improving)", Strong: "var(--stage-strong)", Weakening: "var(--stage-weakening)", Weak: "var(--stage-weak)" };
export const stageTone = (v: number) => (Math.abs(v) < 0.05 ? "text-muted-foreground" : v > 0 ? "text-positive" : "text-failed");
export const pct = (v: number) => (Math.abs(v) < 0.05 ? "0.0%" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayOf = (d: string) => Number(d.slice(8));
export const short = (d: string) => `${dayOf(d)} ${MONTHS[Number(d.slice(5, 7)) - 1]!}`;
/** "3–17 Nov", "28 Oct – 4 Nov", or "until 4 Nov" when the start is before the history. */
export const span = (r: StageRun) => (r.cut ? `until ${short(r.to)}` : r.from === r.to ? short(r.to) : r.from.slice(0, 7) === r.to.slice(0, 7) ? `${dayOf(r.from)}–${short(r.to)}` : `${short(r.from)} – ${short(r.to)}`);
export const since = (r: StageRun) => (r.cut ? `before ${short(r.from)}` : short(r.from));
