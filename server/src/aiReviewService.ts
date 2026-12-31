import type { Database } from "./database";

export type ReviewSuggestion = {
  symbol: string | null;
  action: string;
  rationale: string;
  counterargument: string;
  citedSignal: string;
};

export type AiReview = {
  riskAssessment: string;
  efficiencyAssessment: string;
  discoveryAssessment: string;
  risk: ReviewSuggestion[];
  efficiency: ReviewSuggestion[];
  discovery: Array<{
    symbol: string;
    rationale: string;
    counterargument: string;
  }>;
  unknowns: string[];
  kaizen: string[];
};

export type ReviewPayload = {
  schemaVersion: "crypto-portfolio-ai-reviewer/v1";
  periodChangePercentage: number;
  concentration: {
    largestHoldingSharePercentage: number | null;
    topThreeSharePercentage: number;
    hhi: number;
  };
  stablecoinSharePercentage: number;
  unpricedHoldingCount: number;
  positions: Array<{
    symbol: string;
    assetGroup: string;
    portfolioSharePercentage: number;
    volumeToMarketCapPercentage: number | null;
    change7dPercentage: number | null;
    change30dPercentage: number | null;
  }>;
  stressTest: {
    assumptions: Record<string, number>;
    impactPercentage: number;
  };
  candidateSymbols: string[];
  warnings: string[];
};

export function buildReviewPayload(
  dashboard: {
    periodChange: { percentage: number } | null;
    concentration: {
      largestHolding: { symbol: string; percentage: number } | null;
      topThreeShare: number;
      hhi: number;
    };
    stablecoinShare: number;
    risk: {
      unpricedPositionCount: number;
      positions: Array<{
        symbol: string;
        assetGroup: string;
        usdValue: number | null;
        marketCap: number | null;
        usd24hVolume: number | null;
        usdChange7d: number | null;
        usdChange30d: number | null;
      }>;
      warnings: string[];
    };
  },
  candidateSymbols: string[],
  assumptions: Record<string, number>,
): ReviewPayload {
  const pricedValue = dashboard.risk.positions.reduce(
    (total, position) => total + (position.usdValue ?? 0),
    0,
  );
  return {
    schemaVersion: "crypto-portfolio-ai-reviewer/v1",
    periodChangePercentage: dashboard.periodChange?.percentage ?? 0,
    concentration: {
      largestHoldingSharePercentage: dashboard.concentration.largestHolding?.percentage ?? null,
      topThreeSharePercentage: dashboard.concentration.topThreeShare,
      hhi: dashboard.concentration.hhi,
    },
    stablecoinSharePercentage: dashboard.stablecoinShare,
    unpricedHoldingCount: dashboard.risk.unpricedPositionCount,
    positions: dashboard.risk.positions.map((position) => ({
      symbol: position.symbol,
      assetGroup: position.assetGroup,
      portfolioSharePercentage: pricedValue > 0
        ? (position.usdValue ?? 0) / pricedValue * 100
        : 0,
      volumeToMarketCapPercentage:
        position.marketCap && position.marketCap > 0 && position.usd24hVolume !== null
          ? position.usd24hVolume! / position.marketCap * 100
          : null,
      change7dPercentage: position.usdChange7d,
      change30dPercentage: position.usdChange30d,
    })),
    stressTest: {
      assumptions,
      impactPercentage: calculateStressImpact(dashboard.risk.positions, assumptions),
    },
    candidateSymbols: [...new Set(candidateSymbols.map((symbol) => symbol.toUpperCase()))],
    warnings: dashboard.risk.warnings,
  };
}

