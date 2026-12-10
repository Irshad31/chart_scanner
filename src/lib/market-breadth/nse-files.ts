// NSE's own files for the Market breadth page (server-side only):
// - Daily bhavcopy (every NSE-listed security's OHLC for one day), cached on disk
//   under .cache/nse/bhav/ so each day is downloaded once.
// - The full lists of listed equities (main board EQUITY_L + SME), refreshed daily.
// - Nifty 100 / Midcap 150 / Smallcap 250 / Microcap 250 members, for the segment table.
// nsearchives.nseindia.com and niftyindices.com may refuse requests from cloud servers;
// from a home or office connection they usually work.

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const HEADERS = { "User-Agent": UA, Accept: "*/*", "Accept-Language": "en-US,en;q=0.9", Referer: "https://www.nseindia.com/" };
const CACHE_DIR = ".cache/nse";
const DAY_MS = 86_400_000;

/** Series kept from the bhavcopy: main-board equity (EQ, BE, BZ) and SME (SM, ST). */
export const EQUITY_SERIES = new Set(["EQ", "BE", "BZ", "SM", "ST"]);

/** One stock on one day: [symbol, series, open, high, low, close, previous close (NSE-adjusted on ex-dates), volume]. */
export type BhavRow = [string, string, number, number, number, number, number, number];
export type BhavDay = { date: string; rows: BhavRow[] }; // date as YYYY-MM-DD (as saved on disk)
/** One day in memory: column arrays (about 6 years of days are kept, so no per-row objects). */
export type DayCols = { date: string; sym: string[]; h: Float32Array; l: Float32Array; c: Float32Array; p: Float32Array };

async function fsx() {
  try { return { fs: await import("node:fs/promises"), path: await import("node:path") }; }
  catch { throw new Error("Market breadth needs the app running locally (npm run dev): it caches NSE files on disk"); }
}

async function get(url: string, ms = 20_000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { headers: HEADERS, signal: ctrl.signal }); } finally { clearTimeout(t); }
}

async function readJson<T>(file: string): Promise<T | null> {
  const { fs } = await fsx();
  try { return JSON.parse(await fs.readFile(file, "utf8")) as T; } catch { return null; }
}
async function writeJson(file: string, data: unknown) {
  const { fs, path } = await fsx();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data), "utf8");
}

/** The first file of a zip archive, as text (bhavcopy zips hold one CSV). */
async function unzipFirst(buf: Buffer): Promise<string> {
  const { inflateRawSync } = await import("node:zlib");
  // End of central directory: signature 0x06054b50, within the last 64 KB.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Not a zip file");
  const cd = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new Error("Bad zip directory");
  const method = buf.readUInt16LE(cd + 10), size = buf.readUInt32LE(cd + 20), local = buf.readUInt32LE(cd + 42);
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + size);
  if (method === 0) return data.toString("utf8");
  if (method === 8) return inflateRawSync(data).toString("utf8");
  throw new Error(`Unsupported zip compression ${method}`);
}

/** Splits one CSV line (handles quoted fields). */
function csvFields(line: string): string[] {
  const out: string[] = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim());
}

// Column names: the current format (from 8 Jul 2024) and the older "cmDDMONYYYYbhav" one.
const COLS_NEW = { sym: "TckrSymb", ser: "SctySrs", o: "OpnPric", h: "HghPric", l: "LwPric", c: "ClsPric", p: "PrvsClsgPric", v: "TtlTradgVol" };
const COLS_OLD = { sym: "SYMBOL", ser: "SERIES", o: "OPEN", h: "HIGH", l: "LOW", c: "CLOSE", p: "PREVCLOSE", v: "TOTTRDQTY" };

