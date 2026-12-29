import { useEffect, useState } from 'react'
import './App.css'

type Health = {
  status: 'ok'
  service: string
}

function App() {
  const [health, setHealth] = useState<Health | null>(null)

  useEffect(() => {
    fetch('/api/health')
      .then((response) => response.json())
      .then(setHealth)
      .catch(() => setHealth(null))
  }, [])

  return (
    <main>
      <p className="eyebrow">Phase 0</p>
      <h1>Portfolio Compass</h1>
      <p>Weekly crypto portfolio review</p>
      <p>
        Server status:{' '}
        <strong>{health ? `${health.status} (${health.service})` : 'Unavailable'}</strong>
      </p>
      <footer>
        <a
          href="https://www.coingecko.com/"
          target="_blank"
          rel="noreferrer"
        >
          Data provided by CoinGecko
        </a>
      </footer>
    </main>
  )
}

export default App
