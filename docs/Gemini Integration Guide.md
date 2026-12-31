# Gemini Integration Guide

This guide describes the current Gemini integration in Crypto Portfolio AI Reviewer and the lessons learned while getting it working. It is intended for future development and troubleshooting, not as an endorsement of any particular model or provider terms.

## How the integration works

The browser does not call Gemini directly. The flow is:

1. In the dashboard, choose **Preview provider payload**. The server builds a review summary and returns it to the browser for inspection.
2. Check the preview, then check the consent box and choose **Request AI review**.
3. The server requires consent, rebuilds the summary, and compares it with the reviewed payload. If it changed, the request is rejected so you can preview again.
4. The server sends the summary to Gemini, validates the structured response, and saves the input, model name, output, and timestamp in SQLite.
5. The browser renders the review and can save a separate human decision and rationale.

The relevant implementation is in:

- `server/src/aiReviewService.ts` — payload type and builder, prompt, JSON schema, Gemini REST call, output validation, and review persistence.
- `server/src/index.ts` — preview/request/decision API routes and consent enforcement.
- `client/src/App.tsx` — preview, consent, request, results, and decision UI.
- `server/test/aiReviewService.test.ts` — privacy, allowlist, required rationale, and response parsing tests.

## Configuration

Copy `.env.example` to `.env` in the repository root, then replace the placeholders:

```dotenv
GEMINI_API_KEY=your-key
GEMINI_MODEL=gemini-helium
```

`GEMINI_MODEL` is optional at runtime; the server defaults to `gemini-helium`. A model override must be a model ID available to the Gemini API key and compatible with the endpoint and structured output used by this integration.

The server loads the repository-root `.env` explicitly, even though its development process runs from `server/`. Restart the server after changing environment settings. `GET /api/health` returns `geminiConfigured: true` or `false`; it never returns the key itself.

Keep `.env` private and out of source control. Do not put the Gemini key in Vite variables, React code, browser storage, screenshots, logs, or issue reports. If a key is exposed, revoke/rotate it through the provider and update the local environment.

## Gemini API request

The implementation currently calls the Gemini Interactions REST endpoint:

```text
POST https://generativelanguage.googleapis.com/v1beta/interactions
```

It sends the key in the `x-goog-api-key` header, the configured model ID in the request body, and an `Api-Revision` header. The request asks Gemini for JSON using a response format schema. The server supports Gemini response text in `steps[].model_output[].content[]` and compatible `output_text`/`outputs` shapes.

The exact request and model APIs can change. Before changing the endpoint, model, or request fields, check current official Gemini API docs and verify that the selected model supports structured JSON output. Treat model IDs as configuration, not as permanent identifiers.

## Privacy and consent boundary

The provider payload is designed to contain a minimized portfolio summary: ticker symbols, asset groups, portfolio percentages, computed concentration and stress signals, price-change percentages, warnings, unpriced-position count, and candidate symbols. It does not include the PDF, account identifiers, wallet addresses, quantities, or absolute position values.

The UI presents the actual provider summary before sending it and requires an explicit consent checkbox. The server independently rejects a review request unless `consent` is exactly `true`. Keep both protections if the review UI or API is changed.

The review payload is not the same as the locally stored snapshot. However, ticker symbols and percentages can still be sensitive. Review the payload every time and review Gemini's current data handling and account terms before using the integration with other people or real operational data. A consent checkbox does not replace that review.

## Prompt and response contract

`requestAiReview` in `server/src/aiReviewService.ts` sends the model:

- Instructions to use only supplied facts and separate observations from opinions.
- Instructions not to invent rates, Binance availability, market facts, or other missing evidence.
- A schema requiring `riskAssessment`, `efficiencyAssessment`, and `discoveryAssessment`.
- Suggestion arrays for risk, efficiency, and discovery, plus unknowns and Kaizen improvements.

The three assessment fields must contain concise, evidence-based prose even when their corresponding suggestion array is empty. This avoids a blank result when the appropriate conclusion is “no action suggested.” Suggestion lists may be empty; the model should explain the observed signals and why they do not justify a suggestion rather than inventing one.

After parsing JSON, the server validates required assessments, requires a computed signal for each risk suggestion, and rejects unapproved symbols. Risk/efficiency suggestions may reference held assets or candidates; discovery suggestions must come from the candidate list. Structured output from the provider is helpful, but server-side validation is still required.

When extending the response:

1. Update the TypeScript response type.
2. Update the provider JSON schema and prompt together.
3. Validate required fields and any allowlists server-side.
4. Update the client rendering.
5. Add tests for a valid no-action result and invalid/missing fields.

## Integration lessons

- **A valid key does not guarantee a valid model endpoint.** The earlier model/endpoint combination returned 404. Check that the model ID and endpoint are compatible; keep the model configurable and surface provider status errors.
- **Structured output still needs application validation.** A JSON response can be syntactically valid but incomplete, unsupported, or outside the app's allowed symbols.
- **Empty arrays can be ambiguous.** They are suitable for “no suggestions,” but they do not explain what was reviewed. Required assessment prose makes the result informative without forcing recommendations.
- **Do not ask the model to research facts it was not given.** The current payload includes a list of candidate symbols, not full market research or Binance yield rates. Treat missing evidence as an unknown, and verify any external claim independently.
- **Keep computed numbers in code.** The app computes allocation, concentration, and stress metrics. Gemini should interpret supplied metrics, not recalculate them or invent financial figures.
- **Inspect response shapes, not just HTTP status.** Gemini's successful Interactions response provided text in a model-output step. The parser needs tests for the provider's actual response structure.
- **Provider errors are useful for debugging but may contain request details.** Do not log API keys or send unreviewed provider error bodies to public issue trackers.

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| `GEMINI_API_KEY is not configured` | Confirm the key is set in repository-root `.env`, the variable is spelled exactly, and the server was restarted. Check `/api/health` for `geminiConfigured`. |
| Gemini returns 404 | Verify `GEMINI_MODEL` is a current model ID available to the key and that the API endpoint supports it. The implementation uses `/v1beta/interactions`. |
| Gemini returns 400 | Check provider error details for unsupported response schema fields or request properties; compare with current Gemini docs. |
| Review rejected for empty assessments | The model must fill all three assessment strings, even when it recommends no action. |
| Review rejected for a symbol | The output named a ticker not present in the held-symbol or candidate allowlist; do not relax the allowlist to accept arbitrary model output. |
| “Preview again before requesting” | Dashboard data, stress assumptions, or candidate symbols changed after preview. Create a fresh preview and confirm it again. |
| Review looks too generic | Inspect the preview payload. The model cannot reason from figures or context that the payload does not provide. Add only necessary, privacy-reviewed computed fields and tests. |

Do not paste `.env` contents into support requests. Share sanitized error messages and a redacted preview instead.

## Future improvements

- Add a provider adapter interface before supporting another hosted provider or a local model.
- Consider fetching and showing candidate market metrics if discovery recommendations need factual comparison.
- Add provider request timeouts, retry rules for transient failures, and more structured error categories.
- Revisit key storage, consent wording, retention, and provider terms before any multi-user or public deployment.
- Keep saved reviews reproducible by preserving the exact payload, model ID, and output as the current implementation does.
