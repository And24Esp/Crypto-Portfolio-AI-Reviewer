# Crypto Portfolio AI Reviewer Architecture

**Version:** 0.1  
**Status:** Local proof of concept; reflects the implementation after delivery phases 0–6.
**Last updated:** 2026-12-30

## Purpose and scope

Crypto Portfolio AI Reviewer is a local, read-only portfolio review application. It imports a Binance account-statement PDF, stores a normalized snapshot, resolves asset symbols to CoinGecko coin IDs, and retrieves market data for USD valuation.

The current implementation covers the local application skeleton, privacy-safe PDF parsing, SQLite snapshot imports, asset mapping, CoinGecko pricing, dashboard calculations, risk/stress-test presentation, AI review payload validation, and decision recording.

The application does not connect to Binance, place trades, calculate cost basis or taxes, or import transaction/fee ledgers. The current Binance PDF is a period snapshot and does not provide individual fee or transaction records.

## System context

```mermaid
flowchart LR
    User -->|PDF upload and review| Browser[React client]
    Browser -->|HTTP /api| Server[Express API on 127.0.0.1]
    Server -->|parse in memory| Parser[Binance PDF parser]
    Server -->|read and write| DB[(Local SQLite database)]
    Server -->|search and market data| CG[CoinGecko Demo API]
    Server -->|consented, previewed summary| AI[Gemini API]
```

The server and Vite development server bind to loopback only. In development, Vite proxies `/api` requests to the Express server. The server owns API credentials and database access; credentials are not exposed to the browser.

Loopback binding is a network exposure reduction, not an authentication boundary. The current application does not implement user authentication or multi-user isolation and should be treated as a single-user local application.

## Components

| Component | Responsibility | Implementation |
| --- | --- | --- |
| React client | Statement import, snapshot selection, dashboard, stress-test assumptions, AI review and decision notes | React, TypeScript, Vite |
| Express API | Health, statement preview/import, snapshots, asset mappings, pricing, AI review and decisions | Node.js, Express, TypeScript |
| Statement parser | Extracts supported period totals, wallet balances, and consolidated holdings | `pdf-parse`; uploaded PDF held in memory |
| Snapshot repository | Validates holding rows and atomically creates or replaces a period snapshot | `better-sqlite3` |
| CoinGecko service | Resolves symbols, stores user-confirmed mappings, fetches and caches market data | CoinGecko Demo API |
| SQLite | Local durable store for snapshots, holdings, mappings, prices, reviews, decisions, and import history | Existing `data/portfolio-compass.sqlite` path retained to preserve local PoC data |

## Runtime and configuration

- Node.js 22 or newer and npm.
- `npm run dev` starts the client and server together.
- The Express server listens on `127.0.0.1:3001` by default; `PORT` may change its port.
- Vite listens on `127.0.0.1:5173` in development and proxies `/api` to port 3001.
- `DATABASE_PATH` may override the default SQLite file location.
- `COINGECKO_API_KEY` is sent only as the `x-cg-demo-api-key` request header when configured.
- `GEMINI_API_KEY` is used only by the server for consented AI review requests; `GEMINI_MODEL` optionally selects the Gemini model.
- Local `.env`, statement PDFs, SQLite files, and build/dependency output are excluded from Git.

## Main data flows

### Statement preview

1. The client submits a PDF as multipart field `statement` to `POST /api/statements/preview`.
2. Multer accepts one PDF up to 10 MB in memory. No uploaded file is saved.
3. The parser extracts the statement period, report date, USD totals, wallet balances, and consolidated holdings.
4. The API returns a normalized preview. Account identifiers, names, and email addresses are not part of the normalized result.

### Import and re-import

