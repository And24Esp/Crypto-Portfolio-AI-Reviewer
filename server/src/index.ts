import dotenv from "dotenv";
import { resolve } from "node:path";
import express from "express";
import multer from "multer";
import { parseStatementPdf } from "./statementParser";
import { openDatabase } from "./database";
import { getSnapshot, importSnapshot, listSnapshots } from "./snapshotRepository";
import {
  fetchMarkets,
  listAssetMappings,
  resolveAsset,
  setAssetMapping,
} from "./coingeckoService";
import type { AssetMapping } from "./coingeckoService";
import { calculateDashboard } from "./dashboardService";
import {
  buildReviewPayload,
  listDecisions,
  listReviews,
  requestAiReview,
  saveDecision,
  saveReview,
  type ReviewPayload,
} from "./aiReviewService";

dotenv.config({ path: resolve(__dirname, "../../.env") });

const host = "127.0.0.1";
const port = Number(process.env.PORT ?? 3001);
const app = express();
const database = openDatabase();

app.use(express.json({ limit: "1mb" }));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    callback(null, file.mimetype === "application/pdf");
  },
});

app.get("/api/health", (_request, response) => {
  response.json({
    status: "ok",
    service: "crypto-portfolio-ai-reviewer",
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
  });
});

app.post("/api/statements/preview", upload.single("statement"), async (request, response) => {
  if (!request.file) {
    response.status(400).json({ error: "A PDF statement is required" });
    return;
  }

  try {
    const snapshot = await parseStatementPdf(request.file.buffer);
    response.json(snapshot);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to parse statement";
    response.status(422).json({ error: message });
  }
});

app.post("/api/statements/import", upload.single("statement"), async (request, response) => {
  if (!request.file) {
    response.status(400).json({ error: "A PDF statement is required" });
    return;
  }

  try {
    const snapshot = await parseStatementPdf(request.file.buffer);
    const result = importSnapshot(database, snapshot);
    response.status(result.action === "created" ? 201 : 200).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to import statement";
    response.status(422).json({ error: message });
  }
});

app.get("/api/snapshots", (_request, response) => {
  response.json(listSnapshots(database));
});

app.get("/api/snapshots/:id", (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id < 1) {
    response.status(400).json({ error: "Invalid snapshot ID" });
    return;
  }

  const snapshot = getSnapshot(database, id);
  if (!snapshot) {
    response.status(404).json({ error: "Snapshot not found" });
    return;
  }
  response.json(snapshot);
});

