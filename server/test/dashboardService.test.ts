import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateDashboard,
  calculateStressTest,
  defaultStressAssumptions,
  type DashboardSnapshot,
} from "../src/dashboardService";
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

function position(symbol: string, wallet: string, usdValue: number | null) {
  return {
    symbol,
    wallet,
    usdValue,
    marketCap: 1_000_000,
    usd24hVolume: 50_000,
    usdChange7d: -2,
    usdChange30d: 4,
  };
}

test("calculates allocation concentration stablecoin and statement changes", () => {
  const dashboard = calculateDashboard(
    snapshot,
    [
      position("BTC", "Earn", 100),
      position("USDT", "Spot & Margin", 25),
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
  assert.deepEqual(dashboard.risk.warnings, [
    "Largest holding exceeds 50% of priced portfolio value",
    "Top three holdings exceed 50% of priced portfolio value",
  ]);
  assert.equal(dashboard.risk.positions[0].marketCap, 1_000_000);
  assert.equal(dashboard.risk.positions[0].usdChange7d, -2);
  assert.equal(dashboard.risk.stressTest.currentValue, 125);
  assert.equal(dashboard.risk.stressTest.stressedValue, 85);
  assert.equal(dashboard.risk.stressTest.impactUsd, -40);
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
      position("BTC", "Earn", 100),
      position("USDT", "Spot & Margin", 25),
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
      position("BTC", "Earn", null),
      position("USDT", "Spot & Margin", 0),
    ],
    mappings,
  );

  assert.equal(dashboard.currentValue, 0);
  assert.equal(dashboard.concentration.hhi, 0);
  assert.equal(dashboard.concentration.topThreeShare, 0);
  assert.equal(dashboard.stablecoinShare, 0);
  assert.equal(dashboard.statementValue.changePercentage, 0);
  assert.equal(dashboard.risk.stressTest.currentValue, 0);
  assert.equal(dashboard.risk.stressTest.stressedValue, 0);
  assert.equal(dashboard.risk.unpricedPositionCount, 1);
  assert.equal(dashboard.risk.warnings.length, 1);
});

test("applies editable group shocks and excludes unpriced positions", () => {
  const assumptions = { ...defaultStressAssumptions, BTC: -25, Stablecoins: -5 };
  const stress = calculateStressTest(
    [
      { assetGroup: "BTC", usdValue: 200 },
      { assetGroup: "Stablecoins", usdValue: 100 },
      { assetGroup: "Altcoins", usdValue: null },
    ],
    assumptions,
  );

  assert.equal(stress.currentValue, 300);
  assert.equal(stress.stressedValue, 245);
  assert.equal(stress.impactUsd, -55);
  assert.equal(stress.impactPercentage, -18.333333333333332);
  assert.equal(stress.unpricedPositionCount, 1);
});

test("rejects stress shocks outside the supported range", () => {
  assert.throws(
    () => calculateStressTest(
      [{ assetGroup: "BTC", usdValue: 1 }],
      { ...defaultStressAssumptions, BTC: -101 },
    ),
    /must be between -100 and 100/,
  );
});
