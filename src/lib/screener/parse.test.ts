import { test } from "node:test";
import assert from "node:assert/strict";
import { parseScreen } from "./parse.ts";

// The screen table as Screener serves it: units come before the column name ("Rs.Cr. Mar Cap").
const html = `
<p>Showing page 1 of 44</p>
<table><tr><th>S.No.</th><th>Company</th><th>Rs. <span>CMP</span></th><th>P/E</th><th><span>Rs.Cr.</span> Mar Cap</th><th>Div Yld</th>
<th>Rs.Cr. NP Qtr</th><th>Qtr Profit Var</th><th>Rs.Cr. Sales Qtr</th><th>Qtr Sales Var</th><th>ROCE</th><th>Rs. 200 DMA</th><th>Down</th></tr>
<tr data-row-company-id="1"><td>1.</td><td><a href="/company/ALUFLUOR/" target="_blank">Alufluoride</a></td><td>512.3</td><td>18.2</td><td>1,234.56</td><td>0.4</td>
<td>9.1</td><td>91.0</td><td>60.2</td><td>16.0</td><td>22.1</td><td>420.0</td><td>11.0</td></tr>
</table>`;

test("parseScreen reads market cap (header with the unit in front: Rs.Cr. Mar Cap) and P/E", () => {
  const { pages, rows } = parseScreen(html);
  assert.equal(pages, 44);
  assert.deepEqual(rows, [{ path: "/company/ALUFLUOR/", name: "Alufluoride", marketCap: 1234.56, pe: 18.2, salesQtrVar: 16, profitQtrVar: 91, downPct: 11 }]);
});