app.get("/api/dashboard/:id", async (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id < 1) {
    response.status(400).json({ error: "Invalid snapshot ID" });
    return;
  }

  const snapshot = getSnapshot(database, id) as
    | {
        id: number;
        reportPeriod: { start: string; end: string };
        openingValue: string;
        periodChange: string;
        closingValue: string;
        holdings: Array<{
          symbol: string;
          wallet: string;
          quantity: string;
          quantityChange: string;
          beginningUsdValue: string;
          periodUsdChange: string;
        }>;
      }
    | null;
  if (!snapshot) {
    response.status(404).json({ error: "Snapshot not found" });
    return;
  }

  try {
    const mappings: AssetMapping[] = [];
    for (const holding of snapshot.holdings) {
      mappings.push(await resolveAsset(database, holding.symbol));
    }
    const matchedIds = mappings
      .filter((mapping) => mapping.mappingStatus === "matched" && mapping.coingeckoId)
      .map((mapping) => mapping.coingeckoId as string);
    const markets = await fetchMarkets(database, matchedIds);
    const marketById = new Map(markets.map((market) => [market.id, market]));
    const positions = snapshot.holdings.map((holding) => {
      const mapping = mappings.find((item) => item.symbol === holding.symbol);
      const market = mapping?.coingeckoId
        ? marketById.get(mapping.coingeckoId)
        : undefined;
      const usdPrice = market?.current_price ?? null;
      return {
        symbol: holding.symbol,
        wallet: holding.wallet,
        usdValue: usdPrice === null ? null : Number(holding.quantity) * usdPrice,
        marketCap: market?.market_cap ?? null,
        usd24hVolume: market?.total_volume ?? null,
        usdChange7d: market?.price_change_percentage_7d_in_currency ?? null,
        usdChange30d: market?.price_change_percentage_30d_in_currency ?? null,
      };
    });

    const prior = (listSnapshots(database) as Array<{
      id: number;
      report_start: string;
      report_end: string;
    }>).filter((item) => item.report_end < snapshot.reportPeriod.end)[0];
    const previousSnapshot = prior ? getSnapshot(database, prior.id) as
      | Parameters<typeof calculateDashboard>[0]
      | null
      : null;

    let pricesFetchedAt: string | null = null;
    if (matchedIds.length) {
      const placeholders = matchedIds.map(() => "?").join(",");
      const latest = database.prepare(`
        SELECT MAX(fetched_at) AS fetched_at
        FROM price
        WHERE coingecko_id IN (${placeholders})
      `).get(...matchedIds) as { fetched_at: string | null } | undefined;
      pricesFetchedAt = latest?.fetched_at ?? null;
    }

    response.json({
      ...calculateDashboard(snapshot, positions, mappings, previousSnapshot),
      pricesFetchedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to build dashboard";
    response.status(502).json({ error: message });
  }
});

app.get("/api/assets", (_request, response) => {
  response.json(listAssetMappings(database));
});

app.put("/api/assets/:symbol", (request, response) => {
  const symbol = request.params.symbol;
  const coingeckoId = typeof request.body?.coingeckoId === "string"
    ? request.body.coingeckoId.trim()
    : "";
  const name = typeof request.body?.name === "string" ? request.body.name.trim() : null;

  if (!/^[A-Za-z][A-Za-z0-9]{0,11}$/.test(symbol)) {
    response.status(400).json({ error: "Invalid asset symbol" });
    return;
  }

  response.json(setAssetMapping(database, symbol, coingeckoId || null, name));
});

app.post("/api/pricing/snapshot/:id", async (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id < 1) {
    response.status(400).json({ error: "Invalid snapshot ID" });
    return;
  }

  const snapshot = getSnapshot(database, id) as
    | {
        holdings: Array<{ symbol: string; wallet: string; quantity: string }>;
      }
    | null;
  if (!snapshot) {
    response.status(404).json({ error: "Snapshot not found" });
    return;
  }

  try {
    const mappings: AssetMapping[] = [];
    for (const holding of snapshot.holdings) {
      mappings.push(await resolveAsset(database, holding.symbol));
    }

    const matchedIds = mappings
      .filter((mapping) => mapping.mappingStatus === "matched" && mapping.coingeckoId)
      .map((mapping) => mapping.coingeckoId as string);
    const markets = await fetchMarkets(database, matchedIds);
    const marketById = new Map(markets.map((market) => [market.id, market]));

    const positions = snapshot.holdings.map((holding) => {
      const mapping = mappings.find((item) => item.symbol === holding.symbol);
      const market = mapping?.coingeckoId
        ? marketById.get(mapping.coingeckoId)
        : undefined;
      const quantity = Number(holding.quantity);
      const usdPrice = market?.current_price ?? null;
      return {
        symbol: holding.symbol,
        wallet: holding.wallet,
        quantity: holding.quantity,
        coinGeckoId: mapping?.coingeckoId ?? null,
        mappingStatus: mapping?.mappingStatus ?? "unknown",
        usdPrice,
        usdValue: usdPrice === null ? null : quantity * usdPrice,
        marketCap: market?.market_cap ?? null,
        usd24hVolume: market?.total_volume ?? null,
        usdChange24h: market?.price_change_24h ?? null,
        usdChange7d: market?.price_change_percentage_7d_in_currency ?? null,
        usdChange30d: market?.price_change_percentage_30d_in_currency ?? null,
      };
    });

    const pricedPositions = positions.filter((position) => position.usdValue !== null);
    const totalUsdValue = pricedPositions.reduce(
      (total, position) => total + (position.usdValue as number),
      0,
    );
    const unknownPositions = positions.filter((position) => position.usdValue === null);

    response.json({
      snapshotId: id,
      currency: "USD",
      totalUsdValue,
      positions,
      unknownSymbols: unknownPositions.map((position) => position.symbol),
      warning: unknownPositions.length
        ? "Unknown or unpriced assets are excluded from totals"
        : null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to fetch prices";
    response.status(502).json({ error: message });
  }
});

async function calculateSnapshotDashboard(snapshotId: number) {
  const snapshot = getSnapshot(database, snapshotId) as
    | Parameters<typeof calculateDashboard>[0]
    | null;
  if (!snapshot) return null;

  const mappings: AssetMapping[] = [];
  for (const holding of snapshot.holdings) {
    mappings.push(await resolveAsset(database, holding.symbol));
  }
  const matchedIds = mappings
    .filter((mapping) => mapping.mappingStatus === "matched" && mapping.coingeckoId)
    .map((mapping) => mapping.coingeckoId as string);
  const markets = await fetchMarkets(database, matchedIds);
  const marketById = new Map(markets.map((market) => [market.id, market]));
  const positions = snapshot.holdings.map((holding) => {
    const mapping = mappings.find((item) => item.symbol === holding.symbol);
    const market = mapping?.coingeckoId
      ? marketById.get(mapping.coingeckoId)
      : undefined;
    const usdPrice = market?.current_price ?? null;
    return {
      symbol: holding.symbol,
      wallet: holding.wallet,
      usdValue: usdPrice === null ? null : Number(holding.quantity) * usdPrice,
      marketCap: market?.market_cap ?? null,
      usd24hVolume: market?.total_volume ?? null,
      usdChange7d: market?.price_change_percentage_7d_in_currency ?? null,
      usdChange30d: market?.price_change_percentage_30d_in_currency ?? null,
    };
  });
  const prior = (listSnapshots(database) as Array<{
    id: number;
    report_end: string;
  }>).filter((item) => item.report_end < snapshot.reportPeriod.end)[0];
  const previousSnapshot = prior
    ? getSnapshot(database, prior.id) as Parameters<typeof calculateDashboard>[0] | null
    : null;
  return calculateDashboard(snapshot, positions, mappings, previousSnapshot);
}

async function fetchCandidateSymbols(heldSymbols: string[]): Promise<string[]> {
  const key = process.env.COINGECKO_API_KEY?.trim();
  const url = new URL("https://api.coingecko.com/api/v3/coins/markets");
  url.searchParams.set("vs_currency", "usd");
  url.searchParams.set("order", "market_cap_desc");
  url.searchParams.set("per_page", "25");
  url.searchParams.set("page", "1");
  try {
    const response = await fetch(url.toString(), {
      headers: key ? { "x-cg-demo-api-key": key } : {},
    });
    if (!response.ok) return [];
    const body = await response.json() as Array<{ symbol?: string }>;
    const held = new Set(heldSymbols.map((symbol) => symbol.toUpperCase()));
    return (body ?? [])
      .map((coin) => (coin.symbol ?? "").toUpperCase())
      .filter((symbol) => symbol && !held.has(symbol))
      .filter((symbol, index, all) => all.indexOf(symbol) === index)
      .slice(0, 25);
  } catch {
    return [];
  }
}

function validatedStressAssumptions(body: unknown): Record<string, number> {
  const defaults: Record<string, number> = {
    BTC: -40,
    ETH: -50,
    Stablecoins: 0,
    Altcoins: -70,
    Wrapped: -70,
    Other: -70,
  };
  if (!body || typeof body !== "object") return defaults;
  const assumptions = (body as { stressAssumptions?: unknown }).stressAssumptions;
  if (!assumptions || typeof assumptions !== "object") return defaults;
  const result = { ...defaults };
  for (const [group, value] of Object.entries(assumptions as Record<string, unknown>)) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < -100 || value > 100) {
      throw new Error(`Stress shock for ${group} must be between -100 and 100`);
    }
    if (group in result) result[group] = value;
  }
  return result;
}

