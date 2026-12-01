/// <reference types="node" />
// Run: node --test src/lib/screener/parse.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuarters } from "./parse.ts";

const DATES = ["2024-06-30", "2024-09-30", "2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
const row = (label: string, cells: string[], attrs = "") =>
  `<tr class="stripe"${attrs}><td class="text"><button class="button-plain">${label}&nbsp;<span class="blue-icon">+</span></button></td>${cells.map(c => `<td class=""> ${c} </td>`).join("")}</tr>`;
const page = (salesLabel: string) => `<html><section id="quarters" class="card"><h2>Quarterly Results</h2><table class="data-table"><thead><tr><th class="text"></th>
${DATES.map(d => `<th class="" data-date-key="${d}"> x </th>`).join("")}</tr></thead><tbody>
${row(salesLabel, ["3,207", "2,507", "3,063", "3,244", "3,434", "3,388", "3,256", "3,264", "6,047", "4,247"])}
<tr class="compact" data-sales-growth hidden><td class="text ink-600">YoY Sales growth</td>${DATES.map(() => `<td> +6% </td>`).join("")}</tr>
${row("Expenses", DATES.map(() => "100"))}
${row("Net Profit", ["340", "-12", "300", "310", "330", "320", "350", "360", "1,200", "410"])}
</tbody></table></section><section id="profit-loss"><table><tr><td class="text">Sales</td><td>999</td></tr></table></section></html>`;

test("parseQuarters keeps the last 9 quarters of sales and net profit, oldest first", () => {
  const q = parseQuarters(page("Sales"));
  assert.equal(q.length, 9);
  assert.equal(q[0]!.q, "2024-09-30");
  assert.deepEqual(q.at(-1), { q: "2026-09-30", sales: 4247, pat: 410 });
  assert.equal(q[0]!.pat, -12);
  assert.equal(q[7]!.sales, 6047);
});

test("parseQuarters reads banks' Revenue row as sales", () => {
  const q = parseQuarters(page("Revenue"));
  assert.equal(q.at(-1)!.sales, 4247);
});

test("parseQuarters returns [] when the page has no quarterly table", () => {
  assert.deepEqual(parseQuarters("<html></html>"), []);
});