function parseBhav(csv: string, date: string): BhavDay {
  const lines = csv.split(/\r?\n/).filter(Boolean);
  const head = csvFields(lines[0] ?? "");
  const names = head.includes(COLS_NEW.sym) ? COLS_NEW : COLS_OLD;
  const col = (n: string) => { const i = head.indexOf(n); if (i < 0) throw new Error(`Bhavcopy has no ${n} column`); return i; };
  const iSym = col(names.sym), iSer = col(names.ser), iO = col(names.o), iH = col(names.h), iL = col(names.l), iC = col(names.c), iP = col(names.p), iV = col(names.v);
  const rows: BhavRow[] = [];
  for (const line of lines.slice(1)) {
    const f = line.split(","); // no quoted fields in the columns used
    const ser = f[iSer] ?? "";
    if (!EQUITY_SERIES.has(ser)) continue;
    const c = Number(f[iC]), p = Number(f[iP]);
    if (!(c > 0) || !(p > 0)) continue;
    rows.push([f[iSym]!, ser, Number(f[iO]) || c, Number(f[iH]) || c, Number(f[iL]) || c, c, p, Number(f[iV]) || 0]);
  }
  return { date, rows };
}

const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
const isoOf = (compact: string) => `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
const bhavFile = (compact: string) => `${CACHE_DIR}/bhav/${compact}.json`;

/** Weekdays (YYYYMMDD) from `calendarDays` ago up to today (IST), oldest first. */
export function weekdaysBack(calendarDays: number): string[] {
  const nowIst = new Date(Date.now() + 5.5 * 3600_000), out: string[] = [];
  for (let i = calendarDays; i >= 0; i--) {
    const d = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate()) - i * DAY_MS);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(ymd(d));
  }
  return out;
}

/** Which of these days are not on disk yet (neither a bhavcopy nor a known holiday). */
export async function missingDays(days: string[]): Promise<string[]> {
  const { fs } = await fsx();
  const have = new Set<string>();
  try { for (const f of await fs.readdir(`${CACHE_DIR}/bhav`)) have.add(f.replace(/\.json$/, "")); } catch { /* none yet */ }
  return days.filter(d => !have.has(d));
}

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** The day's file in the current format, then the older archive (days before 8 Jul 2024 only exist there). */
async function getBhavZip(compact: string): Promise<Response> {
  const res = await get(`https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${compact}_F_0000.csv.zip`);
  if (res.ok || compact >= "20240708") return res;
  const y = compact.slice(0, 4), m = MON[Number(compact.slice(4, 6)) - 1]!, d = compact.slice(6, 8);
  return get(`https://nsearchives.nseindia.com/content/historical/EQUITIES/${y}/${m}/cm${d}${m}${y}bhav.csv.zip`);
}

/**
 * Downloads one day's bhavcopy to disk. Returns "ok", "absent" (NSE refused it: a holiday, or NSE
 * blocking us; see markHolidays), "pending" (a recent file not published yet) or "failed".
 */
export async function downloadBhav(compact: string): Promise<"ok" | "absent" | "pending" | "failed"> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await getBhavZip(compact);
      if (res.status === 404 || res.status === 403) {
        // A missing file older than 3 days is a holiday; recent ones may simply not be out yet.
        const age = (Date.now() - Date.parse(isoOf(compact))) / DAY_MS;
        return age < 3 ? "pending" : "absent";
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const day = parseBhav(await unzipFirst(Buffer.from(await res.arrayBuffer())), isoOf(compact));
      if (!day.rows.length) throw new Error("empty bhavcopy");
      await writeJson(bhavFile(compact), day);
      return "ok";
    } catch { /* retry once */ }
  }
  return "failed";
}

/**
 * NSE answers both a holiday's file and a blocked request (too many downloads) with 403
 * "Access Denied", so absent days are saved as holidays only if a known trading day's file
 * still downloads right now. Returns false (nothing saved) while NSE is refusing us.
 */
export async function markHolidays(days: string[]): Promise<boolean> {
  if (!days.length) return true;
  try {
    const res = await get("https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_20250102_F_0000.csv.zip");
    if (!res.ok) return false;
    await res.arrayBuffer();
  } catch { return false; }
  await Promise.all(days.map(d => writeJson(bhavFile(d), { date: isoOf(d), holiday: true })));
  return true;
}

