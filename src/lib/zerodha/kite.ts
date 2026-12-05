// Zerodha Kite Connect client (server-side only).
//
// Setup: put KITE_API_KEY and KITE_API_SECRET in .env (see .env.example), and set
// the app's Redirect URL in the Kite developer console to
//   http://localhost:8080/zerodha/callback   (use your dev-server port)
// Zerodha access tokens expire every day (~6 AM). "Connect Zerodha" logs in on
// Zerodha's page; the callback swaps the request token for the day's access token,
// which is kept in memory and in .zerodha-session.json (git-ignored) so a restart
// keeps it. KITE_ACCESS_TOKEN in .env is used if set (e.g. pasted by hand).
//
// Historical candles need a Kite Connect plan that includes historical data.
// Zerodha allows 3 historical requests a second, so calls are queued.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { NIFTY_SECTORS } from "@/lib/sector-charts/rotation";

const API = "https://api.kite.trade";
const SESSION_FILE = ".zerodha-session.json";

// Non-VITE_ variables in .env are not loaded into process.env by Vite, so load them here.
try { (process as { loadEnvFile?: (path?: string) => void }).loadEnvFile?.(".env"); } catch { /* no .env file */ }
const env = (k: string) => (process.env[k] ?? "").trim();
export const kiteApiKey = () => env("KITE_API_KEY");
const kiteSecret = () => env("KITE_API_SECRET");
export const kiteConfigured = () => !!kiteApiKey();
export const kiteLoginUrl = () => `https://kite.zerodha.com/connect/login?v=3&api_key=${encodeURIComponent(kiteApiKey())}`;

// ---- session (access token), kept across dev-server module reloads
type Session = { accessToken: string; userId: string; userName: string; savedAt: number };
const G = globalThis as { __kiteSession?: Session | null; __kiteSessionLoaded?: boolean };

async function session(): Promise<Session | null> {
  if (!G.__kiteSessionLoaded) {
    G.__kiteSessionLoaded = true;
    try { G.__kiteSession = JSON.parse(await readFile(SESSION_FILE, "utf8")) as Session; } catch { G.__kiteSession = null; }
    if (!G.__kiteSession && env("KITE_ACCESS_TOKEN")) G.__kiteSession = { accessToken: env("KITE_ACCESS_TOKEN"), userId: "", userName: "", savedAt: Date.now() };
  }
  return G.__kiteSession ?? null;
}
async function saveSession(s: Session | null) {
  G.__kiteSession = s;
  try { await writeFile(SESSION_FILE, JSON.stringify(s), "utf8"); } catch { /* read-only host: memory only */ }
}

export class KiteError extends Error {
  constructor(message: string, readonly kind: "config" | "session" | "permission" | "other") { super(message); }
}

// ---- rate limit: Zerodha allows 3 historical requests a second
let lastSlots: number[] = [];
async function historicalSlot() {
  for (;;) {
    const now = Date.now();
    lastSlots = lastSlots.filter(t => now - t < 1000);
    if (lastSlots.length < 3) { lastSlots.push(now); return; }
    await new Promise(r => setTimeout(r, 1000 - (now - lastSlots[0]!) + 5));
  }
}

async function kite<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  if (!kiteConfigured()) throw new KiteError("Add KITE_API_KEY and KITE_API_SECRET to .env, then restart the app", "config");
  const headers: Record<string, string> = { "X-Kite-Version": "3", ...(init.headers as Record<string, string> | undefined) };
  if (auth) {
    const s = await session();
    if (!s) throw new KiteError("Not connected to Zerodha: click Connect Zerodha", "session");
    headers["Authorization"] = `token ${kiteApiKey()}:${s.accessToken}`;
  }
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const text = await res.text();
  let body: { status?: string; message?: string; error_type?: string; data?: unknown } = {};
  try { body = JSON.parse(text); } catch { if (res.ok) return text as T; }
  if (!res.ok || body.status === "error") {
    const msg = body.message || `Zerodha returned ${res.status}`;
    if (res.status === 403 || body.error_type === "TokenException") {
      if (auth) await saveSession(null);
      throw new KiteError("Zerodha session expired: click Connect Zerodha", "session");
    }
    if (body.error_type === "PermissionException" || /permission/i.test(msg)) throw new KiteError(`Zerodha: ${msg} (historical data needs a Kite Connect plan with historical data)`, "permission");
    throw new KiteError(`Zerodha: ${msg}`, "other");
  }
  return body.data as T;
}

/** Swap the request token from the login redirect for the day's access token. */
export async function kiteCreateSession(requestToken: string) {
  if (!kiteSecret()) throw new KiteError("Add KITE_API_SECRET to .env, then restart the app", "config");
  const checksum = createHash("sha256").update(kiteApiKey() + requestToken + kiteSecret()).digest("hex");
  const data = await kite<{ access_token: string; user_id: string; user_name: string }>("/session/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ api_key: kiteApiKey(), request_token: requestToken, checksum }).toString(),
  }, false);
  const s: Session = { accessToken: data.access_token, userId: data.user_id, userName: data.user_name, savedAt: Date.now() };
  await saveSession(s);
  return { userId: s.userId, userName: s.userName };
}

