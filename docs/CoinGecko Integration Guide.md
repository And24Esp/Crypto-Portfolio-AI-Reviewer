# CoinGecko Integration Guide

This guide describes how Crypto Portfolio AI Reviewer currently uses CoinGecko and how to maintain or extend that integration. It focuses on the implemented Demo API workflow; check CoinGecko's current documentation, plan limits, and licensing before relying on any provider details.

## How the integration works

Crypto Portfolio AI Reviewer uses CoinGecko's aggregated API v3 for asset identification and current market data:

1. A dashboard or pricing request reads the selected snapshot's ticker symbols.
2. The server resolves each ticker to a CoinGecko coin ID. Confirmed mappings are stored locally and reused.
3. The server requests USD markets for matched IDs, using cached records when they are less than 15 minutes old and batching uncached IDs.
4. Current market prices are multiplied by the snapshot quantities on the server. The dashboard calculates allocation and risk metrics from the resulting position values.
5. Assets with no reliable match or price remain unknown/unpriced and are excluded from priced totals rather than assigned a guessed price.

The relevant implementation is:

- `server/src/coingeckoService.ts` — search, ticker-to-ID mapping, asset groups, market fetching, and SQLite price cache.
- `server/src/index.ts` — dashboard, asset-mapping, and pricing routes, plus the CoinGecko candidate-symbol list used by AI review.
- `server/src/dashboardService.ts` — allocation and risk calculations using market data.
- `server/test/coingeckoService.test.ts` — mapping, ambiguity, manual confirmation, and market-fetch tests.

The existing [CoinGecko API notes](./About%20Coingecko%20API.md) provide broader endpoint examples. This guide explains the narrower integration in this app.

## Configuration and plans

The server reads `COINGECKO_API_KEY` from the repository-root `.env` file. Copy `.env.example` to `.env` and replace the placeholder value. The current service uses:

```text
Base URL: https://api.coingecko.com/api/v3
Demo authentication header: x-cg-demo-api-key
```

The key is only used by the server. `apiHeaders()` omits the header when the environment variable is not set, so behavior then depends on the provider's unauthenticated access and limits. For reliable use, configure the correct key and plan. A Pro key requires a different API base URL and authentication header; do not use a Pro key with the Demo URL.