1. The client submits the PDF to `POST /api/statements/import`.
2. Parsing and normalization run as in preview.
3. Holding rows are validated. Invalid rows are reported and excluded; valid rows can still be imported.
4. A SQLite transaction inserts or updates the snapshot identified by statement-period start and end dates, replaces that snapshot's holdings, and appends an import-history record with a normalized-data hash and bad-row report.
5. Re-importing the same period retains its snapshot ID and replaces the stored holdings. Different periods remain distinct.

Only normalized statement data is persisted; the source PDF and personal identifiers are not. Although fee and transaction tables exist in the schema for future sources, this PDF parser does not populate them.

### Asset resolution and pricing

1. `POST /api/pricing/snapshot/:id` reads the imported holdings.
2. The server uses a persisted ticker-to-CoinGecko mapping if present. Otherwise, it searches CoinGecko and accepts a canonical mapping for the sample's known assets or a unique exact-symbol result. Unresolved/ambiguous symbols are not priced automatically.
3. A mapping can be confirmed or cleared through `PUT /api/assets/:symbol`. Mappings are keyed by ticker and contain the CoinGecko ID, name, inferred group, and mapping status.
4. Matched CoinGecko IDs are requested in batches of up to 250 from `/coins/markets`, with USD prices, market capitalization, volume, and price-change fields.
5. Results are cached in SQLite for 15 minutes. Prices are joined to quantities in the API response to calculate estimated USD position values and the priced subtotal.
6. Unknown or unpriced positions remain in the response and are excluded from the total with a warning.

### Risk signals and stress testing

The dashboard response includes concentration warnings when the largest holding or top three holdings exceed 50% of priced portfolio value. Per-asset market capitalization, 24-hour volume, volume-to-market-cap ratio, and 7/30-day CoinGecko changes are displayed as indicators; missing provider values are shown as unavailable, not zero.

Stress testing applies editable percentage shocks by asset group to current priced position values. Defaults are BTC −40%, ETH −50%, Altcoins −70%, and Stablecoins 0%; Wrapped and Other use the Altcoins default. Shocks are constrained to −100% through +100%. Unpriced holdings are excluded, the estimate is not a forecast, and assumption edits exist only in client state until page reload.

Current asset groups are BTC, ETH, Stablecoins, Altcoins, Wrapped, and Other. Group inference is currently a small code-level classification and is not yet editable through the API.

### AI review and decisions

The client requests an anonymized summary preview through `POST /api/reviews/preview/:id`. After explicit consent, `POST /api/reviews/request/:id` rebuilds the summary, verifies it matches the preview, sends it to Gemini, validates structured output and symbol allowlists, and persists the review. Decisions and rationales are stored separately through `POST /api/decisions`. See the [Gemini Integration Guide](./Gemini%20Integration%20Guide.md).

## API surface

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness check |
| `POST` | `/api/statements/preview` | Parse and preview an in-memory PDF |
| `POST` | `/api/statements/import` | Import or replace a period snapshot |
| `GET` | `/api/snapshots` | List imported periods |
| `GET` | `/api/snapshots/:id` | Retrieve one snapshot and its holdings |
| `GET` | `/api/assets` | List stored ticker mappings |
| `PUT` | `/api/assets/:symbol` | Set or clear a mapping |
| `POST` | `/api/pricing/snapshot/:id` | Resolve mappings and return priced snapshot positions |
| `GET` | `/api/dashboard/:id` | Return allocation, concentration, stablecoin share, wallet allocation and period changes |
| `GET` | `/api/reviews/snapshot/:id` | List saved reviews and decisions for a snapshot |
| `POST` | `/api/reviews/preview/:id` | Build the anonymized summary for preview |
| `POST` | `/api/reviews/request/:id` | Require consent, request and persist a validated Gemini review |
| `POST` | `/api/decisions` | Persist a user's decision and rationale |

Errors use an HTTP error status with a JSON `error` message when handled by these routes. A malformed or unsupported PDF is rejected rather than stored.

## Persistence model

