import type { Database } from "./database";

export type CoinGeckoMarket = {
  id: string;
  symbol: string;
  name: string;
  current_price: number | null;
  market_cap: number | null;
  total_volume: number | null;
  price_change_24h: number | null;
  price_change_percentage_7d_in_currency: number | null;
  price_change_percentage_30d_in_currency: number | null;
};

export type AssetMapping = {
  symbol: string;
  name: string | null;
  coingeckoId: string | null;
  mappingStatus: "matched" | "ambiguous" | "unknown";
  assetGroup: "BTC" | "ETH" | "Stablecoins" | "Altcoins" | "Wrapped" | "Other";
};

const demoBaseUrl = "https://api.coingecko.com/api/v3";

const canonicalMappings: Record<string, { id: string; name: string }> = {
  BTC: { id: "bitcoin", name: "Bitcoin" },
  LTC: { id: "litecoin", name: "Litecoin" },
  ETH: { id: "ethereum", name: "Ethereum" },
  UNI: { id: "uniswap", name: "Uniswap" },
  ADA: { id: "cardano", name: "Cardano" },
  USDT: { id: "tether", name: "Tether" },
  SXT: { id: "space-and-time", name: "Space and Time" },
  ETHW: { id: "ethereum-pow-iou", name: "EthereumPoW" },
};

function classifyAsset(symbol: string): AssetMapping["assetGroup"] {
  if (symbol === "BTC") return "BTC";
  if (symbol === "ETH") return "ETH";
  if (["USDT", "USDC", "DAI", "FDUSD", "TUSD"].includes(symbol)) return "Stablecoins";
  if (["ETHW", "WBTC", "WETH"].includes(symbol)) return "Wrapped";
  return "Altcoins";
}

function apiHeaders(): Record<string, string> {
  const key = process.env.COINGECKO_API_KEY;
  return key ? { "x-cg-demo-api-key": key } : {};
}

export function listAssetMappings(database: Database): AssetMapping[] {
  return (database.prepare(`
    SELECT symbol, name, coingecko_id, mapping_status, asset_group
    FROM asset
    ORDER BY symbol
  `).all() as Array<{
    symbol: string;
    name: string | null;
    coingecko_id: string | null;
    mapping_status: AssetMapping["mappingStatus"];
    asset_group: AssetMapping["assetGroup"];
  }>).map((row) => ({
    symbol: row.symbol,
    name: row.name,
    coingeckoId: row.coingecko_id,
    mappingStatus: row.mapping_status,
    assetGroup: row.asset_group,
  }));
}

export function setAssetMapping(
  database: Database,
  symbol: string,
  coingeckoId: string | null,
  name: string | null = null,
): AssetMapping {
  const normalizedSymbol = symbol.toUpperCase();
  const status = coingeckoId ? "matched" : "unknown";
  const updatedAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO asset (symbol, name, coingecko_id, asset_group, mapping_status, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(symbol) DO UPDATE SET
      name = excluded.name,
      coingecko_id = excluded.coingecko_id,
      mapping_status = excluded.mapping_status,
      asset_group = excluded.asset_group,
      updated_at = excluded.updated_at
  `).run(normalizedSymbol, name, coingeckoId, classifyAsset(normalizedSymbol), status, updatedAt);

  return {
    symbol: normalizedSymbol,
    name,
    coingeckoId,
    mappingStatus: status,
    assetGroup: classifyAsset(normalizedSymbol),
  };
}

export async function resolveAsset(
  database: Database,
  symbol: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AssetMapping> {
  const existing = database.prepare(
    "SELECT symbol, name, coingecko_id, mapping_status, asset_group FROM asset WHERE symbol = ?",
  ).get(symbol.toUpperCase()) as
    | {
        symbol: string;
        name: string | null;
        coingecko_id: string | null;
        mapping_status: AssetMapping["mappingStatus"];
        asset_group: AssetMapping["assetGroup"];
      }
    | undefined;

  if (existing?.mapping_status === "matched" && existing.coingecko_id) {
    return {
      symbol: existing.symbol,
      name: existing.name,
      coingeckoId: existing.coingecko_id,
      mappingStatus: "matched",
      assetGroup: existing.asset_group,
    };
  }

  const response = await fetchImpl(
    `${demoBaseUrl}/search?query=${encodeURIComponent(symbol)}`,
    { headers: apiHeaders() },
  );
  if (!response.ok) {
    throw new Error(`CoinGecko search failed (${response.status})`);
  }

  const body = await response.json() as {
    coins?: Array<{ id: string; symbol: string; name: string }>;
  };
  const matches = (body.coins ?? [])
    .filter((coin) => coin.symbol.toUpperCase() === symbol.toUpperCase());
  const canonical = canonicalMappings[symbol.toUpperCase()];
  const canonicalMatch = canonical
    ? matches.find((coin) => coin.id === canonical.id)
    : null;
  const exact = canonicalMatch ?? (matches.length === 1 ? matches[0] : null);

  if (exact) {
    return setAssetMapping(database, symbol, exact.id, exact.name);
  }

  const updatedAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO asset (symbol, name, coingecko_id, asset_group, mapping_status, updated_at)
    VALUES (?, NULL, NULL, ?, 'ambiguous', ?)
    ON CONFLICT(symbol) DO UPDATE SET
      name = NULL,
      coingecko_id = NULL,
      mapping_status = 'ambiguous',
      asset_group = excluded.asset_group,
      updated_at = excluded.updated_at
  `).run(symbol.toUpperCase(), classifyAsset(symbol), updatedAt);

  return {
    symbol: symbol.toUpperCase(),
    name: null,
    coingeckoId: null,
    mappingStatus: "ambiguous",
    assetGroup: classifyAsset(symbol),
  };
}

