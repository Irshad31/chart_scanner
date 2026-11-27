import { Check, CircleMinus, TriangleAlert, X } from "lucide-react";
import type { Direction, FilterResult, Grade, Outcome } from "@/lib/intraday/types";
import { outcomeLabel, signed } from "@/lib/display";

export function DirBadge({ dir }: { dir: Direction }) {
  return <i className={`badge ${dir === "LONG" ? "positive" : "failed"}`}>{dir === "LONG" ? "Long" : "Short"}</i>;
}
export function GradeBadge({ grade }: { grade: Grade }) {
  return <i className={`badge ${grade === "A" ? "positive" : grade === "B" ? "watch" : "neutral"}`}>Grade {grade}</i>;
}
export function OutcomeBadge({ outcome, r }: { outcome: Outcome; r: number }) {
  const tone = outcome === "TARGET" ? "positive" : outcome === "STOP" ? "failed" : outcome === "OPEN" ? "watch" : r >= 0 ? "positive" : "failed";
  return <i className={`badge ${tone}`}>{outcomeLabel[outcome]} {outcome === "OPEN" ? signed(r, "R") : `${r > 0 ? "+" : ""}${r}R`}</i>;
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

