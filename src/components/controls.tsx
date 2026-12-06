import type { ReactNode } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

// Small building blocks shared by every page's control bars and summaries.

/** A caption above one control. */
export function Field({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 max-w-full flex-col gap-1", className)}>
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/** Button group with one choice pressed. Scrolls sideways instead of overflowing on narrow screens. */
export function Segmented<T extends string | number>({ value, options, label, onChange, render, title, className }: {
  value: T | null; options: readonly T[]; label: string; onChange: (v: T) => void;
  render?: (v: T) => ReactNode; title?: (v: T) => string | undefined; className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("no-scrollbar flex max-w-full gap-0.5 overflow-x-auto rounded-md bg-muted p-0.5", className)}>
      {options.map(o => (
        <button key={String(o)} type="button" aria-pressed={value === o} onClick={() => onChange(o)} title={title?.(o)}
          className={cn("flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded px-2.5 text-xs font-medium transition-colors",
            value === o ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {render ? render(o) : String(o)}
        </button>
      ))}
    </div>
  );
}

/** Several-choice version of Segmented: "All" (nothing picked) first, then each option toggles on and off. Picking every option goes back to All. */
export function MultiSegmented<T extends string | number>({ value, options, label, onChange, render, allLabel = "All" }: {
  value: readonly T[]; options: readonly T[]; label: string; onChange: (v: T[]) => void; render?: (v: T) => ReactNode; allLabel?: string;
}) {
  const btn = (on: boolean) => cn("flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded px-2.5 text-xs font-medium transition-colors",
    on ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground");
  const toggle = (o: T) => {
    const next = value.includes(o) ? value.filter(v => v !== o) : options.filter(v => v === o || value.includes(v));
    onChange(next.length === options.length ? [] : next);
  };
  return (
    <div role="group" aria-label={label} title="Click several to combine them" className="no-scrollbar flex max-w-full gap-0.5 overflow-x-auto rounded-md bg-muted p-0.5">
      <button type="button" aria-pressed={!value.length} onClick={() => onChange([])} className={btn(!value.length)}>{allLabel}</button>
      {options.map(o => (
        <button key={String(o)} type="button" aria-pressed={value.includes(o)} onClick={() => toggle(o)} className={btn(value.includes(o))}>
          {render ? render(o) : String(o)}
        </button>
      ))}
    </div>
  );
}

/** Label over a big number. */
export function Stat({ label, value, sub, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-[11px] text-muted-foreground">{label}</span>
      <span className="flex items-baseline gap-1.5">
        <b className={cn("font-mono text-base font-semibold tabular-nums", className)}>{value}</b>
        {sub && <span className="truncate text-[11px] text-muted-foreground">{sub}</span>}
      </span>
    </div>
  );
}

/** Thin progress bar. */
export function Progress({ done, total, className }: { done: number; total: number; className?: string }) {
  return (
    <div className={cn("h-1 overflow-hidden rounded-full bg-muted", className)} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
    </div>
  );
}

/** Text filter with a search icon and a clear button. */
export function SearchBox({ value, onChange, placeholder, label, className }: { value: string; onChange: (v: string) => void; placeholder: string; label: string; className?: string }) {
  return (
    <label className={cn("flex h-8 items-center gap-2 rounded-md border border-input bg-card px-2 text-muted-foreground focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-ring/30", className)}>
      <Search size={13} className="shrink-0" />
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={label}
        className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" />
      {value && <button type="button" aria-label="Clear" onClick={() => onChange("")} className="hover:text-foreground"><X size={13} /></button>}
    </label>
  );
}

/** Native select styled like the other controls. */
export const selectClass = "h-8 max-w-full rounded-md border border-input bg-card px-2 text-xs outline-none focus:border-primary/60 focus:ring-2 focus:ring-ring/30";

/** Card that holds a page's controls; rows inside are separated by a hairline. */
export function Toolbar({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <section aria-label={label} className={cn("divide-y divide-border rounded-lg border border-border bg-card", className)}>{children}</section>;
}
export function ToolbarRow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-end gap-x-5 gap-y-3 p-3", className)}>{children}</div>;
}

/** Status text with an optional spinner, used next to progress bars. */
export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground", className)}>{children}</span>;
}
