import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { LoaderCircle, LogIn } from "lucide-react";
import { useLocalState } from "@/hooks/use-local-state";
import { getZerodhaStatus } from "@/lib/zerodha/zerodha.functions";
import { DATA_SOURCES, DATA_SOURCE_LABEL, type DataSource } from "@/lib/sector-charts/types";
import { cn } from "@/lib/utils";

/** The chosen data source, shared by Sector charts and Sector overview (saved in this browser). */
export function useDataSource() {
  const [v, setV] = useLocalState("data-source", { source: "yahoo" as DataSource });
  const source: DataSource = DATA_SOURCES.includes(v.source) ? v.source : "yahoo";
  return [source, (s: DataSource) => setV({ source: s })] as const;
}

type Status = Awaited<ReturnType<typeof getZerodhaStatus>>;

/** "Data: Yahoo | Zerodha", plus Zerodha's connection state and a Connect button. */
export function DataSourcePicker({ value, onChange }: { value: DataSource; onChange: (s: DataSource) => void }) {
  const status = useServerFn(getZerodhaStatus);
  const [z, setZ] = useState<Status | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (value !== "zerodha") return;
    let on = true;
    setChecking(true);
    status().then(r => on && setZ(r)).catch(e => on && setZ({ configured: false, connected: false, user: "", loginUrl: "", error: e instanceof Error ? e.message : "Could not reach the server" }))
      .finally(() => on && setChecking(false));
    return () => { on = false; };
  }, [value, status]);

  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Data</span>
      <div className="flex items-center gap-2">
        <div role="group" aria-label="Data source" className="flex gap-0.5 rounded-md bg-muted p-0.5">
          {DATA_SOURCES.map(o => (
            <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}
              className={cn("flex h-7 items-center rounded px-2.5 text-xs font-medium transition-colors", value === o ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {DATA_SOURCE_LABEL[o]}
            </button>
          ))}
        </div>
        {value === "zerodha" && (
          checking ? <span className="flex items-center gap-1 text-xs text-muted-foreground"><LoaderCircle size={12} className="animate-spin" />Checking Zerodha…</span>
          : z?.connected ? <span className="flex items-center gap-1 text-xs text-positive" title="Logged in to Zerodha for today"><i className="size-2 rounded-full bg-positive" />{z.user || "Connected"}</span>
          : z?.configured ? (
            <a href={z.loginUrl} className="flex h-7 items-center gap-1 rounded-md border border-primary/50 px-2 text-xs font-medium text-primary hover:bg-primary/10" title={z.error || "Log in on Zerodha's page (needed once a day)"}>
              <LogIn size={13} />Connect Zerodha
            </a>
          )
          : z && <span className="max-w-[260px] text-xs text-failed" title={z.error}>{z.error}</span>
        )}
      </div>
    </div>
  );
}
