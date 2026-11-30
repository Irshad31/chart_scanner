import { useEffect, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, LoaderCircle, LogIn, SlidersHorizontal } from "lucide-react";
import { Field, Segmented } from "@/components/controls";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLocalState } from "@/hooks/use-local-state";
import { getZerodhaStatus } from "@/lib/zerodha/zerodha.functions";
import { DATA_SOURCES, DATA_SOURCE_LABEL, type DataSource } from "@/lib/sector-charts/types";

/** The chosen data source, shared by every page that loads candles (saved in this browser). */
export function useDataSource() {
  const [v, setV] = useLocalState("data-source", { source: "yahoo" as DataSource });
  const source: DataSource = DATA_SOURCES.includes(v.source) ? v.source : "yahoo";
  return [source, (s: DataSource) => setV({ source: s })] as const;
}

type Status = Awaited<ReturnType<typeof getZerodhaStatus>>;

/** Zerodha's connection state, checked while Zerodha is the chosen source. */
function useZerodhaStatus(source: DataSource) {
  const status = useServerFn(getZerodhaStatus);
  const [z, setZ] = useState<Status | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (source !== "zerodha") return;
    let on = true;
    setChecking(true);
    status().then(r => on && setZ(r)).catch(e => on && setZ({ configured: false, connected: false, user: "", loginUrl: "", error: e instanceof Error ? e.message : "Could not reach the server" }))
      .finally(() => on && setChecking(false));
    return () => { on = false; };
  }, [source, status]);
  return { z, checking };
}

/** "Connected as …" or a Connect Zerodha button. Nothing while Yahoo is chosen. */
function ZerodhaStatus({ source }: { source: DataSource }) {
  const { z, checking } = useZerodhaStatus(source);
  if (source !== "zerodha") return null;
  if (checking) return <span className="flex items-center gap-1 text-xs text-muted-foreground"><LoaderCircle size={12} className="animate-spin" />Checking Zerodha…</span>;
  if (z?.connected) return <span className="flex items-center gap-1.5 text-xs text-positive" title="Logged in to Zerodha for today"><i className="size-2 rounded-full bg-positive" />{z.user || "Connected"}</span>;
  if (z?.configured) return (
    <a href={z.loginUrl} className="flex h-8 items-center gap-1 rounded-md border border-primary/50 px-2.5 text-xs font-medium text-primary hover:bg-primary/10" title={z.error || "Log in on Zerodha's page (needed once a day)"}>
      <LogIn size={13} />Connect Zerodha
    </a>
  );
  return z ? <span className="max-w-[260px] truncate text-xs text-failed" title={z.error}>{z.error}</span> : null;
}

/** "Data: Yahoo | Zerodha", plus Zerodha's connection state and a Connect button. */
export function DataSourcePicker({ value, onChange }: { value: DataSource; onChange: (s: DataSource) => void }) {
  return (
    <Field label="Data">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={value} options={DATA_SOURCES} label="Data source" render={o => DATA_SOURCE_LABEL[o]} onChange={onChange} />
        <ZerodhaStatus source={value} />
      </div>
    </Field>
  );
}

/**
 * Button that opens the less-used settings: data source, plus whatever the page adds
 * (exchange, RS benchmark, options). The button shows the current choices; Zerodha's
 * connection state stays visible next to it.
 */
export function DataMenu({ source, onSource, summary = [], children }: {
  source: DataSource; onSource: (s: DataSource) => void; summary?: string[]; children?: ReactNode;
}) {
  const text = [DATA_SOURCE_LABEL[source], ...summary].join(" · ");
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" title="Data source and options"
            className="flex h-8 min-w-0 items-center gap-1.5 rounded-md border border-input bg-card px-2.5 text-xs font-medium hover:bg-accent data-[state=open]:border-primary/60">
            <SlidersHorizontal size={13} className="shrink-0 text-muted-foreground" />
            <span className="truncate">{text}</span>
            <ChevronDown size={13} className="shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="flex w-[min(92vw,340px)] flex-col gap-4">
          <Field label="Data source">
            <Segmented value={source} options={DATA_SOURCES} label="Data source" render={o => DATA_SOURCE_LABEL[o]} onChange={onSource} />
          </Field>
          {children}
        </PopoverContent>
      </Popover>
      <ZerodhaStatus source={source} />
    </div>
  );
}

/** Small print inside the DataMenu popover. */
export function MenuNote({ children }: { children: ReactNode }) {
  return <p className="border-t border-border pt-3 text-[11px] leading-relaxed text-muted-foreground">{children}</p>;
}
