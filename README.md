# Crypto Portfolio AI Reviewer — Local Proof of Concept

Crypto Portfolio AI Reviewer is a local, read-only proof of concept that turns a Binance account statement into a priced snapshot, computes risk signals and asks an AI model to review them.

> **Status:** local PoC complete; delivery phases 0–6 are implemented. AI output is a prompt for your own research, not financial advice.

## 1. Weekly workflow

1. Export the account statement from Binance and import it. Re-importing the same statement period updates that period's snapshot.
2. Confirm any new ticker-to-CoinGecko matches.
3. Fetch current prices and review the snapshot.
4. Preview the data to be sent, then request the AI review.
5. Record what you decided and why.

## 2. Scope

**Included:** statement import, current USD valuation, allocation, stress test, week-over-week changes from saved snapshots, separate fee and transaction displays, AI review and decision notes.

**Out of scope:** historical price backfill, cost basis and tax, BTC benchmark, wallet connections, Binance API keys, trading and alerts.

A statement covers what is in Binance only. Holdings elsewhere need manual entries.
Statement values are consistently interpreted as USD.
Fees and transaction activity are retained and displayed separately from holdings and portfolio valuation. Cost basis and tax calculations remain out of scope.

## 3. Architecture

```text
Binance statement -> Importer -> SQLite snapshots
                                      |
CoinGecko Demo API -> prices/market -> Calculator -> React dashboard
                                      |
                        anonymized summary (previewed)
                                      v
                              AI provider (Gemini)
```

Node.js and Express server, built-in SQLite, React, TypeScript and Vite. API keys stay on the server, which listens on `127.0.0.1` only.

See [docs/architecture.md](./docs/architecture.md) for the system components, data flows, API, persistence model, and local PoC boundaries.
See [docs/CoinGecko Integration Guide.md](./docs/CoinGecko%20Integration%20Guide.md) for CoinGecko configuration, ticker resolution, pricing/cache behavior, privacy, and troubleshooting.
See [docs/Gemini Integration Guide.md](./docs/Gemini%20Integration%20Guide.md) for Gemini configuration, request flow, privacy boundaries, prompt/response rules, and troubleshooting.

## 4. Data sources

### CoinGecko Demo plan

- 10,000 calls a month and 100 a minute. Weekly use should be far below this.
- Attribution is required; show “Market Data provided by CoinGecko” with a link.
- The Demo plan is suitable for the initial personal-use implementation. Before sharing the app with others or offering it commercially, review CoinGecko's current licensing terms and move to an appropriate plan if required.
- Batch price requests, cache results and store CoinGecko coin IDs, not only tickers.

### AI provider

Start with the Gemini API free tier and a fast model such as `gemini-helium`. Free-tier content can be used to improve Google's products and may be read by human reviewers.

- Send symbols, percentages and computed signals only.
- Never send the statement, amounts, balances, account IDs, addresses or personal notes.
- Keep the provider behind one interface, so a local model (for example through Ollama) can replace it.
- The personal-use AI workflow authorizes Gemini to process the anonymized summary and allows Google to use the free-tier content for product improvement and human review under the applicable terms.
- Before the app is shared, review the provider terms and require an explicit privacy and provider notice in the UI. A paid or local provider may be offered so users can choose a provider with different data-handling terms.

## 5. Calculations (done in code, not by AI)

- Value per asset and share of portfolio.
- Concentration: largest position and top three.
- Warn when the largest position exceeds 50% of the portfolio.
- Warn when the top three positions exceed 50% of the portfolio.
- Stablecoin share.
- Liquidity signals: market cap and 24-hour volume.
- Recent price change (7 and 30 days).
- Stress test with editable shocks; defaults are BTC −40%, ETH −50%, altcoins −70%, stablecoins 0%. Wrapped and Other use the altcoin default.
- Unpriced assets are listed as unknown and excluded from totals, with a warning.

## 6. AI review

| Section | Question | Limit |
| --- | --- | --- |
| Risk | What deserves a reduce or exit review? | Must cite a computed signal |
| Efficiency | What could be staked or earn yield instead of sitting idle? | Verify rates, lock-ups and availability on Binance |
| Discovery | What is worth researching? | Only from a candidate list the app fetches from CoinGecko |
| Unknowns | What data is missing? | Required in every review |
| Kaizen | What enhancements can be done on the current app in order to better serve its purpose? | Provide a few enhancements as part of a brief roadmap proposal |

Rules for the model: return structured JSON; use only supplied data for facts and figures; separate facts from opinions; give the argument against each suggestion; and always provide brief, evidence-based risk, efficiency, and discovery assessments—even when no suggestions are made. Empty suggestion arrays are valid, but empty rationale assessments are rejected. The app rejects coins that are not in the holdings or candidate list.

## 7. Data model

