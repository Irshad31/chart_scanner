import type { ReactNode } from "react";
import { Check, CircleMinus, TriangleAlert, X } from "lucide-react";
import type { Direction, FilterResult, Grade, Outcome } from "@/lib/base-scanner/types";
import { outcomeLabel, signed } from "@/lib/base-scanner/display";
import { cn } from "@/lib/utils";

// Small building blocks for the Base scanner page, styled like the rest of the app.

const PILL = { positive: "bg-positive/10 text-positive", watch: "bg-watch/15 text-watch", failed: "bg-failed/10 text-failed", neutral: "bg-muted text-muted-foreground" } as const;
export type Tone = keyof typeof PILL;
export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex whitespace-nowrap rounded px-1.5 py-0.5 font-sans text-[10px] font-medium", PILL[tone])}>{children}</span>;
}
export const upDown = (v: number) => (v >= 0 ? "text-positive" : "text-failed");

export function DirBadge({ dir }: { dir: Direction }) {
  return <Pill tone={dir === "LONG" ? "positive" : "failed"}>{dir === "LONG" ? "Long" : "Short"}</Pill>;
}
export function GradeBadge({ grade }: { grade: Grade }) {
  return <Pill tone={grade === "A" ? "positive" : grade === "B" ? "watch" : "neutral"}>Grade {grade}</Pill>;
}
export function OutcomeBadge({ outcome, r }: { outcome: Outcome; r: number }) {
  const tone: Tone = outcome === "TARGET" ? "positive" : outcome === "STOP" ? "failed" : outcome === "OPEN" ? "watch" : r >= 0 ? "positive" : "failed";
  return <Pill tone={tone}>{outcomeLabel[outcome]} {outcome === "OPEN" ? signed(r, "R") : `${r > 0 ? "+" : ""}${r}R`}</Pill>;
}
export function FilterIcon({ state }: { state: FilterResult["state"] }) {
  if (state === "pass") return <Check size={13} className="shrink-0 text-positive" />;
  if (state === "fail") return <X size={13} className="shrink-0 text-failed" />;
  if (state === "warn") return <TriangleAlert size={13} className="shrink-0 text-watch" />;
  return <CircleMinus size={13} className="shrink-0 text-muted-foreground" />;
}
// Compact row of filter dots for tables.
export function FilterDots({ filters }: { filters: FilterResult[] }) {
  const color = { pass: "bg-positive", fail: "bg-failed", warn: "bg-watch", na: "bg-muted-foreground/30" };
  return (
    <span className="flex gap-0.5" title={filters.map(f => `${f.label}: ${f.state}`).join("\n")}>
      {filters.map(f => <i key={f.key} className={`block size-1.5 rounded-full ${color[f.state]}`} />)}
    </span>
  );
}

/** Card with a title row, like the other pages' sections. */
export function Panel({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("overflow-hidden rounded-lg border border-border bg-card", className)}>
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {aside && <span className="flex items-center gap-1 text-[11px] text-muted-foreground">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** Two-column grid of label / value cells. */
export function Metrics({ items }: { items: Array<[ReactNode, ReactNode, string?]> }) {
  return (
    <div className="grid grid-cols-2 gap-px bg-border">
      {items.map(([k, v, cls], i) => (
        <div key={i} className="bg-card px-3 py-2">
          <span className="block text-[11px] text-muted-foreground">{k}</span>
          <b className={cn("mt-0.5 block font-mono text-xs font-medium", cls)}>{v}</b>
        </div>
      ))}
    </div>
  );
}

/** Bullet list; a green dot marks a point in favour. */
export function Points({ items }: { items: Array<{ text: ReactNode; ok?: boolean; onClick?: () => void; key?: string }> }) {
  return (
    <ul className="space-y-1.5 px-3 py-2.5 text-xs text-muted-foreground">
      {items.map((p, i) => (
        <li key={p.key ?? i} onClick={p.onClick} className={cn("flex gap-2", p.onClick && "cursor-pointer hover:text-foreground")}>
          <i className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", p.ok ? "bg-positive" : "bg-muted-foreground/50")} />
          <span>{p.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Table classes shared by the scanner's tables (same look as Sector overview). */
export const th = "whitespace-nowrap px-3 py-2 text-left font-medium";
export const td = "px-3 py-2 font-mono";
