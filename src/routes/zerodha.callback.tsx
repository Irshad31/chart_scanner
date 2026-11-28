import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CheckCircle2, LoaderCircle, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { connectZerodha } from "@/lib/zerodha/zerodha.functions";

// Zerodha sends you here after logging in ("Redirect URL" in the Kite developer
// console: http://localhost:<port>/zerodha/callback). The request token is swapped
// on the server for today's access token.
export const Route = createFileRoute("/zerodha/callback")({
  validateSearch: z.object({
    request_token: z.string().optional().catch(undefined),
    status: z.string().optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: "Connecting Zerodha · NSE Sector Charts" }] }),
  component: ZerodhaCallback,
});

function ZerodhaCallback() {
  const { request_token, status } = Route.useSearch();
  const connect = useServerFn(connectZerodha);
  const [state, setState] = useState<{ kind: "working" | "done" | "error"; text: string }>({ kind: "working", text: "Connecting to Zerodha…" });
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    if (status !== "success" || !request_token) { setState({ kind: "error", text: "Zerodha login was cancelled or failed. Try Connect Zerodha again." }); return; }
    connect({ data: { requestToken: request_token } })
      .then(u => setState({ kind: "done", text: `Connected as ${u.userName} (${u.userId}). Valid until about 6 AM tomorrow.` }))
      .catch(e => setState({ kind: "error", text: e instanceof Error ? e.message : "Could not connect to Zerodha" }));
  }, [connect, request_token, status]);

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-4 rounded-md border border-border bg-card p-8 text-center">
        {state.kind === "working" ? <LoaderCircle size={28} className="animate-spin text-muted-foreground" />
          : state.kind === "done" ? <CheckCircle2 size={28} className="text-positive" /> : <TriangleAlert size={28} className="text-failed" />}
        <p className="text-sm">{state.text}</p>
        {state.kind !== "working" && <Button asChild variant="primary"><Link to="/sector-charts">Back to Sector charts</Link></Button>}
      </div>
    </main>
  );
}
