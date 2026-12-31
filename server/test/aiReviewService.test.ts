import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReviewPayload,
  validateReviewOutput,
  requestAiReview,
} from "../src/aiReviewService";

const dashboard = {
  periodChange: { percentage: 25 },
  concentration: {
    largestHolding: { symbol: "BTC", percentage: 80 },
    topThreeShare: 100,
    hhi: 0.6,
  },
  stablecoinShare: 20,
  risk: {
    unpricedPositionCount: 0,
    positions: [
      {
        symbol: "BTC",
        assetGroup: "BTC",
        usdValue: 100,
        marketCap: 1_000_000,
        usd24hVolume: 100_000,
        usdChange7d: -2,
        usdChange30d: 4,
      },
      {
        symbol: "USDT",
        assetGroup: "Stablecoins",
        usdValue: 25,
        marketCap: null,
        usd24hVolume: null,
        usdChange7d: 0,
        usdChange30d: 0,
      },
    ],
    warnings: ["Largest holding exceeds 50%"],
  },
};

test("buildReviewPayload contains no holding quantities or USD amounts", () => {
  const payload = buildReviewPayload(
    dashboard,
    ["SOL"],
    { BTC: -40, ETH: -50, Stablecoins: 0, Altcoins: -70, Wrapped: -70, Other: -70 },
  );
  const serialized = JSON.stringify(payload);
  assert.equal(payload.schemaVersion, "crypto-portfolio-ai-reviewer/v1");
  assert.equal(serialized.includes('"quantity"'), false);
  assert.equal(serialized.includes('"usdValue"'), false);
  assert.deepEqual(payload.candidateSymbols, ["SOL"]);
});

test("rejects symbols outside holdings and candidates", () => {
  assert.throws(
    () => validateReviewOutput(
      {
        riskAssessment: "BTC concentration is high, but no reduction is suggested from this signal alone.",
        efficiencyAssessment: "No yield or Binance availability data was supplied, so no earning option is suggested.",
        discoveryAssessment: "SOL is the only supplied candidate; further research is needed before suggesting it.",
        risk: [{
          symbol: "DOGE",
          action: "Review",
          rationale: "Test",
          counterargument: "No action",
          citedSignal: "Concentration",
        }],
        efficiency: [],
        discovery: [],
        unknowns: ["Missing data"],
        kaizen: ["Add tests"],
      },
      ["BTC", "USDT"],
      ["SOL"],
    ),
    /unapproved symbol/,
  );
});

test("requires a cited signal for risk suggestions", () => {
  assert.throws(
    () => validateReviewOutput(
      {
        riskAssessment: "The portfolio is concentrated in BTC.",
        efficiencyAssessment: "No yield details were supplied.",
        discoveryAssessment: "No candidate recommendation.",
        risk: [{
          symbol: "BTC",
          action: "Review",
          rationale: "Test",
          counterargument: "No action",
          citedSignal: "",
        }],
        efficiency: [],
        discovery: [],
        unknowns: ["Missing data"],
        kaizen: [],
      },
      ["BTC"],
      [],
    ),
    /cite a computed signal/,
  );
});

test("requires a rationale assessment even when suggestion arrays are empty", () => {
  assert.throws(
    () => validateReviewOutput(
      {
        riskAssessment: "BTC concentration is high, but the summary alone does not justify a change.",
        efficiencyAssessment: "",
        discoveryAssessment: "No candidates are supported by the supplied facts.",
        risk: [],
        efficiency: [],
        discovery: [],
        unknowns: [],
        kaizen: [],
      },
      ["BTC"],
      [],
    ),
    /brief assessment/,
  );
});

test("parses and validates Gemini JSON output", async () => {
  const payload = buildReviewPayload(dashboard, ["SOL"], {
    BTC: -40,
  });
  const fakeFetch = (async () => new Response(JSON.stringify({
    steps: [{
      type: "model_output",
      content: [{
        type: "text",
        text: JSON.stringify({
          riskAssessment: "BTC is 80% of priced value, creating concentration risk; no action is suggested without further context.",
          efficiencyAssessment: "No yield rates or lock-up details were supplied, so no earning option is suggested.",
          discoveryAssessment: "SOL is available for further research, but the payload contains no supporting market details.",
          risk: [],
          efficiency: [],
          discovery: [{
            symbol: "SOL",
            rationale: "Candidate",
            counterargument: "No action",
          }],
          unknowns: ["Rates"],
          kaizen: ["Add alerts"],
        }),
      }],
    }],
  }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  process.env.GEMINI_API_KEY = "test-key";
  const result = await requestAiReview(payload, fakeFetch);
  assert.equal(result.review.discovery[0].symbol, "SOL");
  assert.match(result.review.riskAssessment, /80%/);
  assert.match(result.review.efficiencyAssessment, /No yield rates/);
  delete process.env.GEMINI_API_KEY;
});
