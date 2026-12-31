import { useEffect, useState } from 'react'
import './App.css'

type SnapshotListItem = {
  id: number
  report_start: string
  report_end: string
  report_date: string
  currency: string
  opening_value: string
  period_change: string
  closing_value: string
  imported_at: string
}

type Allocation = {
  name: string
  usdValue: number
  percentage: number
}

type RiskGroup = 'BTC' | 'ETH' | 'Stablecoins' | 'Altcoins' | 'Wrapped' | 'Other'

type Dashboard = {
  snapshotId: number
  pricesFetchedAt: string | null
  reportPeriod: { start: string; end: string }
  currentValue: number
  statementValue: {
    opening: number
    closing: number
    change: number
    changePercentage: number
  }
  periodChange: {
    absolute: number
    percentage: number
    previousClosingValue: number
  } | null
  allocation: Allocation[]
  walletAllocation: Allocation[]
  concentration: {
    hhi: number
    largestHolding: { symbol: string; usdValue: number; percentage: number } | null
    topThreeShare: number
  }
  stablecoinShare: number
  risk: {
    warnings: string[]
    pricedPositionCount: number
    unpricedPositionCount: number
    positions: Array<{
      symbol: string
      assetGroup: RiskGroup
      usdValue: number | null
      marketCap: number | null
      usd24hVolume: number | null
      usdChange7d: number | null
      usdChange30d: number | null
    }>
    stressTest: {
      currentValue: number
      stressedValue: number
      impactUsd: number
      impactPercentage: number
      assumptions: Record<RiskGroup, number>
      unpricedPositionCount: number
    }
  }
  holdingChanges: Array<{
    symbol: string
    previousQuantity: string | null
    quantity: string
    quantityChange: number
    statementUsdChange: number
    wallet: string
  }>
}

type ReviewSuggestion = {
  symbol: string | null
  action: string
  rationale: string
  counterargument: string
  citedSignal: string
}

type AiReview = {
  riskAssessment: string
  efficiencyAssessment: string
  discoveryAssessment: string
  risk: ReviewSuggestion[]
  efficiency: ReviewSuggestion[]
  discovery: Array<{ symbol: string; rationale: string; counterargument: string }>
  unknowns: string[]
  kaizen: string[]
}

type SavedReview = {
  id: number
  snapshotId: number
  inputPayload: unknown
  model: string
  output: AiReview
  createdAt: string
}

type Decision = {
  id: number
  snapshotId: number
  reviewId: number | null
  decision: string
  rationale: string
  createdAt: string
}

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
})

const percent = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 2,
})

const timestamp = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

const riskGroups: RiskGroup[] = [
  'BTC',
  'ETH',
  'Altcoins',
  'Stablecoins',
  'Wrapped',
  'Other',
]

function formatOptionalMoney(value: number | null) {
  return value === null ? '—' : money.format(value)
}

function formatOptionalPercent(value: number | null) {
  return value === null ? '—' : `${percent.format(value)}%`
}

