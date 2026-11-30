import { useEffect, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { CloudDownload, LoaderCircle, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getScreenerSyncStatus, startScreenerSync } from "@/lib/screener/screener.functions";
import type { SyncStatus } from "@/lib/screener/sync";

const when = (t: number | null) => (t ? new Date(t).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");

/**
 * "Sync from Screener": replaces the stock list with the Screener screen's stocks.
 * Shows progress while the server works, then reloads the sectors.
 */
export function ScreenerSync() {
  const router = useRouter();
  const start = useServerFn(startScreenerSync), poll = useServerFn(getScreenerSyncStatus);
  const [s, setS] = useState<SyncStatus | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const watch = async () => {
    try {
      const next = await poll();
      setS(next);
      if (next.state === "running") timer.current = setTimeout(watch, 2000);
      else if (next.state === "done") void router.invalidate(); // new sectors and stocks
    } catch { timer.current = setTimeout(watch, 5000); }
  };
  // Pick up the last sync time, or a sync already running (e.g. after a page reload).
  useEffect(() => { void watch(); return () => { if (timer.current) clearTimeout(timer.current); }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async () => {
    if (!window.confirm(`Replace the stock list with your Screener screen?\n\nIt reads every company page in the screen, about 1 minute per 75 stocks (~10 minutes for 740). You can keep using the page meanwhile.`)) return;
    setS(await start());
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(watch, 1000);
  };

  const running = s?.state === "running";
  const progress = running && s.total ? ` ${s.done}/${s.total}` : "";
  const title = running ? `${s.step}${progress}`
    : s?.state === "error" ? `Sync failed: ${s.error}`
    : s?.state === "done" ? `Synced ${s.count} stocks${s.skipped.length ? ` (${s.skipped.length} skipped: ${s.skipped.slice(0, 5).join(", ")}${s.skipped.length > 5 ? "…" : ""})` : ""} · ${when(s.lastSync)}`
    : `Last synced: ${when(s?.lastSync ?? null)}`;

  return (
    <div className="flex shrink-0 items-center gap-2">
      <Button size="sm" variant="outline" onClick={run} disabled={running} title={title} aria-label={running ? `Syncing from Screener${progress}` : "Sync from Screener"} className="px-2 xl:px-2.5">
        {running ? <LoaderCircle size={14} className="animate-spin" /> : s?.state === "error" ? <TriangleAlert size={14} className="text-failed" /> : <CloudDownload size={14} />}
        {running ? <span className="font-mono text-[11px]">{progress.trim() || "Syncing"}</span> : <span className="hidden xl:inline">Sync from Screener</span>}
      </Button>
      {s?.state === "done" && s.finishedAt && Date.now() - s.finishedAt < 60_000 && <span className="hidden text-xs text-positive 2xl:inline">✓ {s.count} stocks</span>}
      {s?.state === "error" && <span className="hidden max-w-[220px] truncate text-xs text-failed 2xl:inline" title={s.error ?? ""}>{s.error}</span>}
    </div>
  );
}