| Table | Purpose |
| --- | --- |
| `snapshot` | One row per statement-period start/end, report totals, wallet balances, and latest import time |
| `holding` | Normalized per-symbol wallet allocation, quantity and period values, owned by a snapshot |
| `asset` | Persistent symbol-to-CoinGecko mapping, status, and asset group |
| `price` | Latest cached CoinGecko USD market values and retrieval time, keyed by CoinGecko ID |
| `import_history` | One record per import attempt, normalized-data SHA-256 hash, result, bad rows, and import time |
| `fee` | Reserved for fees from a future supported data source |
| `transaction` | Reserved for activity from a future supported data source |

Foreign keys are enabled. Snapshot replacement and holding replacement are transactional. Monetary/quantity values from the statement are stored as decimal strings; current market calculations convert quantities and provider prices to JavaScript numbers.

## Entity relationship diagram

```mermaid
erDiagram
    SNAPSHOT ||--o{ HOLDING : contains
    SNAPSHOT ||--o{ IMPORT_HISTORY : records
    SNAPSHOT ||--o{ FEE : may_contain
    SNAPSHOT ||--o{ TRANSACTION : may_contain

    ASSET ||--o| PRICE : has_cached_by_coin_id

    SNAPSHOT {
        integer id PK
        text report_start
        text report_end
        text report_date
        text currency
        text opening_value
        text period_change
        text closing_value
        text funding_value
        text spot_margin_value
        text futures_value
        text options_value
        text earn_value
        text stock_value
        text alpha_value
        text imported_at
    }

    HOLDING {
        integer id PK
        integer snapshot_id FK
        text symbol
        text wallet
        text quantity
        text quantity_change
        text beginning_usd_value
        text period_usd_change
    }

    ASSET {
        text symbol PK
        text name
        text coingecko_id
        text asset_group
        text mapping_status
        text updated_at
    }

    PRICE {
        text coingecko_id PK
        text usd_price
        text usd_market_cap
        text usd_24h_volume
        text usd_change_24h
        text usd_change_7d
        text usd_change_30d
        text fetched_at
    }

    IMPORT_HISTORY {
        integer id PK
        integer snapshot_id FK
        text normalized_hash
        text result
        text bad_rows
        text imported_at
    }

    FEE {
        integer id PK
        integer snapshot_id FK
        text asset
        text amount
        text currency
        text source
    }

    TRANSACTION {
        integer id PK
        integer snapshot_id FK
        text kind
        text asset
        text amount
        text occurred_at
        text source
    }
```

## Privacy and security boundaries

- The PDF is parsed in memory, with a 10 MB upload limit and one file per request.
- The parser's normalized contract does not include account ID, email, entity name, or other personal identifiers.
- The database and credentials remain local and are ignored by Git.
- CoinGecko search requests contain unresolved asset symbols and market requests contain resolved coin IDs. Neither request contains the statement PDF, account identifiers, or wallet balances.
- CoinGecko requests contain unresolved ticker symbols or matched coin IDs. Gemini receives a separate previewed summary only after explicit user consent.
- The server is loopback-only but has no authentication. Any process able to access the local service can call its endpoints.
- Provider availability, rate limits, API errors, and unpriced assets can prevent or limit valuation. The app must retain unknown status rather than inventing a price.
- Manually supplied CoinGecko IDs are currently persisted without a provider-side verification request; users must confirm that a mapping identifies the intended asset.

## Local PoC boundaries

Delivery phases 0–6 are implemented. Phase 7 has been removed; public sharing and packaging are not part of this local PoC. The server and Vite development server bind to loopback, but the server has no authentication. Any process able to access the local service can call its endpoints, so this is a single-user local tool, not a hardened service.

The existing `portfolio-compass.sqlite` default database filename is retained intentionally so an existing local database remains in use. Before changing the database path, preserve or migrate the local database and its SQLite WAL files. Review current CoinGecko and Gemini terms, API limits, licensing, privacy, and access control before expanding beyond local use.
