import assert from "node:assert/strict";
import test from "node:test";
import { parseStatementText } from "../src/statementParser";

const sampleText = `
ACCOUNT STATEMENT
Report Date
2026/12/28
Report Period
December 21, 2026 - December 26, 2026 Summary for your account
Your opening total account value: 1,595.72 USD
Change value: 124.71 USD
Total Account Value (Net of Debt): 1,720.43 USD
Funding
0.00 USD
Spot & Margin
0.74 USD
Futures
0.00 USD
Options
0.00 USD
Earn
1,719.69 USD
Stock
0.00 USD
Alpha
0.00 USD
Asset Allocation Your Consolidated Top 10 Assets
BTC
Bitcoin 0.023987 0.023987 / 0.000001 $49,343.150000 $45,039.830000 / $4,303.320000 $1,183.59 $1,080.35 / $103.24
ETH
Ethereum 0.118111 0.118098 / 0.000013 $1,579.520000 $1,487.330000 / $92.190000 $186.56 $175.65 / $10.91
Earn Top 10 Holdings
BTC
Bitcoin 0.023987 0.023987 / 0.000001 $49,343.150000 $45,039.830000 / $4,303.320000 $1,183.59 $1,080.35 / $103.24
ETH
Ethereum 0.118111 0.118098 / 0.000013 $1,579.520000 $1,487.330000 / $92.190000 $186.56 $175.65 / $10.91
Spot Top 10 Holdings
Page 4 /25
`;

test("parses a made-up statement into privacy-safe snapshot data", () => {
  const snapshot = parseStatementText(sampleText);

  assert.equal(snapshot.reportPeriod.start, "2026-12-21");
  assert.equal(snapshot.reportPeriod.end, "2026-12-26");
  assert.equal(snapshot.reportDate, "2026-12-28");
  assert.equal(snapshot.openingValue, "1595.72");
  assert.equal(snapshot.periodChange, "124.71");
  assert.equal(snapshot.closingValue, "1720.43");
  assert.deepEqual(snapshot.holdings, [
    {
      symbol: "BTC",
      wallet: "Earn",
      quantity: "0.023987",
      quantityChange: "0.000001",
      beginningUsdValue: "1080.35",
      periodUsdChange: "103.24",
    },
    {
      symbol: "ETH",
      wallet: "Earn",
      quantity: "0.118111",
      quantityChange: "0.000013",
      beginningUsdValue: "175.65",
      periodUsdChange: "10.91",
    },
  ]);
});