app.get("/api/reviews/snapshot/:id", (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id < 1) {
    response.status(400).json({ error: "Invalid snapshot ID" });
    return;
  }
  response.json({
    reviews: listReviews(database, id),
    decisions: listDecisions(database, id),
  });
});

app.post("/api/reviews/preview/:id", async (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id < 1) {
    response.status(400).json({ error: "Invalid snapshot ID" });
    return;
  }
  try {
    const dashboard = await calculateSnapshotDashboard(id);
    if (!dashboard) {
      response.status(404).json({ error: "Snapshot not found" });
      return;
    }
    const heldSymbols = dashboard.risk.positions.map((position) => position.symbol);
    const assumptions = validatedStressAssumptions(request.body);
    const candidateSymbols = await fetchCandidateSymbols(heldSymbols);
    const payload = buildReviewPayload(dashboard, candidateSymbols, assumptions);
    response.json({ payload, providerPayload: payload });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to preview AI review";
    response.status(422).json({ error: message });
  }
});

app.post("/api/reviews/request/:id", async (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isInteger(id) || id < 1) {
    response.status(400).json({ error: "Invalid snapshot ID" });
    return;
  }
  try {
    if (request.body?.consent !== true) {
      response.status(400).json({ error: "Explicit AI provider consent is required" });
      return;
    }
    const dashboard = await calculateSnapshotDashboard(id);
    if (!dashboard) {
      response.status(404).json({ error: "Snapshot not found" });
      return;
    }
    const heldSymbols = dashboard.risk.positions.map((position) => position.symbol);
    const assumptions = validatedStressAssumptions(request.body);
    const candidateSymbols = await fetchCandidateSymbols(heldSymbols);
    const payload = buildReviewPayload(dashboard, candidateSymbols, assumptions);
    if (request.body?.payload) {
      const supplied = request.body.payload as ReviewPayload;
      if (JSON.stringify(supplied) !== JSON.stringify(payload)) {
        response.status(409).json({ error: "Review payload changed; preview again before requesting" });
        return;
      }
    }
    const result = await requestAiReview(payload);
    const saved = saveReview(database, id, payload, result.model, result.review);
    response.status(201).json(saved);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to request AI review";
    response.status(
      error instanceof Error && /GEMINI_API_KEY|Gemini request|no text|invalid JSON/.test(message)
        ? 502
        : 422,
    ).json({ error: message });
  }
});

app.post("/api/decisions", (request, response) => {
  const snapshotId = Number(request.body?.snapshotId);
  const reviewId = request.body?.reviewId === null
    ? null
    : Number(request.body?.reviewId);
  const decision = typeof request.body?.decision === "string"
    ? request.body.decision.trim()
    : "";
  const rationale = typeof request.body?.rationale === "string"
    ? request.body.rationale.trim()
    : "";
  if (!Number.isInteger(snapshotId) || snapshotId < 1) {
    response.status(400).json({ error: "Invalid snapshot ID" });
    return;
  }
  if (!decision || rationale.length > 2000) {
    response.status(400).json({ error: "Decision and rationale are required" });
    return;
  }
  if (reviewId !== null && (!Number.isInteger(reviewId) || reviewId < 1)) {
    response.status(400).json({ error: "Invalid review ID" });
    return;
  }
  if (!getSnapshot(database, snapshotId)) {
    response.status(404).json({ error: "Snapshot not found" });
    return;
  }
  response.status(201).json(
    saveDecision(database, snapshotId, reviewId, decision, rationale),
  );
});

app.listen(port, host, () => {
  console.log(`Crypto Portfolio AI Reviewer server listening on http://${host}:${port}`);
});
