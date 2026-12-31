import { useEffect, useState } from 'react'
import './App.css'

type Balance = {
  location_id: string
  cylinder_type_id: string
  inventory_state: string
  quantity: number
}

const apiBase = import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8787'

function App() {
  const [token, setToken] = useState(() => localStorage.getItem('ims_bearer_token') ?? '')
  const [deviceId, setDeviceId] = useState(() => localStorage.getItem('ims_device_id') ?? '')
  const [activeView, setActiveView] = useState<'overview' | 'consignments' | 'trips'>('overview')
  const [consignments, setConsignments] = useState<Array<{ id: string; status: string; challan_reference?: string }>>([])
  const [trips, setTrips] = useState<Array<{ id: string; trip_number: string; status: string }>>([])
  const [balances, setBalances] = useState<Balance[]>([])
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([])
  const [status, setStatus] = useState('Disconnected')
  const [message, setMessage] = useState('Enter a bearer session token to load inventory.')
  const [consignmentChallan, setConsignmentChallan] = useState('')
  const [consignmentExpected, setConsignmentExpected] = useState('0')
  const [tripNumber, setTripNumber] = useState('')
  const [truckLocationId, setTruckLocationId] = useState('')

  useEffect(() => {
    fetch(`${apiBase}/api/v1/health`)
      .then(response => response.ok ? setStatus('API online') : setStatus('API unavailable'))
      .catch(() => setStatus('API unavailable'))
  }, [])

  async function loadInventory() {
    if (!token.trim()) {
      setMessage('A bearer session token is required.')
      return
    }
    localStorage.setItem('ims_bearer_token', token.trim())
    localStorage.setItem('ims_device_id', deviceId.trim())
    const headers = { authorization: `Bearer ${token.trim()}`, 'x-device-id': deviceId.trim() }
    try {
      const [balanceResponse, locationResponse] = await Promise.all([
        fetch(`${apiBase}/api/v1/inventory/balances`, { headers }),
        fetch(`${apiBase}/api/v1/locations`, { headers })
      ])
      if (!balanceResponse.ok || !locationResponse.ok) {
        const body = await balanceResponse.json().catch(() => ({ error: { message: 'Unable to load inventory.' } }))
        setMessage(body.error?.message ?? 'Unable to load inventory.')
        setStatus('Session denied')
        return
      }
      const balanceBody = await balanceResponse.json() as { balances: Balance[] }
      const locationBody = await locationResponse.json() as { locations: Array<{ id: string; name: string }> }
      setBalances(balanceBody.balances ?? [])
      setLocations(locationBody.locations ?? [])
      setMessage(`${balanceBody.balances?.length ?? 0} balance records loaded from the authoritative server.`)
      setStatus('Session active')
    } catch {
      setMessage('The API could not be reached. Check network and API base configuration.')
      setStatus('API unavailable')
    }
  }

  async function loadOperational(view: 'consignments' | 'trips') {
    setActiveView(view)
    if (!token.trim()) {
      setMessage('A bearer session token is required.')
      return
    }
    const headers = { authorization: `Bearer ${token.trim()}`, 'x-device-id': deviceId.trim() }
    try {
      const path = view === 'consignments' ? '/api/v1/plant-consignments' : '/api/v1/truck-trips'
      const response = await fetch(`${apiBase}${path}`, { headers })
      if (!response.ok) {
        setMessage(`Unable to load ${view}.`)
        return
      }
      const body = await response.json()
      if (view === 'consignments') setConsignments(body.consignments ?? [])
      else setTrips(body.trips ?? [])
    } catch {
      setMessage(`Unable to reach ${view}.`)
    }
  }

  function logout() {
    localStorage.removeItem('ims_bearer_token')
    localStorage.removeItem('ims_device_id')
    setToken('')
    setDeviceId('')
    setBalances([])
    setLocations([])
    setStatus('Disconnected')
    setMessage('Bearer session cleared locally.')
  }

  async function createConsignment() {
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token.trim()}`, 'x-device-id': deviceId.trim() }
    const response = await fetch(`${apiBase}/api/v1/plant-consignments`, { method: 'POST', headers, body: JSON.stringify({ challan_reference: consignmentChallan || undefined, expected_filled_quantity: Number(consignmentExpected), empty_quantity_dispatched: 0 }) })
    const body = await response.json()
    setMessage(response.ok ? `Consignment ${body.consignment.id} created.` : body.error?.message ?? 'Consignment creation failed.')
    if (response.ok) await loadOperational('consignments')
  }

  async function createTrip() {
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token.trim()}`, 'x-device-id': deviceId.trim() }
    const response = await fetch(`${apiBase}/api/v1/truck-trips`, { method: 'POST', headers, body: JSON.stringify({ trip_number: tripNumber, truck_location_id: truckLocationId }) })
    const body = await response.json()
    setMessage(response.ok ? `Truck trip ${body.trip.id} created.` : body.error?.message ?? 'Truck trip creation failed.')
    if (response.ok) await loadOperational('trips')
  }

  const locationNames = new Map(locations.map(location => [location.id, location.name]))

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><strong>IMS</strong><span>Inventory management</span></div>
        <nav aria-label="Primary navigation">
          <button className={`nav-item ${activeView === 'overview' ? 'active' : ''}`} onClick={() => setActiveView('overview')}>Overview</button>
          <button className={`nav-item ${activeView === 'consignments' ? 'active' : ''}`} onClick={() => loadOperational('consignments')}>Consignments</button>
          <button className={`nav-item ${activeView === 'trips' ? 'active' : ''}`} onClick={() => loadOperational('trips')}>Truck trips</button>
          <button className="nav-item" disabled>Audit history</button>
        </nav>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">AUTHORITATIVE INVENTORY</p>
            <h1>Operations overview</h1>
          </div>
          <span className={`status ${status === 'Session active' || status === 'API online' ? 'online' : ''}`}>{status}</span>
        </header>

        <section className="session-panel">
          <label htmlFor="bearer">Bearer session</label>
          <div className="session-controls">
            <input
              id="bearer"
              type="password"
              value={token}
              onChange={event => setToken(event.target.value)}
              placeholder="Paste the short-lived bearer token"
            />
            <input
              id="device"
              value={deviceId}
              onChange={event => setDeviceId(event.target.value)}
              placeholder="Registered device ID"
            />
            <button className="primary" type="button" onClick={loadInventory}>Load inventory</button>
            <button className="secondary" type="button" onClick={logout}>Clear</button>
          </div>
          <p className="message">{message}</p>
        </section>

        <section className="metric-grid" aria-label="Inventory summary">
          <article><span>Good filled</span><strong>{balances.filter(item => item.inventory_state === 'FILLED_GOOD').reduce((sum, item) => sum + item.quantity, 0)}</strong></article>
          <article><span>Good empty</span><strong>{balances.filter(item => item.inventory_state === 'EMPTY_GOOD').reduce((sum, item) => sum + item.quantity, 0)}</strong></article>
          <article><span>Damaged filled</span><strong>{balances.filter(item => item.inventory_state === 'FILLED_DAMAGED').reduce((sum, item) => sum + item.quantity, 0)}</strong></article>
          <article><span>Damaged empty</span><strong>{balances.filter(item => item.inventory_state === 'EMPTY_DAMAGED').reduce((sum, item) => sum + item.quantity, 0)}</strong></article>
        </section>

        <section className="table-card">
          <div className="table-header"><h2>Inventory balances</h2><span>{balances.length} records</span></div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Location</th><th>Cylinder type</th><th>State</th><th>Quantity</th></tr></thead>
              <tbody>
                {balances.map((balance, index) => (
                  <tr key={`${balance.location_id}-${balance.cylinder_type_id}-${balance.inventory_state}-${index}`}>
                    <td>{locationNames.get(balance.location_id) ?? balance.location_id}</td>
                    <td>{balance.cylinder_type_id}</td>
                    <td><span className="state">{balance.inventory_state.replaceAll('_', ' ')}</span></td>
                    <td><strong>{balance.quantity}</strong></td>
                  </tr>
                ))}
                {!balances.length && <tr><td colSpan={4} className="empty">No balances loaded</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {activeView === 'consignments' && (
          <section className="table-card">
            <div className="table-header"><h2>Plant consignments</h2><span>{consignments.length} records</span></div>
            <div className="table-scroll"><table><thead><tr><th>Consignment</th><th>Challan</th><th>Status</th></tr></thead><tbody>
              {consignments.map(item => <tr key={item.id}><td>{item.id}</td><td>{item.challan_reference ?? '—'}</td><td><span className="state">{item.status}</span></td></tr>)}
              {!consignments.length && <tr><td colSpan={3} className="empty">No consignments loaded</td></tr>}
            </tbody></table></div>
            <div className="operation-form">
              <input value={consignmentChallan} onChange={event => setConsignmentChallan(event.target.value)} placeholder="Challan reference" />
              <input type="number" min="0" value={consignmentExpected} onChange={event => setConsignmentExpected(event.target.value)} placeholder="Expected filled quantity" />
              <button className="primary" type="button" onClick={createConsignment}>Create consignment</button>
            </div>
          </section>
        )}
        {activeView === 'trips' && (
          <section className="table-card">
            <div className="table-header"><h2>Truck trips</h2><span>{trips.length} records</span></div>
            <div className="table-scroll"><table><thead><tr><th>Trip</th><th>Trip number</th><th>Status</th></tr></thead><tbody>
              {trips.map(item => <tr key={item.id}><td>{item.id}</td><td>{item.trip_number}</td><td><span className="state">{item.status}</span></td></tr>)}
              {!trips.length && <tr><td colSpan={3} className="empty">No trips loaded</td></tr>}
            </tbody></table></div>
            <div className="operation-form">
              <input value={tripNumber} onChange={event => setTripNumber(event.target.value)} placeholder="Trip number" />
              <input value={truckLocationId} onChange={event => setTruckLocationId(event.target.value)} placeholder="Truck location ID" />
              <button className="primary" type="button" onClick={createTrip}>Create trip</button>
            </div>
          </section>
        )}
      </section>
    </main>
  )
}

export default App
