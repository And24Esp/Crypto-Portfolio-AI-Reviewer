import assert from "node:assert/strict";
import test from "node:test";
import { calculateDashboard, type DashboardSnapshot } from "../src/dashboardService";
import type { AssetMapping } from "../src/coingeckoService";

const mappings: AssetMapping[] = [
  {
    symbol: "BTC",
    name: "Bitcoin",
    coingeckoId: "bitcoin",
    mappingStatus: "matched",
    assetGroup: "BTC",
  },
  {
    symbol: "USDT",
    name: "Tether",
    coingeckoId: "tether",
    mappingStatus: "matched",
    assetGroup: "Stablecoins",
  },
];

const snapshot: DashboardSnapshot = {
  id: 2,
  reportPeriod: { start: "2026-12-21", end: "2026-12-26" },
  openingValue: "100",
  periodChange: "25",
  closingValue: "125",
  holdings: [
    {
      symbol: "BTC",
      wallet: "Earn",
      quantity: "0.02",
      quantityChange: "0.01",
      beginningUsdValue: "50",
      periodUsdChange: "20",
    },
    {
      symbol: "USDT",
      wallet: "Spot & Margin",
      quantity: "25",
      quantityChange: "5",
      beginningUsdValue: "25",
      periodUsdChange: "5",
    },
  ],
};

test("calculates allocation concentration stablecoin and statement changes", () => {
  const dashboard = calculateDashboard(
    snapshot,
    [
      { symbol: "BTC", wallet: "Earn", usdValue: 100 },
      { symbol: "USDT", wallet: "Spot & Margin", usdValue: 25 },
    ],
    mappings,
  );

  assert.equal(dashboard.currentValue, 125);
  assert.equal(dashboard.allocation[0].name, "BTC");
  assert.equal(dashboard.allocation[0].percentage, 80);
  assert.equal(dashboard.walletAllocation[0].name, "Earn");
  assert.equal(dashboard.stablecoinShare, 20);
  assert.equal(dashboard.concentration.largestHolding?.symbol, "BTC");
  assert.equal(dashboard.concentration.largestHolding?.percentage, 80);
  assert.equal(dashboard.concentration.topThreeShare, 100);
  assert.equal(dashboard.statementValue.change, 25);
  assert.equal(dashboard.statementValue.changePercentage, 25);
});

test("calculates prior snapshot and holding changes", () => {
  const previous: DashboardSnapshot = {
    ...snapshot,
    id: 1,
    reportPeriod: { start: "2026-12-14", end: "2026-12-20" },
    openingValue: "80",
    periodChange: "20",
    closingValue: "100",
    holdings: [
      {
        symbol: "BTC",
        wallet: "Earn",
        quantity: "0.01",
        quantityChange: "0",
        beginningUsdValue: "50",
        periodUsdChange: "10",
      },
    ],
  };

  const dashboard = calculateDashboard(
    snapshot,
    [
      { symbol: "BTC", wallet: "Earn", usdValue: 100 },
      { symbol: "USDT", wallet: "Spot & Margin", usdValue: 25 },
    ],
    mappings,
    previous,
  );

  assert.equal(dashboard.periodChange?.absolute, 25);
  assert.equal(dashboard.periodChange?.percentage, 25);
  assert.deepEqual(
    dashboard.holdingChanges.map((change) => ({
      symbol: change.symbol,
      previousQuantity: change.previousQuantity,
      quantityChange: change.quantityChange,
    })),
    [
      { symbol: "BTC", previousQuantity: "0.01", quantityChange: 0.01 },
      { symbol: "USDT", previousQuantity: null, quantityChange: 25 },
    ],
  );
});

test("handles zero-value and unpriced positions without division errors", () => {
  const dashboard = calculateDashboard(
    {
      ...snapshot,
      openingValue: "0",
      closingValue: "0",
    },
    [
      { symbol: "BTC", wallet: "Earn", usdValue: null },
      { symbol: "USDT", wallet: "Spot & Margin", usdValue: 0 },
    ],
    mappings,
  );

  assert.equal(dashboard.currentValue, 0);
  assert.equal(dashboard.concentration.hhi, 0);
  assert.equal(dashboard.concentration.topThreeShare, 0);
  assert.equal(dashboard.stablecoinShare, 0);
  assert.equal(dashboard.statementValue.changePercentage, 0);
});
