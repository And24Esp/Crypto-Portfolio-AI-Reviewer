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
  holdingChanges: Array<{
    symbol: string
    previousQuantity: string | null
    quantity: string
    quantityChange: number
    statementUsdChange: number
    wallet: string
  }>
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

function App() {
  const [snapshots, setSnapshots] = useState<SnapshotListItem[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [importing, setImporting] = useState(false)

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

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Portfolio Compass</p>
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