Rate limits, endpoint access, commercial usage, and attribution requirements vary by plan and may change. Do not treat limits written in older project notes as a guarantee. Check the current [CoinGecko API documentation](https://docs.coingecko.com/), account dashboard, [pricing](https://www.coingecko.com/en/api/pricing), and applicable licensing/attribution rules before changing plans or sharing the application.

Never commit `.env` or include its contents in screenshots, logs, issues, or support requests. If a key is exposed, revoke or rotate it with CoinGecko and replace the local value.

## Ticker resolution and manual mappings

The app stores mappings by uppercase ticker in the local `asset` table, including CoinGecko ID, name, group, mapping status, and update time.

When a ticker has a saved `matched` mapping, it is reused without a new search. Otherwise, the service calls:

```text
GET /search?query={ticker}
```

It filters search results to exact, case-insensitive symbol matches. A small code-level canonical list handles selected symbols when that canonical ID appears among the matches. Otherwise, a unique exact-symbol match is accepted. Zero or multiple exact matches are marked `ambiguous` with no CoinGecko ID, and are not priced automatically. Since only confirmed matches are reused, ambiguous and unknown tickers may be searched again on later requests.

The API exposes:

- `GET /api/assets` — list saved mappings.
- `PUT /api/assets/:symbol` — set a mapping with `{ "coingeckoId": "...", "name": "..." }`; send an empty ID to clear it.

Manually entered CoinGecko IDs are currently saved without a CoinGecko verification request. Before confirming one, use CoinGecko's website/API to check that its ID identifies the intended asset. A ticker alone is not a globally unique identifier and should not be used as a substitute for the coin ID.

Asset groups are inferred from a small code-level ticker classification. Current rules identify BTC, ETH, a short stablecoin list, and a short wrapped-token list; other symbols default to `Altcoins`. Manual mapping does not currently let you set the group.

## Market data and cache

For matched IDs, the service calls:

```text
GET /coins/markets
```

with USD currency, the matched coin IDs, and requested 24-hour, 7-day, and 30-day price-change fields. Uncached IDs are deduplicated and requested in batches of up to 250 IDs.

The response fields used by the app include:

- Current USD price, used to estimate the value of the snapshot quantity.
- USD market capitalization and 24-hour volume.
- 24-hour price change and 7-/30-day percentage changes.

Market data is cached in the local SQLite `price` table by CoinGecko ID for 15 minutes. Prices are shared across snapshots because the cache is keyed by coin ID, not snapshot. Each successful market response updates the cached market fields and fetch time. Provider values missing from a response remain unavailable; they should not be interpreted as zero.

`GET /api/dashboard/:id` obtains mappings and market data while building the dashboard. `POST /api/pricing/snapshot/:id` returns a priced position list, total, unknown symbols, and a warning when any assets are unpriced.

## Candidate symbols for AI review

The AI review flow separately calls `/coins/markets` for the top 25 assets ordered by market capitalization, removes symbols already held, deduplicates the remaining tickers, and passes those symbols to the AI review as discovery candidates. This list is a set of symbols, not a detailed market research package.

That candidate fetch currently uses the Demo API base URL and key if configured. If the request fails or returns an error, the helper currently returns an empty candidate list. It does not cache candidate data. Therefore, an empty discovery list can mean either that there are no candidates after filtering or that the upstream fetch failed; diagnostics for this path can be improved in a future change.

## Privacy and data boundaries

The CoinGecko search call sends an unresolved ticker. Market calls send resolved CoinGecko IDs. The AI candidate call requests public market data and sends no user portfolio holdings to CoinGecko.

Snapshot quantities and account statement data stay in the local server/database for valuation. The app does not send the PDF, account ID, email, wallet address, or snapshot quantities to CoinGecko. The market provider's response is combined with local quantities on the server.

This is not a statement that CoinGecko receives no metadata: API requests necessarily reveal request IP/network metadata and the requested ticker/coin IDs. Keep the key server-side and review provider terms before making the app multi-user or public.

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| `CoinGecko search failed (401)` | Check that the key is present, active, and sent with the correct Demo/Pro base URL and header. |
| `CoinGecko search failed (429)` | Check current plan limits and usage. Avoid repeated resolution attempts; confirmed mappings are cached locally. |
| `CoinGecko market request failed (401/429/4xx)` | Verify API key, plan, endpoint access, and query parameters against current docs. |
| Ticker remains ambiguous | Search results contained zero or multiple exact symbol matches. Confirm the intended coin ID before setting a manual mapping. |
| Asset is unpriced | Check its mapping status and whether CoinGecko returned a current price. The app excludes unpriced positions from priced totals by design. |
| Market values do not immediately change | A successful value may be served from SQLite cache for up to 15 minutes. |
| AI discovery list is empty | The candidate request may have failed; currently the helper returns an empty list on upstream errors. |
| Dashboard request fails | The dashboard builds pricing as part of its response. Check server output and provider availability; the route returns a 502 for pricing/build failures. |

Do not share API keys when asking for help. A sanitized HTTP status, redacted symbol/mapping example, and relevant server error are usually enough to investigate.

## Integration lessons and future improvements

- **Resolve symbols to IDs before market calls.** Symbols can collide; CoinGecko IDs are the stable request key used by this cache.
- **Do not auto-pick an ambiguous result.** An incorrect mapping can create a plausible but false portfolio valuation. Unknown is safer than guessing.
- **Cache by provider ID and refresh at a deliberate interval.** The current 15-minute cache reduces calls while showing recent market data; it is not a historical price store.
- **Treat missing data distinctly from zero.** Market cap, volume, and changes may be unavailable; unknown values should remain null.
- **Check provider plan and licensing as the app's use changes.** Personal-use assumptions and Demo access may not fit a public or commercial deployment.
- **Consider retaining resolution failures with a retry window.** Currently, ambiguous/unknown symbols can repeat search requests on subsequent dashboard loads.
- **Improve candidate-fetch diagnostics.** Candidate failures currently become an empty list, which can look like a valid no-candidate result.
- **Verify manual mappings and expose editable asset groups.** The current endpoint trusts a supplied coin ID and infers groups solely from ticker rules.
- **If adding on-chain long-tail support, keep it distinct.** GeckoTerminal/pool data has different identifiers and reliability characteristics; do not silently treat it as equivalent to CoinGecko's aggregated market data.