`snapshot` (statement period and import time), `holding` (symbol, wallet allocation, quantity and period values), `asset` (ticker, CoinGecko ID, group), `price`, `fee`, `transaction`, `review` (input sent, model, output, time) and `decision`.

Asset groups: BTC, ETH, Stablecoins, Altcoins, Wrapped and Other.

One snapshot represents one Binance statement period. Re-importing the same period replaces its holdings and activities with the latest statement data, records the latest import time and does not create duplicate holdings or transactions. Separate statement periods remain separate snapshots.

## 8. Delivery phases

| Phase | Deliverable | Done when |
| --- | --- | --- |
| 0 | Skeleton, `.gitignore`, sample statement | App starts; no secrets tracked |
| 1 | Parser and privacy contract | Real and made-up PDFs produce the same redacted normalized structure; account ID/email and names are excluded |
| 2 | Import and snapshots | Re-importing updates the same statement period without duplicate holdings or transactions; bad rows are reported |
| 3 | Asset resolution and pricing | CoinGecko IDs are resolved or marked unknown; cached and batched requests are used; totals match a hand check |
| 4 | Dashboard and week-over-week changes | Allocation, concentration, stablecoin share and portfolio-period changes are correct |
| 5 | Risk signals and stress tests | Concentration warnings, liquidity/price-change metrics and editable shock calculations handle unpriced and zero-value assets |
| 6 | AI review and decisions | Preview exactly matches the provider payload; structured output and symbol allowlists are enforced |

## 9. Configuration and privacy

`.env`: `COINGECKO_API_KEY`, `GEMINI_API_KEY`, and optionally `GEMINI_MODEL`.

Never commit `.env`, statements or the database. Use made-up data in tests, demos and screenshots.

Copy `.env.example` to `.env` and replace the placeholders locally. The real statement PDF and generated SQLite database are intentionally excluded from version control.

The parser should treat the Binance PDF as a statement-period snapshot, not as a trade ledger. Its supplied holdings, opening/closing USD values and wallet categories can be imported, while fees and individual transactions require a separate export or source.

An account ID and email must be stripped before the app stores or sends statement data. The repository includes a redacted made-up statement fixture at `examples/sample-binance-statement.json`.

Phase 1 provides a PDF preview endpoint at `POST /api/statements/preview`. The multipart upload field name is `statement`, and the response contains only normalized period, USD wallet, and consolidated holding data. The source PDF is parsed only in memory and is not persisted.

Phase 2 stores normalized, account-safe snapshots in SQLite. `POST /api/statements/import` imports or updates the same report period atomically. `GET /api/snapshots` lists stored periods and `GET /api/snapshots/:id` returns a complete snapshot.

Phase 3 resolves snapshot symbols through CoinGecko, stores persistent ticker-to-CoinGecko mappings and market data, and returns live USD valuation. Ambiguous matches remain unknown until manually confirmed. `PUT /api/assets/:symbol` records an approved mapping. `POST /api/pricing/snapshot/:id` refreshes or uses cached market data and excludes unpriced positions from totals.

Phase 4 provides dashboard calculations at `GET /api/dashboard/:id`. It calculates asset-group and wallet allocation, largest-position concentration, HHI and top-three share, stablecoin share, statement-period change, previous-snapshot change and holding quantity changes.

Phase 5 adds concentration warnings at the 50% largest-holding and top-three thresholds, market-cap/24-hour-volume and 7/30-day price-change indicators, and editable client-side stress shocks. Defaults are BTC −40%, ETH −50%, Altcoins −70%, Stablecoins 0%; Wrapped and Other use the Altcoins default. Stress results use the currently priced positions only, exclude unpriced assets, and are estimates rather than forecasts. Assumptions reset to defaults when the page is reloaded and are not persisted.

Phase 6 reviews flow previews an anonymized provider payload, requires explicit user consent, verifies that the payload has not changed, requests structured Gemini output, and validates required assessment text and symbol allowlists before saving the review. Users can also record decisions and rationale. See the [Gemini Integration Guide](./docs/Gemini%20Integration%20Guide.md) for configuration, privacy details, and troubleshooting.

## 10. Local development

Requirements:

- Node.js 22 or newer
- npm

Install and start:

```powershell
npm install
npm install --prefix server
npm install --prefix client
npm run dev
```

The React app runs through Vite and proxies `/api` requests to the Express server. The server binds only to `127.0.0.1`.

## 11. Local PoC status

The local PoC is complete through Phase 6. The review flow previews an anonymized provider payload, requires explicit user consent, verifies that the payload has not changed, requests structured Gemini output, and validates required assessment text and symbol allowlists before saving the review. Users can also record decisions and rationale. See the [Gemini Integration Guide](./docs/Gemini%20Integration%20Guide.md) for configuration, privacy details, and troubleshooting.

This is a single-user local application, not a packaged or public service. Phase 7 has been removed from the delivery plan; provider terms, licensing, and deployment security would need a fresh review before expanding beyond the local PoC.