function calculateStressImpact(
  positions: Array<{ assetGroup: string; usdValue: number | null }>,
  assumptions: Record<string, number>,
): number {
  const priced = positions.filter(
    (position): position is typeof position & { usdValue: number } =>
      position.usdValue !== null,
  );
  const current = priced.reduce((total, position) => total + position.usdValue, 0);
  if (current === 0) return 0;
  const stressed = priced.reduce(
    (total, position) =>
      total + position.usdValue * (1 + (assumptions[position.assetGroup] ?? 0) / 100),
    0,
  );
  return (stressed - current) / current * 100;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function validateReviewOutput(
  value: unknown,
  heldSymbols: string[],
  candidateSymbols: string[],
): AiReview {
  if (!isObject(value)) throw new Error("AI review must be a JSON object");
  const allowed = new Set([
    ...heldSymbols.map((symbol) => symbol.toUpperCase()),
    ...candidateSymbols.map((symbol) => symbol.toUpperCase()),
  ]);
  const sections = ["risk", "efficiency", "discovery"] as const;
  for (const section of sections) {
    if (!Array.isArray(value[section])) {
      throw new Error(`AI review field "${section}" must be an array`);
    }
  }
  if (!Array.isArray(value.unknowns) || !Array.isArray(value.kaizen)) {
    throw new Error('AI review fields "unknowns" and "kaizen" must be arrays');
  }
  const riskAssessment = text(value.riskAssessment).trim();
  const efficiencyAssessment = text(value.efficiencyAssessment).trim();
  const discoveryAssessment = text(value.discoveryAssessment).trim();
  if (!riskAssessment || !efficiencyAssessment || !discoveryAssessment) {
    throw new Error("Every AI review section must include a brief assessment");
  }

  const normalizeSuggestion = (item: unknown): ReviewSuggestion => {
    if (!isObject(item)) throw new Error("AI review suggestions must be objects");
    const symbol = typeof item.symbol === "string" ? item.symbol.toUpperCase() : null;
    if (symbol && !allowed.has(symbol)) {
      throw new Error(`AI review referenced unapproved symbol: ${symbol}`);
    }
    return {
      symbol,
      action: text(item.action),
      rationale: text(item.rationale),
      counterargument: text(item.counterargument),
      citedSignal: text(item.citedSignal),
    };
  };

  const risk = (value.risk as unknown[]).map(normalizeSuggestion);
  const efficiency = (value.efficiency as unknown[]).map(normalizeSuggestion);
  const discovery = (value.discovery as unknown[]).map((item) => {
    if (!isObject(item)) throw new Error("Discovery suggestions must be objects");
    const symbol = text(item.symbol).toUpperCase();
    if (!candidateSymbols.map((entry) => entry.toUpperCase()).includes(symbol)) {
      throw new Error(`AI discovery referenced unapproved symbol: ${symbol}`);
    }
    return {
      symbol,
      rationale: text(item.rationale),
      counterargument: text(item.counterargument),
    };
  });

  if (risk.length && risk.some((item) => !item.citedSignal)) {
    throw new Error("Every risk suggestion must cite a computed signal");
  }

  return {
    riskAssessment,
    efficiencyAssessment,
    discoveryAssessment,
    risk,
    efficiency,
    discovery,
    unknowns: (value.unknowns as unknown[]).map(text).filter(Boolean),
    kaizen: (value.kaizen as unknown[]).map(text).filter(Boolean),
  };
}

export async function requestAiReview(
  payload: ReviewPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<{ model: string; review: AiReview }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-helium";
  const systemInstruction = [
    "You are a portfolio review assistant.",
    "Return only a JSON object. Use only the supplied facts.",
    "Separate facts from opinions and give an argument against each suggestion.",
    "Always provide riskAssessment, efficiencyAssessment, and discoveryAssessment as concise, evidence-based descriptions of what you observed and why the suggestions do or do not follow.",
    "Never leave an assessment blank. If there is no action or candidate to suggest, explicitly say so and cite the supplied data that informed that conclusion.",
    "Suggestion arrays may be empty when warranted; do not invent recommendations merely to fill them.",
    "Do not invent staking rates, Binance availability, market facts, or information absent from the supplied payload; call out missing evidence instead.",
    "Risk suggestions must include citedSignal naming a computed signal.",
    "Discovery symbols must come only from candidateSymbols.",
    "Include a brief unknowns list and a few concrete Kaizen improvements for this app.",
  ].join(" ");
  const suggestionSchema = {
    type: "object",
    properties: {
      symbol: { type: "string" },
      action: { type: "string" },
      rationale: { type: "string" },
      counterargument: { type: "string" },
      citedSignal: { type: "string" },
    },
    required: ["symbol", "action", "rationale", "counterargument", "citedSignal"],
  };
  const discoverySchema = {
    type: "object",
    properties: {
      symbol: { type: "string" },
      rationale: { type: "string" },
      counterargument: { type: "string" },
    },
    required: ["symbol", "rationale", "counterargument"],
  };
  const reviewSchema = {
    type: "object",
    properties: {
      riskAssessment: { type: "string" },
      efficiencyAssessment: { type: "string" },
      discoveryAssessment: { type: "string" },
      risk: { type: "array", items: suggestionSchema },
      efficiency: { type: "array", items: suggestionSchema },
      discovery: { type: "array", items: discoverySchema },
      unknowns: { type: "array", items: { type: "string" } },
      kaizen: { type: "array", items: { type: "string" } },
    },
    required: [
      "riskAssessment",
      "efficiencyAssessment",
      "discoveryAssessment",
      "risk",
      "efficiency",
      "discovery",
      "unknowns",
      "kaizen",
    ],
  };
  const response = await fetchImpl(
    "https://generativelanguage.googleapis.com/v1beta/interactions",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
        "Api-Revision": "2026-05-20",
      },
      body: JSON.stringify({
        model,
        system_instruction: systemInstruction,
        input: JSON.stringify({
          task: "Review the supplied anonymized portfolio summary. Describe the evidence behind every no-action conclusion in the matching section assessment.",
          payload,
        }),
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: reviewSchema,
        },
      }),
    },
  );
  if (!response.ok) {
    const details = await response.text();
    throw new Error(
      `Gemini request failed (${response.status})${details ? `: ${details.slice(0, 500)}` : ""}`,
    );
  }
  const body = await response.json() as {
    output_text?: string;
    outputs?: Array<{ type?: string; text?: string }>;
    steps?: Array<{
      type?: string;
      content?: Array<{ type?: string; text?: string }>;
    }>;
  };
  const stepText = body.steps
    ?.filter((step) => step.type === "model_output")
    .flatMap((step) => step.content ?? [])
    .filter((content) => content.type === "text")
    .map((content) => content.text ?? "")
    .join("");
  const textOutput = (
    body.output_text
    ?? stepText
    ?? body.outputs?.filter((output) => output.type === "text")
      .map((output) => output.text ?? "")
      .join("")
    ?? ""
  ).trim();
  if (!textOutput) throw new Error("Gemini returned no text output");
  let parsed: unknown;
  try {
    parsed = JSON.parse(textOutput);
  } catch {
    throw new Error("Gemini returned invalid JSON");
  }
  const heldSymbols = payload.positions.map((position) => position.symbol);
  const review = validateReviewOutput(parsed, heldSymbols, payload.candidateSymbols);
  return { model, review };
}

