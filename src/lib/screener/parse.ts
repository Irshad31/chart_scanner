// Parsing Screener HTML (no DOM on the server, so plain regexes on its simple markup).
export type Company = {
  nse: string; // NSE symbol ("" if not on NSE)
  bse: string; // BSE trading symbol, e.g. SCAGRO
  bseCode: string; // BSE scrip code, e.g. 526081
  sme: boolean;
  industry: string;
  broadIndustry: string;
  resultDate: string;
  fetchedAt: number;
};
export type Row = { path: string; name: string; marketCap: number | null; pe: number | null; salesQtrVar: number | null; profitQtrVar: number | null; downPct: number | null };

export const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
export const num = (s: string | undefined) => { const n = parseFloat((s ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : null; };

// ---- screen pages: table rows, columns found by their header text
export function parseScreen(html: string) {
  const pages = Number(html.match(/Showing page \d+ of (\d+)/)?.[1] ?? 1);
  const headers = [...(html.match(/<tr[^>]*>([\s\S]*?)<\/tr>/)?.[1] ?? "").matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(m => text(m[1]!).toLowerCase());
  const col = (re: RegExp) => headers.findIndex(h => re.test(h));
  // Screener puts the unit first ("Rs.Cr. Mar Cap"), so match the name anywhere in the header.
  const ci = { mcap: col(/\bmar cap\b/), pe: col(/^p\/e\b/), sales: col(/qtr sales var/), profit: col(/qtr profit var/), down: col(/^down\b/) };
  const rows: Row[] = [];
  for (const m of html.matchAll(/<tr[^>]*data-row-company-id[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...m[1]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1]!);
    const link = m[1]!.match(/<a[^>]*href="(\/company\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const at = (i: number) => (i >= 0 ? num(text(cells[i] ?? "")) : null);
    rows.push({ path: link[1]!.replace(/&amp;/g, "&"), name: text(link[2]!), marketCap: at(ci.mcap), pe: at(ci.pe), salesQtrVar: at(ci.sales), profitQtrVar: at(ci.profit), downPct: at(ci.down) });
  }
  return { pages, rows };
}

// ---- company page: exchange symbols, SME flag, Industry, upcoming result date
export function parseCompany(html: string): Company {
  let nse = "", bse = "", bseCode = "", sme = false;
  for (const m of html.matchAll(/<a[^>]*href="(https:\/\/www\.(?:nse|bse)india\.com[^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const href = m[1]!.replace(/&amp;/g, "&"), label = text(m[2]!);
    const n = href.match(/nseindia\.com\/get-quotes\/equity\?symbol=([^&"]+)/);
    if (n && !nse) { nse = decodeURIComponent(n[1]!).toUpperCase(); if (/SME/i.test(label)) sme = true; }
    const b = href.match(/bseindia\.com\/stock-share-price\/[^/]+\/([^/]+)\/(\d+)\//);
    if (b && !bse) { bse = decodeURIComponent(b[1]!).toUpperCase(); bseCode = b[2]!; if (/SME/i.test(label)) sme = true; }
  }
  const cat = (title: string) => text(html.match(new RegExp(`title="${title}"[^>]*>([^<]*)<`))?.[1] ?? "");
  // The badge "Upcoming result date: <strong>12 Dec 2026</strong>"; if the date is not
  // in a <strong>, take the plain text after the label (as the browser script did).
  const badge = html.match(/Upcoming result date:?([\s\S]{0,200}?)<\/(?:span|div|p)>/)?.[1] ?? "";
  const result = (badge.match(/<strong[^>]*>([^<]+)</)?.[1] ?? text(badge)).trim();
  return { nse, bse, bseCode, sme, industry: cat("Industry"), broadIndustry: cat("Broad Industry"), resultDate: result, fetchedAt: Date.now() };
}