/** Configured / connected state for the page (checks the token with Zerodha). */
export async function kiteStatus() {
  if (!kiteConfigured()) return { configured: false, connected: false, user: "", loginUrl: "", error: "Add KITE_API_KEY and KITE_API_SECRET to .env, then restart the app" };
  const s = await session();
  if (!s) return { configured: true, connected: false, user: "", loginUrl: kiteLoginUrl(), error: "" };
  try {
    const p = await kite<{ user_id: string; user_name: string }>("/user/profile");
    return { configured: true, connected: true, user: `${p.user_name} (${p.user_id})`, loginUrl: kiteLoginUrl(), error: "" };
  } catch (e) {
    return { configured: true, connected: false, user: "", loginUrl: kiteLoginUrl(), error: e instanceof Error ? e.message : String(e) };
  }
}

// ---- instruments: tradingsymbol → instrument_token, refreshed daily
type Instrument = { token: string; symbol: string; name: string; exchange: "NSE" | "BSE"; type: string; segment: string };
const G2 = globalThis as { __kiteInstruments?: { day: string; list: Instrument[] } };
const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

async function instruments(): Promise<Instrument[]> {
  if (G2.__kiteInstruments?.day === istToday()) return G2.__kiteInstruments.list;
  const list: Instrument[] = [];
  for (const ex of ["NSE", "BSE"] as const) {
    const csv = await kite<string>(`/instruments/${ex}`);
    const lines = String(csv).trim().split(/\r?\n/);
    const head = (lines[0] ?? "").split(",");
    const at = (f: string[], k: string) => f[head.indexOf(k)] ?? "";
    for (const line of lines.slice(1)) {
      const f = line.split(",").map(x => x.replace(/^"|"$/g, ""));
      const type = at(f, "instrument_type"), segment = at(f, "segment");
      if (type !== "EQ" && segment !== "INDICES") continue;
      list.push({ token: at(f, "instrument_token"), symbol: at(f, "tradingsymbol").toUpperCase(), name: at(f, "name").toUpperCase(), exchange: ex, type, segment });
    }
  }
  G2.__kiteInstruments = { day: istToday(), list };
  return list;
}

/** Index tickers used by the app (Yahoo style) → Zerodha index names. */
const INDEX_NAMES: Record<string, { exchange: "NSE" | "BSE"; names: string[] }> = {
  "^NSEI": { exchange: "NSE", names: ["NIFTY 50"] },
  "^CRSLDX": { exchange: "NSE", names: ["NIFTY 500"] },
  "^BSESN": { exchange: "BSE", names: ["SENSEX"] },
  "BSE-500.BO": { exchange: "BSE", names: ["BSE500", "BSE 500", "SNSX500"] },
  // Nifty sector indices (Sector overview's rotation chart)
  ...Object.fromEntries(NIFTY_SECTORS.map(ix => [ix.symbol, { exchange: "NSE" as const, names: [ix.kite, ix.kite.replace(" AND ", " & ")] }])),
};

/**
 * Find a stock or index. Stocks: the chosen exchange first, then the other one,
 * then NSE SME / trade-to-trade series (SYMBOL-SM, -ST, -BE). "SYMBOL.BO" is BSE-only.
 */
export async function kiteInstrument(symbol: string, exchange: "NSE" | "BSE"): Promise<Instrument> {
  const list = await instruments();
  const idx = INDEX_NAMES[symbol];
  if (idx) {
    const hit = list.find(i => i.segment === "INDICES" && i.exchange === idx.exchange && (idx.names.includes(i.symbol) || idx.names.includes(i.name)));
    if (hit) return hit;
    throw new KiteError(`Zerodha has no index ${idx.names[0]}`, "other");
  }
  const bseOnly = /\.BO$/.test(symbol), base = symbol.replace(/\.(NS|BO)$/, "").toUpperCase();
  const order: Array<"NSE" | "BSE"> = bseOnly ? ["BSE"] : exchange === "BSE" ? ["BSE", "NSE"] : ["NSE", "BSE"];
  for (const ex of order) {
    for (const s of [base, `${base}-SM`, `${base}-ST`, `${base}-BE`]) {
      const hit = list.find(i => i.type === "EQ" && i.exchange === ex && i.symbol === s);
      if (hit) return hit;
    }
  }
  throw new KiteError(`${symbol} is not listed on Zerodha`, "other");
}

const INTERVAL = { "1m": "minute", "5m": "5minute", "15m": "15minute", "30m": "30minute", "1d": "day" } as const;
/** Days of history per timeframe (Zerodha: up to 60 days per minute-candle request, 2000 for daily). */
const LOOKBACK_DAYS = { "1m": 7, "5m": 35, "15m": 35, "30m": 35, "1d": 730 } as const;
const fmt = (d: Date) => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " "); // IST "yyyy-mm-dd hh:mm:ss"

/** Candles from Zerodha; t is unix seconds. */
export async function kiteCandles(token: string, timeframe: keyof typeof INTERVAL, days: number = LOOKBACK_DAYS[timeframe]) {
  const to = new Date(), from = new Date(to.getTime() - days * 86400 * 1000);
  await historicalSlot();
  const data = await kite<{ candles: Array<[string, number, number, number, number, number]> }>(
    `/instruments/historical/${token}/${INTERVAL[timeframe]}?from=${encodeURIComponent(fmt(from))}&to=${encodeURIComponent(fmt(to))}`);
  return (data.candles ?? []).map(([ts, o, h, l, c, v]) => ({ t: Math.floor(Date.parse(ts) / 1000), o, h, l, c, v: v ?? 0 }));
}