export function saveReview(
  database: Database,
  snapshotId: number,
  payload: ReviewPayload,
  model: string,
  output: AiReview,
) {
  const createdAt = new Date().toISOString();
  const result = database.prepare(`
    INSERT INTO review (snapshot_id, input_payload, model, output_payload, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(snapshotId, JSON.stringify(payload), model, JSON.stringify(output), createdAt);
  return getReview(database, Number(result.lastInsertRowid));
}

export function getReview(database: Database, id: number) {
  const row = database.prepare(`
    SELECT id, snapshot_id, input_payload, model, output_payload, created_at
    FROM review WHERE id = ?
  `).get(id) as
    | { id: number; snapshot_id: number; input_payload: string; model: string; output_payload: string; created_at: string }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    snapshotId: row.snapshot_id,
    inputPayload: JSON.parse(row.input_payload),
    model: row.model,
    output: JSON.parse(row.output_payload),
    createdAt: row.created_at,
  };
}

export function listReviews(database: Database, snapshotId: number) {
  return (database.prepare(`
    SELECT id, snapshot_id, input_payload, model, output_payload, created_at
    FROM review WHERE snapshot_id = ? ORDER BY created_at DESC
  `).all(snapshotId) as Array<{
    id: number;
    snapshot_id: number;
    input_payload: string;
    model: string;
    output_payload: string;
    created_at: string;
  }>).map((row) => ({
    id: row.id,
    snapshotId: row.snapshot_id,
    inputPayload: JSON.parse(row.input_payload),
    model: row.model,
    output: JSON.parse(row.output_payload),
    createdAt: row.created_at,
  }));
}

export function saveDecision(
  database: Database,
  snapshotId: number,
  reviewId: number | null,
  decision: string,
  rationale: string,
) {
  const createdAt = new Date().toISOString();
  const result = database.prepare(`
    INSERT INTO decision (snapshot_id, review_id, decision, rationale, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(snapshotId, reviewId, decision, rationale, createdAt);
  return {
    id: Number(result.lastInsertRowid),
    snapshotId,
    reviewId,
    decision,
    rationale,
    createdAt,
  };
}

export function listDecisions(database: Database, snapshotId: number) {
  return (database.prepare(`
    SELECT id, snapshot_id, review_id, decision, rationale, created_at
    FROM decision WHERE snapshot_id = ? ORDER BY created_at DESC
  `).all(snapshotId) as Array<{
    id: number;
    snapshot_id: number;
    review_id: number | null;
    decision: string;
    rationale: string;
    created_at: string;
  }>).map((row) => ({
    id: row.id,
    snapshotId: row.snapshot_id,
    reviewId: row.review_id,
    decision: row.decision,
    rationale: row.rationale,
    createdAt: row.created_at,
  }));
}
