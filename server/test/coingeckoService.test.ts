import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/database";
import { fetchMarkets, resolveAsset, setAssetMapping } from "../src/coingeckoService";

test("exact symbol search persists a CoinGecko mapping", async () => {
  const database = openDatabase(":memory:");
  const mapping = await resolveAsset(database, "BTC", async () =>
    new Response(JSON.stringify({
      coins: [{ id: "bitcoin", symbol: "BTC", name: "Bitcoin" }],
    }), { status: 200 }),
  );

  assert.equal(mapping.coingeckoId, "bitcoin");
  assert.equal(mapping.mappingStatus, "matched");
  assert.equal(mapping.assetGroup, "BTC");
  database.close();
});

test("ambiguous symbol searches remain unknown", async () => {
  const database = openDatabase(":memory:");
  const mapping = await resolveAsset(database, "ZZZ", async () =>
    new Response(JSON.stringify({
      coins: [
        { id: "ethereum", symbol: "ETH", name: "Ethereum" },
        { id: "eth-token", symbol: "ETH", name: "ETH Token" },
      ],
    }), { status: 200 }),
  );

  assert.equal(mapping.coingeckoId, null);
  assert.equal(mapping.mappingStatus, "ambiguous");
  database.close();
});

test("manual mapping can confirm an asset", () => {
  const database = openDatabase(":memory:");
  setAssetMapping(database, "SXT", "space-and-time", "Space and Time");
  const mapping = setAssetMapping(database, "SXT", "space-and-time", "Space and Time");
  assert.equal(mapping.mappingStatus, "matched");
  assert.equal(mapping.assetGroup, "Altcoins");
  database.close();
});

test("market fetch stores and batches USD data", async () => {
  const database = openDatabase(":memory:");
  const markets = await fetchMarkets(database, ["bitcoin", "ethereum"], async () =>
    new Response(JSON.stringify([
      {
        id: "bitcoin",
        symbol: "btc",
        name: "Bitcoin",
        current_price: 50000,
        market_cap: 990000000000,
        total_volume: 30000000000,
        price_change_24h: 100,
        price_change_percentage_7d_in_currency: 2,
        price_change_percentage_30d_in_currency: 5,
      },
    ]), { status: 200 }),
  );

  assert.equal(markets.length, 1);
  assert.equal(markets[0].current_price, 50000);
  database.close();
});
