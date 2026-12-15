import React, { useState, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  RotateCw,
  LogOut,
  CircleCheck,
  TriangleAlert,
} from 'lucide-react'
import type { Box } from './core.ts'
import './view.css'
const bridge = (window as any).rescue

function ConsoleArt() {
  return (
    <svg className="art" aria-hidden="true" viewBox="0 0 340 166">
      <defs>
        <radialGradient id="a">
          <stop stopColor="#57d693" stopOpacity=".27" />
          <stop offset="1" stopColor="#57d693" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="b" x2=".6" y2="1">
          <stop stopColor="#f7fafb" />
          <stop offset="1" stopColor="#adbbbe" />
        </linearGradient>
        <pattern id="c" width="3.4" height="3.4" patternUnits="userSpaceOnUse">
          <circle cx="1.7" cy="1.7" r="1.15" fill="#050b10" />
        </pattern>
        <pattern id="d" width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" fill="#475357" />
        </pattern>
      </defs>
      <ellipse cx="170" cy="88" rx="168" ry="82" fill="url(#a)" />
      {[68, 93, 118].map((r, i) => (
        <circle
          key={r}
          cx="170"
          cy="84"
          r={r}
          stroke="#8aefbd"
          strokeOpacity={0.15 - i * 0.035}
          fill="none"
          strokeDasharray={i === 1 ? '2 5' : ''}
        />
      ))}
      <ellipse cx="170" cy="142" rx="77" ry="9" fill="#050b10" opacity=".48" />
      <g transform="translate(127 13)">
        <path d="M0 9 68 0 89 6 22 18Z" fill="#dce6e7" />
        <path d="M0 9 22 18 22 137 0 121Z" fill="#83979b" />
        <path d="M22 18 89 6 89 119 22 137Z" fill="url(#b)" />
        <g transform="matrix(1 -.21 0 1 55 50)">
          <circle r="30" fill="#1f282c" />
          <circle r="29" fill="url(#c)" />
        </g>
        <path d="M24 20 87 8V15L24 27Z M24 125 87 109V117L24 134Z" fill="url(#d)" />
        <ellipse cx="11" cy="25" rx="4.6" ry="5.5" fill="#263437" />
        <path d="M8 21Q12 24 14 29M14 22Q10 23 8 28" stroke="white" strokeWidth="1.1" />
        <path d="M8 110l7 4v4l-7-4Z" fill="#233338" />
        <circle cx="11" cy="104" r="2" fill="#445459" />
      </g>
    </svg>
  )
}
function Panel() {
  const [state, set] = useState<any>(),
    [error, issue] = useState(''),
    [copied, mark] = useState(false)
  useEffect(() => {
    bridge.listen(set)
    bridge
      .call('get')
      .then(set)
      .catch((e: Error) => issue(e.message))
  }, [])
  async function act(key: string, arg?: string) {
    issue('')
    try {
      await bridge.call(key, arg)
      if (key === 'copy') {
        mark(true)
        setTimeout(() => mark(false), 2000)
      }
    } catch (e: any) {
      issue(e.message)
    }
  }
  if (!state) return <main>{error || 'Loading…'}</main>
  const { signed, boxes, selected, refreshing, busy, code, login, seen, message, success } = state
  const b: Box | undefined = boxes.find((box: Box) => box.id === selected)
  const locked = busy || refreshing
  const sleep = b?.power === 'ConnectedStandby'
  const blocked =
    !b || locked || b.manage === false || !['ConnectedStandby', 'On', 'Unknown'].includes(b.power)
  const status =
    (
      { On: 'Online', ConnectedStandby: 'Asleep', Off: 'Offline', SystemUpdate: 'Updating' } as Record<
        string,
        string
      >
    )[b?.power || ''] || 'Status unknown'
  const warning =
    b?.manage === false
      ? 'Enable remote features on your Xbox.'
      : b?.power === 'Off'
        ? 'Xbox is offline. Turn it on and refresh.'
        : b?.power === 'SystemUpdate'
          ? 'Please wait for the system update to finish.'
          : 'Restarting interrupts anyone playing.'
  const err = error || state.error
  return (
    <main>
      <header>
        <span className="logo">
          <Activity size={20} strokeWidth={2.7} />
        </span>
        Xbox Rescue
        {signed && (
          <button className="quiet" disabled={busy} onClick={() => act('logout')}>
            <LogOut /> Sign out
          </button>
        )}
      </header>
      <section>
        <ConsoleArt />
        {signed ? (
          <>
            <div className="identity">
              {boxes.length > 1 || (!b && boxes.length) ? (
                <select
                  aria-label="Console"
                  disabled={locked}
                  value={selected}
                  onChange={(e) => act('choose', e.target.value)}
                >
                  <option value="" disabled>
                    Choose Xbox
                  </option>
                  {boxes.map((x: Box) => (
                    <option key={x.id} value={x.id}>
                      {x.name} · {x.id.slice(-4)}
                    </option>
                  ))}
                </select>
              ) : (
                <h1>{b?.name || (refreshing ? 'Finding Xbox…' : 'No Xbox linked')}</h1>
              )}
              <div className="meta">
                {b && (
                  <>
                    <span className={b.power === 'On' ? 'dot online' : 'dot'} />
                    {status}
                    <span>·</span>
                    {b.model.replace(/^XboxSeries([XS])$/, 'Xbox Series $1')}
                  </>
                )}
                <button
                  className="refresh"
                  title="Refresh console status"
                  aria-label="Refresh console status"
                  disabled={locked}
                  onClick={() => act('refresh')}
                >
                  <RefreshCw className={refreshing ? 'spin' : ''} />
                  {!b && 'Refresh'}
                </button>
              </div>
            </div>
            <button className="main" disabled={blocked} onClick={() => act('restart', selected)}>
              <RotateCw className={busy ? 'spin' : ''} />
              {busy ? 'Restarting…' : sleep ? 'Wake & restart' : 'Restart Xbox'}
            </button>
            <div role="status" className={err ? 'error' : success ? 'success' : ''}>
              {err ? (
                <>
                  <TriangleAlert />
                  {err}
                </>
              ) : message ? (
                <>
                  {success && <CircleCheck />}
                  {message}
                </>
              ) : b ? (
                warning
              ) : (
                'Select the console to restart.'
              )}
            </div>
            {b && seen > 0 && (
              <footer>
                Checked {new Date(seen).toLocaleTimeString()}
                {b.activity && '  ·  ' + b.activity}
              </footer>
            )}
          </>
        ) : code ? (
          <>
            <h1>Enter this code at Microsoft</h1>
            <div className="code">
              {code}
              <button aria-label="Copy code" onClick={() => act('copy')}>
                {copied ? <Check /> : <Copy />}
              </button>
            </div>
            <button className="main" onClick={() => act('browser')}>
              Open Microsoft <ExternalLink />
            </button>
            <button className="cancel" onClick={() => act('logout')}>
              Cancel sign-in
            </button>
          </>
        ) : (
          <>
            <h1>Link your Xbox</h1>
            <p>Use the Microsoft account saved on the console.</p>
            <button className="main" disabled={login} onClick={() => act('login')}>
              {login ? 'Requesting code…' : 'Sign in with Microsoft'}
              <ExternalLink />
            </button>
          </>
        )}
        {!signed && err && (
          <div role="status" className="error">
            {err}
          </div>
        )}
      </section>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Panel />)