function App() {
  const [snapshots, setSnapshots] = useState<SnapshotListItem[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [importing, setImporting] = useState(false)
  const [shockInputs, setShockInputs] = useState<Record<RiskGroup, string>>({
    BTC: '-40',
    ETH: '-50',
    Altcoins: '-70',
    Stablecoins: '0',
    Wrapped: '-70',
    Other: '-70',
  })
  const [reviewPayload, setReviewPayload] = useState<unknown>(null)
  const [reviewConsent, setReviewConsent] = useState(false)
  const [review, setReview] = useState<SavedReview | null>(null)
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [decisionText, setDecisionText] = useState('')
  const [rationaleText, setRationaleText] = useState('')
  const [reviewBusy, setReviewBusy] = useState(false)

  const stressShocks = Object.fromEntries(
    riskGroups.map((group) => [group, Number(shockInputs[group])]),
  ) as Record<RiskGroup, number>
  const stressValid = riskGroups.every((group) => (
    shockInputs[group].trim() !== ''
    && Number.isFinite(stressShocks[group])
    && stressShocks[group] >= -100
    && stressShocks[group] <= 100
  ))
  const stressCurrentValue = dashboard?.risk.positions.reduce(
    (sum, position) => sum + (position.usdValue ?? 0),
    0,
  ) ?? 0
  const stressValue = stressValid && dashboard
    ? dashboard.risk.positions.reduce((sum, position) => {
        if (position.usdValue === null) return sum
        return sum + position.usdValue * (1 + stressShocks[position.assetGroup] / 100)
      }, 0)
    : null
  const stressImpact = stressValue === null ? null : stressValue - stressCurrentValue

  useEffect(() => {
    if (!dashboard) return
    setShockInputs(Object.fromEntries(
      riskGroups.map((group) => [
        group,
        String(dashboard.risk.stressTest.assumptions[group]),
      ]),
    ) as Record<RiskGroup, string>)
  }, [dashboard])

  async function loadSnapshots(preferredId?: number) {
    const response = await fetch('/api/snapshots')
    if (!response.ok) throw new Error('Unable to load snapshots')
    const items = await response.json() as SnapshotListItem[]
    setSnapshots(items)
    if (items.length) {
      setSelectedId(preferredId ?? items[0].id)
    } else {
      setSelectedId(null)
    }
  }

  useEffect(() => {
    loadSnapshots().catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : 'Unable to load snapshots')
    })
  }, [])

  useEffect(() => {
    if (!selectedId) {
      setDashboard(null)
      return
    }
    setLoading(true)
    setError(null)
    setReviewPayload(null)
    setReview(null)
    setDecisions([])
    fetch(`/api/reviews/snapshot/${selectedId}`)
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok) throw new Error(body.error ?? 'Unable to load reviews')
        return body as { reviews: SavedReview[]; decisions: Decision[] }
      })
      .then((body) => {
        setReview(body.reviews[0] ?? null)
        setDecisions(body.decisions)
      })
      .catch(() => undefined)
    fetch(`/api/dashboard/${selectedId}`)
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok) throw new Error(body.error ?? 'Unable to load dashboard')
        return body as Dashboard
      })
      .then(setDashboard)
      .catch((caught: unknown) => {
        setDashboard(null)
        setError(caught instanceof Error ? caught.message : 'Unable to load dashboard')
      })
      .finally(() => setLoading(false))
  }, [selectedId])

  async function importStatement(file: File) {
    setImporting(true)
    setError(null)
    const form = new FormData()
    form.append('statement', file)
    try {
      const response = await fetch('/api/statements/import', {
        method: 'POST',
        body: form,
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? 'Unable to import statement')
      await loadSnapshots(body.snapshotId)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to import statement')
    } finally {
      setImporting(false)
    }
  }

  async function previewReview() {
    if (!selectedId) return
    setReviewBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/reviews/preview/${selectedId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stressAssumptions: stressShocks }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? 'Unable to preview AI review')
      setReviewPayload(body.payload)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to preview AI review')
    } finally {
      setReviewBusy(false)
    }
  }

  async function requestReview() {
    if (!selectedId) return
    setReviewBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/reviews/request/${selectedId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          consent: reviewConsent,
          stressAssumptions: stressShocks,
          payload: reviewPayload,
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? 'Unable to request AI review')
      setReview(body as SavedReview)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to request AI review')
    } finally {
      setReviewBusy(false)
    }
  }

  async function saveDecision() {
    if (!selectedId || !decisionText.trim() || !rationaleText.trim()) return
    setReviewBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/decisions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          snapshotId: selectedId,
          reviewId: review?.id ?? null,
          decision: decisionText,
          rationale: rationaleText,
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error ?? 'Unable to save decision')
      setDecisions((current) => [body as Decision, ...current])
      setDecisionText('')
      setRationaleText('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save decision')
    } finally {
      setReviewBusy(false)
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Crypto Portfolio AI Reviewer</p>
          <h1>Weekly review</h1>
        </div>
        <label className="import-button">
          {importing ? 'Importing...' : 'Import statement'}
          <input
            type="file"
            accept="application/pdf"
            disabled={importing}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void importStatement(file)
              event.target.value = ''
            }}
          />
        </label>
      </header>

      {snapshots.length > 0 && (
        <section className="snapshot-toolbar" aria-label="Snapshot selection">
          <label>
            Snapshot
            <select
              value={selectedId ?? ''}
              onChange={(event) => setSelectedId(Number(event.target.value))}
            >
              {snapshots.map((snapshot) => (
                <option key={snapshot.id} value={snapshot.id}>
                  {snapshot.report_start} to {snapshot.report_end}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}

      {error && <div className="notice error">{error}</div>}
      {loading && <div className="notice">Loading dashboard...</div>}

      {dashboard ? (
        <>
          <section className="metric-grid">
            <article className="card">
              <span>Current priced value</span>
              <strong>{money.format(dashboard.currentValue)}</strong>
              <small>
                {dashboard.pricesFetchedAt
                  ? `Prices as of ${timestamp.format(new Date(dashboard.pricesFetchedAt))}`
                  : 'Price timestamp unavailable'}
              </small>
            </article>
            <article className="card">
              <span>Statement closing value</span>
              <strong>{money.format(dashboard.statementValue.closing)}</strong>
            </article>
            <article className="card">
              <span>Period change</span>
              <strong className={dashboard.statementValue.change >= 0 ? 'positive' : 'negative'}>
                {money.format(dashboard.statementValue.change)}
                {' '}({percent.format(dashboard.statementValue.changePercentage)}%)
              </strong>
            </article>
            <article className="card">
              <span>Stablecoin share</span>
              <strong>{percent.format(dashboard.stablecoinShare)}%</strong>
            </article>
          </section>

          {dashboard.periodChange && (
            <section className="card comparison">
              <span>Compared with previous snapshot</span>
              <strong className={dashboard.periodChange.absolute >= 0 ? 'positive' : 'negative'}>
                {money.format(dashboard.periodChange.absolute)}
                {' '}({percent.format(dashboard.periodChange.percentage)}%)
              </strong>
              <small>
                Previous closing value: {money.format(dashboard.periodChange.previousClosingValue)}
              </small>
            </section>
          )}

          <section className="dashboard-grid">
            <article className="card table-card">
              <h2>Asset allocation</h2>
              <AllocationTable rows={dashboard.allocation} />
            </article>
            <article className="card table-card">
              <h2>Wallet allocation</h2>
              <AllocationTable rows={dashboard.walletAllocation} />
            </article>
          </section>

          <section className="risk-section">
            <h2>Risk signals and stress test</h2>
            {dashboard.risk.warnings.length > 0 ? (
              <ul className="risk-warnings">
                {dashboard.risk.warnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            ) : (
              <p className="risk-clear">No concentration threshold warnings.</p>
            )}
            <div className="dashboard-grid">
              <article className="card">
                <h2>Stress assumptions</h2>
                <p className="muted">
                  Adjust price shocks by asset group. Values range from -100% to +100%.
                </p>
                <div className="shock-list">
                  {riskGroups.map((group) => (
                    <label key={group}>
                      <span>{group}</span>
                      <span className="shock-input">
                        <input
                          aria-label={`${group} stress shock percentage`}
                          type="number"
                          min="-100"
                          max="100"
                          step="1"
                          value={shockInputs[group]}
                          onChange={(event) => setShockInputs((current) => ({
                            ...current,
                            [group]: event.target.value,
                          }))}
                        />
                        %
                      </span>
                    </label>
                  ))}
                </div>
                <div className="stress-result" aria-live="polite">
                  {stressImpact === null ? (
                    <p className="negative">Enter valid shocks between -100% and +100%.</p>
                  ) : (
                    <>
                      <span>Estimated stressed value</span>
                      <strong>{money.format(stressValue ?? 0)}</strong>
                      <span className={stressImpact <= 0 ? 'negative' : 'positive'}>
                        Scenario impact: {money.format(stressImpact)}
                        {' '}({percent.format(stressCurrentValue > 0
                          ? stressImpact / stressCurrentValue * 100
                          : 0)}%)
                      </span>
                      <small>
                        {dashboard.risk.unpricedPositionCount} unpriced holding(s) excluded
                      </small>
                    </>
                  )}
                </div>
              </article>
              <article className="card table-card">
                <h2>Liquidity and recent price changes</h2>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Asset</th>
                        <th>Market cap</th>
                        <th>24h volume</th>
                        <th>Volume / cap</th>
                        <th>7d</th>
                        <th>30d</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dashboard.risk.positions.map((position) => (
                        <tr key={position.symbol}>
                          <td>{position.symbol}</td>
                          <td>{formatOptionalMoney(position.marketCap)}</td>
                          <td>{formatOptionalMoney(position.usd24hVolume)}</td>
                          <td>
                            {position.marketCap && position.marketCap > 0
                              && position.usd24hVolume !== null
                              ? `${percent.format(position.usd24hVolume / position.marketCap * 100)}%`
                              : '—'}
                          </td>
                          <td>{formatOptionalPercent(position.usdChange7d)}</td>
                          <td>{formatOptionalPercent(position.usdChange30d)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            </div>
          </section>

          <section className="dashboard-grid">
            <article className="card concentration">
              <h2>Concentration</h2>
              {dashboard.concentration.largestHolding ? (
                <dl>
                  <div>
                    <dt>Largest holding</dt>
                    <dd>
                      {dashboard.concentration.largestHolding.symbol}
                      {' '}({percent.format(dashboard.concentration.largestHolding.percentage)}%)
                    </dd>
                  </div>
                  <div>
                    <dt>Top 3 share</dt>
                    <dd>{percent.format(dashboard.concentration.topThreeShare)}%</dd>
                  </div>
                  <div>
                    <dt>HHI</dt>
                    <dd>{dashboard.concentration.hhi.toFixed(3)}</dd>
                  </div>
                </dl>
              ) : (
                <p>No priced holdings.</p>
              )}
            </article>
            <article className="card table-card">
              <h2>Holding changes</h2>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Wallet</th>
                      <th>Quantity</th>
                      <th>Change</th>
                      <th>Statement USD change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.holdingChanges.map((change) => (
                      <tr key={change.symbol}>
                        <td>{change.symbol}</td>
                        <td>{change.wallet}</td>
                        <td>{change.quantity}</td>
                        <td>{change.quantityChange.toFixed(8)}</td>
                        <td>{money.format(change.statementUsdChange)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </article>
          </section>

          <section className="review-section">
            <h2>AI review and decision</h2>
            <article className="card">
              <p className="muted">
                Gemini receives only symbols, percentages and computed signals. The preview below is the exact provider summary payload.
                Gemini free-tier content may be used by Google for product improvement and human review.
              </p>
              <div className="review-actions">
                <button type="button" onClick={() => void previewReview()} disabled={reviewBusy}>
                  Preview provider payload
                </button>
                <label className="consent-label">
                  <input
                    type="checkbox"
                    checked={reviewConsent}
                    onChange={(event) => setReviewConsent(event.target.checked)}
                  />
                  I consent to sending this anonymized summary to Gemini
                </label>
                <button
                  type="button"
                  onClick={() => void requestReview()}
                  disabled={reviewBusy || reviewPayload === null || !reviewConsent}
                >
                  Request AI review
                </button>
              </div>
              {reviewPayload !== null && (
                <pre className="payload-preview">
                  {String(JSON.stringify(reviewPayload, null, 2))}
                </pre>
              )}
              {review && (
                <div className="review-output">
                  <h3>Structured review</h3>
                  <small>Model: {review.model}</small>
                  {(['risk', 'efficiency'] as const).map((section) => (
                    <div key={section}>
                      <h4>{section === 'risk' ? 'Risk' : 'Efficiency'}</h4>
                      <p>{review.output[`${section}Assessment`]}</p>
                      {review.output[section].length === 0 ? (
                        <p className="muted">No action suggested.</p>
                      ) : review.output[section].map((item, index) => (
                        <div className="review-item" key={`${section}-${index}`}>
                          <strong>{item.symbol ?? 'Portfolio'} — {item.action}</strong>
                          <p>{item.rationale}</p>
                          <p><b>Argument against:</b> {item.counterargument}</p>
                          {item.citedSignal && <small>Cited signal: {item.citedSignal}</small>}
                        </div>
                      ))}
                    </div>
                  ))}
                  <h4>Discovery</h4>
                  <p>{review.output.discoveryAssessment}</p>
                  {review.output.discovery.length === 0 ? (
                    <p className="muted">No discovery candidates suggested.</p>
                  ) : review.output.discovery.map((item, index) => (
                    <div className="review-item" key={`discovery-${index}`}>
                      <strong>{item.symbol}</strong>
                      <p>{item.rationale}</p>
                      <p><b>Argument against:</b> {item.counterargument}</p>
                    </div>
                  ))}
                  <h4>Unknowns</h4>
                  <ul>{review.output.unknowns.map((item) => <li key={item}>{item}</li>)}</ul>
                  <h4>Kaizen roadmap</h4>
                  <ul>{review.output.kaizen.map((item) => <li key={item}>{item}</li>)}</ul>
                </div>
              )}
            </article>

            <article className="card decision-card">
              <h3>Record decision</h3>
              <label>
                Decision
                <input
                  value={decisionText}
                  onChange={(event) => setDecisionText(event.target.value)}
                  placeholder="Hold, reduce, research, no action..."
                />
              </label>
              <label>
                Rationale
                <textarea
                  value={rationaleText}
                  onChange={(event) => setRationaleText(event.target.value)}
                  placeholder="What did you decide and why?"
                  rows={4}
                />
              </label>
              <button
                type="button"
                onClick={() => void saveDecision()}
                disabled={reviewBusy || !decisionText.trim() || !rationaleText.trim()}
              >
                Save decision
              </button>
              {decisions.length > 0 && (
                <div className="decision-history">
                  <h4>Decision history</h4>
                  {decisions.map((item) => (
                    <div className="review-item" key={item.id}>
                      <strong>{item.decision}</strong>
                      <p>{item.rationale}</p>
                      <small>{timestamp.format(new Date(item.createdAt))}</small>
                    </div>
                  ))}
                </div>
              )}
            </article>
          </section>
        </>
      ) : !loading && !error ? (
        <section className="card empty">
          <h2>No snapshots yet</h2>
          <p>Import a Binance account statement PDF to begin.</p>
        </section>
      ) : null}

      <footer>
        Market Data provided by{' '}
        <a href="https://www.coingecko.com/" target="_blank" rel="noreferrer">
          CoinGecko
        </a>
      </footer>
    </main>
  )
}

function AllocationTable({ rows }: { rows: Allocation[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>Value</th>
            <th>Share</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name}>
              <td>{row.name}</td>
              <td>{money.format(row.usdValue)}</td>
              <td>{percent.format(row.percentage)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default App
