import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { SectorGroup } from "@/lib/stock-list";
import { cn } from "@/lib/utils";

/** Searchable sector dropdown. `avg` shows the loaded average % change, when known. */
export function SectorPicker({ sectors, value, index, onChange, avg }: {
  sectors: SectorGroup[]; value: string; index: number; onChange: (sector: string) => void; avg: (sector: string) => number | null;
}) {
  const [open, setOpen] = useState(false);
  const current = sectors.find(s => s.sector === value);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-none">
      <span className="text-[11px] font-medium text-muted-foreground">Sector <span className="font-normal">· {index + 1} of {sectors.length}</span></span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" role="combobox" aria-expanded={open} aria-label="Choose sector"
            className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-left text-sm font-semibold hover:border-primary/60 data-[state=open]:border-primary/60 sm:w-[320px]">
            <span className="truncate">{current?.sector ?? "Choose a sector"}</span>
            <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">{current?.stocks.length ?? 0} stocks <ChevronsUpDown size={14} /></span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(92vw,380px)] p-0">
          <Command>
            <CommandInput placeholder="Search sectors…" />
            <CommandList className="max-h-[360px]">
              <CommandEmpty>No sector matches.</CommandEmpty>
              {sectors.map(s => {
                const a = avg(s.sector);
                return (
                  <CommandItem key={s.sector} value={s.sector} onSelect={() => { onChange(s.sector); setOpen(false); }} className="flex items-center gap-2 text-xs">
                    <Check size={14} className={cn("shrink-0", s.sector === value ? "opacity-100" : "opacity-0")} />
                    <span className="min-w-0 flex-1 truncate">{s.sector}</span>
                    {a != null && <span className={cn("font-mono text-[10px]", a >= 0 ? "text-positive" : "text-failed")}>{a > 0 ? "+" : ""}{a.toFixed(2)}%</span>}
                    <span className="w-6 text-right font-mono text-[10px] text-muted-foreground">{s.stocks.length}</span>
                  </CommandItem>
                );
              })}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
