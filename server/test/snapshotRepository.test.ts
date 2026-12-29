import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database";
import { getSnapshot, importSnapshot, listSnapshots } from "../src/snapshotRepository";
import type { StatementSnapshot } from "../src/statementParser";

function makeSnapshot(): StatementSnapshot {
  return {
    reportPeriod: { start: "2026-12-21", end: "2026-12-26" },
    reportDate: "2026-12-28",
    currency: "USD",
    openingValue: "1595.72",
    periodChange: "124.71",
    closingValue: "1720.43",
    wallets: {
      funding: "0.00",
      spotAndMargin: "0.74",
      futures: "0.00",
      options: "0.00",
      earn: "1719.69",
      stock: "0.00",
      alpha: "0.00",
    },
    holdings: [
      {
        symbol: "BTC",
        wallet: "Earn",
        quantity: "0.023987",
        quantityChange: "0.000001",
        beginningUsdValue: "1080.35",
        periodUsdChange: "103.24",
      },
    ],
  };
}

test("creates and atomically updates the same statement period", () => {
  const database = openDatabase(":memory:");
  const first = makeSnapshot();
  const created = importSnapshot(database, first);
  assert.equal(created.action, "created");
  assert.equal(created.holdingsImported, 1);

  const updatedSnapshot = makeSnapshot();
  updatedSnapshot.holdings = [
    ...updatedSnapshot.holdings,
    {
      symbol: "ETH",
      wallet: "Earn",
      quantity: "0.118111",
      quantityChange: "0.000013",
      beginningUsdValue: "175.65",
      periodUsdChange: "10.91",
    },
  ];

  const updated = importSnapshot(database, updatedSnapshot);
  assert.equal(updated.action, "updated");
  assert.equal(updated.holdingsImported, 2);
  assert.equal(listSnapshots(database).length, 1);

  const stored = getSnapshot(database, created.snapshotId) as {
    holdings: Array<{ symbol: string; wallet: string }>;
  };
  assert.deepEqual(stored.holdings.map((holding) => holding.symbol), ["BTC", "ETH"]);
  assert.deepEqual(stored.holdings.map((holding) => holding.wallet), ["Earn", "Earn"]);
  database.close();
});

test("reports and excludes invalid holding rows", () => {
  const database = openDatabase(":memory:");
  const snapshot = makeSnapshot();
  snapshot.holdings.push({
    symbol: "BAD!",
    wallet: "Unknown",
    quantity: "not-a-number",
    quantityChange: "0",
    beginningUsdValue: "0",
    periodUsdChange: "0",
  });

  const result = importSnapshot(database, snapshot);
  assert.equal(result.holdingsImported, 1);
  assert.equal(result.badRows.length, 2);
  assert.match(result.badRows.join(" "), /Invalid symbol/);
  assert.match(result.badRows.join(" "), /Invalid quantity/);
  database.close();
});