/** Every cached trading day (holidays skipped), oldest first, as compact columns. */
export async function readBhavDays(days: string[]): Promise<DayCols[]> {
  const out: DayCols[] = [], names = new Map<string, string>(); // one string per symbol across all days
  const intern = (s: string) => names.get(s) ?? (names.set(s, s), s);
  for (const d of days) {
    const j = await readJson<BhavDay & { holiday?: boolean }>(bhavFile(d));
    if (!j || j.holiday || !j.rows?.length) continue;
    const n = j.rows.length, day: DayCols = { date: j.date, sym: new Array<string>(n), h: new Float32Array(n), l: new Float32Array(n), c: new Float32Array(n), p: new Float32Array(n) };
    j.rows.forEach((r, i) => { day.sym[i] = intern(r[0]); day.h[i] = r[3]; day.l[i] = r[4]; day.c[i] = r[5]; day.p[i] = r[6]; });
    out.push(day);
  }
  return out;
}

// ---------------------------------------------------------------- lists (cached one day)

async function cachedText(name: string, url: string): Promise<string> {
  const file = `${CACHE_DIR}/lists/${name}.json`;
  const hit = await readJson<{ at: number; text: string }>(file);
  if (hit && Date.now() - hit.at < DAY_MS) return hit.text;
  try {
    const res = await get(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length < 100) throw new Error("empty file");
    await writeJson(file, { at: Date.now(), text });
    return text;
  } catch (e) {
    if (hit) return hit.text; // stale beats nothing
    throw new Error(`Could not download ${name} from NSE (${e instanceof Error ? e.message : "error"})`);
  }
}

export type ListedStock = { symbol: string; name: string; board: "main" | "sme" };

/** Every equity listed on NSE: main board (EQUITY_L) and SME (SME_EQUITY_L). */
export async function listedEquities(): Promise<ListedStock[]> {
  const parse = (text: string, board: ListedStock["board"]) => {
    const lines = text.split(/\r?\n/).filter(Boolean), head = csvFields(lines[0] ?? "").map(h => h.toUpperCase());
    const iS = head.indexOf("SYMBOL"), iN = head.findIndex(h => h.startsWith("NAME"));
    return lines.slice(1).map(l => csvFields(l)).filter(f => f[iS]).map(f => ({ symbol: f[iS]!, name: f[iN] ?? f[iS]!, board }));
  };
  const [main, sme] = await Promise.all([
    cachedText("EQUITY_L", "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv"),
    cachedText("SME_EQUITY_L", "https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv"),
  ]);
  return [...parse(main, "main"), ...parse(sme, "sme")];
}

export const SEGMENTS = [
  { key: "large", label: "Large · Nifty 100", file: "ind_nifty100list" },
  { key: "mid", label: "Mid · Midcap 150", file: "ind_niftymidcap150list" },
  { key: "small", label: "Small · Smallcap 250", file: "ind_niftysmallcap250list" },
  { key: "micro", label: "Micro · Microcap 250", file: "ind_niftymicrocap250_list" },
] as const;
export type SegmentKey = (typeof SEGMENTS)[number]["key"];

/** Symbol → market-cap segment, from the current Nifty index member lists. Missing lists are skipped. */
export async function segmentMembers(): Promise<Map<string, SegmentKey>> {
  const out = new Map<string, SegmentKey>();
  await Promise.all(SEGMENTS.map(async s => {
    try {
      const text = await cachedText(s.file, `https://niftyindices.com/IndexConstituent/${s.file}.csv`);
      const lines = text.split(/\r?\n/).filter(Boolean), iS = csvFields(lines[0] ?? "").findIndex(h => h.toLowerCase() === "symbol");
      for (const l of lines.slice(1)) { const sym = csvFields(l)[iS]; if (sym && !out.has(sym)) out.set(sym, s.key); }
    } catch { /* table shows the segments that loaded */ }
  }));
  return out;
}