export async function fetchMarkets(
  database: Database,
  coinIds: string[],
  fetchImpl: typeof fetch = fetch,
  cacheMinutes = 15,
): Promise<CoinGeckoMarket[]> {
  const uniqueIds = [...new Set(coinIds.filter(Boolean))];
  if (uniqueIds.length === 0) return [];

  const cutoff = new Date(Date.now() - cacheMinutes * 60_000).toISOString();
  const placeholders = uniqueIds.map(() => "?").join(",");
  const cached = database.prepare(`
    SELECT coingecko_id, usd_price, usd_market_cap, usd_24h_volume, usd_change_24h,
      usd_change_7d, usd_change_30d
    FROM price
    WHERE coingecko_id IN (${placeholders})
      AND fetched_at >= ?
  `).all(...uniqueIds, cutoff) as Array<{
    coingecko_id: string;
    usd_price: string | null;
    usd_market_cap: string | null;
    usd_24h_volume: string | null;
    usd_change_24h: string | null;
    usd_change_7d: string | null;
    usd_change_30d: string | null;
  }>;

  const cachedIds = new Set(cached.map((row) => row.coingecko_id));
  const missingIds = uniqueIds.filter((id) => !cachedIds.has(id));
  const markets: CoinGeckoMarket[] = cached.map((row) => ({
    id: row.coingecko_id,
    symbol: "",
    name: "",
    current_price: row.usd_price === null ? null : Number(row.usd_price),
    market_cap: row.usd_market_cap === null ? null : Number(row.usd_market_cap),
    total_volume: row.usd_24h_volume === null ? null : Number(row.usd_24h_volume),
    price_change_24h: row.usd_change_24h === null ? null : Number(row.usd_change_24h),
    price_change_percentage_7d_in_currency: row.usd_change_7d === null ? null : Number(row.usd_change_7d),
    price_change_percentage_30d_in_currency: row.usd_change_30d === null ? null : Number(row.usd_change_30d),
  }));

  for (let index = 0; index < missingIds.length; index += 250) {
    const batch = missingIds.slice(index, index + 250);
    const url = new URL(`${demoBaseUrl}/coins/markets`);
    url.searchParams.set("vs_currency", "usd");
    url.searchParams.set("ids", batch.join(","));
    url.searchParams.set("price_change_percentage", "24h,7d,30d");
    url.searchParams.set("per_page", "250");
    url.searchParams.set("page", "1");

    const response = await fetchImpl(url.toString(), { headers: apiHeaders() });
    if (!response.ok) {
      throw new Error(`CoinGecko market request failed (${response.status})`);
    }
    const batchMarkets = await response.json() as CoinGeckoMarket[];
    markets.push(...batchMarkets);

    const fetchedAt = new Date().toISOString();
    const insert = database.prepare(`
      INSERT INTO price (
        coingecko_id, usd_price, usd_market_cap, usd_24h_volume, usd_change_24h,
        usd_change_7d, usd_change_30d, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(coingecko_id) DO UPDATE SET
        usd_price = excluded.usd_price,
        usd_market_cap = excluded.usd_market_cap,
        usd_24h_volume = excluded.usd_24h_volume,
        usd_change_24h = excluded.usd_change_24h,
        usd_change_7d = excluded.usd_change_7d,
        usd_change_30d = excluded.usd_change_30d,
        fetched_at = excluded.fetched_at
    `);
    for (const market of batchMarkets) {
      insert.run(
        market.id,
        market.current_price?.toString() ?? null,
        market.market_cap?.toString() ?? null,
        market.total_volume?.toString() ?? null,
        market.price_change_24h?.toString() ?? null,
        market.price_change_percentage_7d_in_currency?.toString() ?? null,
        market.price_change_percentage_30d_in_currency?.toString() ?? null,
        fetchedAt,
      );
    }
  }

  return markets;
}
