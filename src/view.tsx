import React, { useState, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  Gamepad2,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  RotateCw,
  LogOut,
  CircleCheck,
  TriangleAlert,
  ArrowLeft,
  Radio,
  Bell,
  BellOff,
  UserRound,
} from 'lucide-react'
import { activityInfo, onDashboard, regulars, matchingFriends, type Box } from './core.ts'
import { playerDetail, playerInfo, tagKey, sameTitle, type Friend } from './presence.ts'
import type { Diagnostics } from './diagnostics.ts'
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
function Report({ report }: { report: Diagnostics }) {
  const m = report.consoleReport.data
  const r = report.remotePlay.data
  const onOff = (v: boolean | null) => v == null ? 'Unknown' : v ? 'Enabled' : 'Disabled'
  const warning = (v: boolean | null) => v == null ? 'Unknown' : v ? 'Warning' : 'None reported'
  return (
    <>
      <dl>
        <dt>Console management</dt>
        {m ? <>
          <div><dt>Reported power</dt><dd>{m.power}</dd></div>
          <div><dt>Remote management</dt><dd>{onOff(m.management)}</dd></div>
          <div><dt>Console streaming</dt><dd>{onOff(m.streaming)}</dd></div>
          <div><dt>Foreground app</dt><dd>{m.foreground ? 'Detected' : 'Unknown'}</dd></div>
          <div><dt>Media playback</dt><dd>{m.playback}</dd></div>
        </> : <dd className="error">{report.consoleReport.error}</dd>}
      </dl>
      <dl>
        <dt>Remote Play</dt>
        {r ? <>
          <div><dt>Console listing</dt><dd>{r.listed ? 'Listed · ' + r.power : 'Missing'}</dd></div>
          {r.listed && <>
            <div><dt>Wi-Fi warning</dt><dd>{warning(r.wireless)}</dd></div>
            <div><dt>Away from home</dt><dd>{warning(r.away)}</dd></div>
          </>}
          <div><dt>Your active sessions</dt><dd>{r.sessions == null ? 'Unknown' : r.sessions === 0 ? 'None reported' : r.sessions}</dd></div>
        </> : <dd className="error">{report.remotePlay.error}</dd>}
      </dl>
      <p>Xbox can report power as on even when commands fail. This check reads cloud records and leaves the console alone.</p>
      <footer>Checked {new Date(report.checked).toLocaleTimeString()}</footer>
    </>
  )
}
function Friends({ box }: { box: Box }) {
  const same = matchingFriends(box)
  const others = (box.friends || []).filter(f => !same.includes(f))
    .sort((a, b) => Number(b.presence.kind === 'game') - Number(a.presence.kind === 'game'))
  const row = (f: Friend) => (
    <div className="friend" key={f.tag}>
      <strong>{f.tag}</strong>
      <span>{playerDetail(f.presence)}</span>
    </div>
  )
  const shown = !same.length && !box.title ? others.slice(0, 2) : []
  const more = others.slice(shown.length)
  return (
    <div className="friends">
      {same.length > 0 && <>
        <strong className="match">Same title on Xbox</strong>
        {same.map(row)}
      </>}
      {!!shown.length && <>
        <strong>Friends active on Xbox</strong>
        {shown.map(row)}
      </>}
      {!!more.length && (
        <details>
          <summary>{same.length || shown.length ? 'Other friends on Xbox' : 'Friends active on Xbox'} ({more.length})</summary>
          {more.map(row)}
        </details>
      )}
      {same.length || others.length
        ? <div className="scope">Xbox doesn’t confirm which console they’re using.</div>
        : <span>{box.friends ? 'No other friends shared Xbox activity.' : 'Xbox friends list unavailable.'}</span>}
    </div>
  )
}
function Panel() {
  const [details, show] = useState(false)
  const [editing, edit] = useState(false)
  const [tag, setTag] = useState('')
  const [choices, setChoices] = useState<string[]>([])
  const [expired, expire] = useState(false)
  const [report, record] = useState<Diagnostics>()
  const [checking, checkingNow] = useState(false)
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
  useEffect(() => {
    expire(false)
    if (!state?.seen) return
    const timer = setTimeout(() => expire(true), Math.max(0, state.seen + 60000 - Date.now()))
    return () => clearTimeout(timer)
  }, [state?.seen])
  async function act(key: string, arg?: string) {
    issue('')
    try {
      if (key === 'diagnose') {
        show(true)
        checkingNow(true)
        record(undefined)
        try {
          record(await bridge.call(key, arg))
        } finally {
          checkingNow(false)
        }
        return
      }
      await bridge.call(key, arg)
      if (['player','logout','removePlayer'].includes(key)) { edit(false); setTag(''); setChoices([]) }
      if (key === 'copy') {
        mark(true)
        setTimeout(() => mark(false), 2000)
      }
    } catch (e: any) {
      issue(e.message)
    }
  }
  if (!state) return <main>{error || 'Loading…'}</main>
  const { signed, boxes, selected, refreshing, busy, code, login, message, success, watchUntil, watchResult, tags, hint } = state
  const seen = expired ? 0 : state.seen
  const b: Box | undefined = boxes.find((box: Box) => box.id === selected)
  const locked = busy || refreshing
  const sleep = b?.power === 'ConnectedStandby'
  const activity = b && seen ? activityInfo(b) : null
  const people = b && seen ? regulars(b) : []
  people.sort((a,b)=> Number(playerInfo(b.presence).active)-Number(playerInfo(a.presence).active))
  const active = people.filter(f=>playerInfo(f.presence).active)
  const direct = seen && b?.power==='On' && (b.playing || (b.focus && !onDashboard(b)) || (!active.length && (b.focus || b.signedIn)))
  const matches = choices.filter(t=>tagKey(t).includes(tagKey(tag)))
  async function setup() {
    issue('')
    setTag(hint || '')
    edit(true)
    try { setChoices(await bridge.call('friends')) } catch { setChoices([]) }
  }
  const blocked =
    !b || !seen || locked || b.manage === false || !['ConnectedStandby', 'On'].includes(b.power)
  const status =
    (
      { On: 'Reported on', ConnectedStandby: 'Asleep', Off: 'Reported off', SystemUpdate: 'Updating' } as Record<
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
          : !seen ? (refreshing ? 'Checking Xbox activity…' : 'Check again before connecting or restarting.')
          : b?.power === 'Unknown' ? 'Unable to verify console power. Restart disabled.'
          : active.length || direct ? 'Check with the player before connecting or restarting.'
          : 'Missing activity doesn’t mean the Xbox is free.'
  const err = error || state.error
  if (editing && signed) return (
    <main className="details player-settings">
      <header>
        <button aria-label="Back to Xbox Rescue" disabled={locked} onClick={() => { edit(false); issue(''); setTag('') }}><ArrowLeft /></button>
        Players on this Xbox
      </header>
      <section>
        <h1>Add a player</h1>
        <p>Your signed-in account is always checked. Add the other people who use {b?.name || 'this console'}.</p>
        <form onSubmit={e => { e.preventDefault(); if (!locked && tag.trim()) void act('player', tag.trim()) }}>
          <label htmlFor="gamertag">Search friends or enter an exact gamertag</label>
          <input id="gamertag" autoComplete="off" spellCheck={false} autoFocus maxLength={32}
            placeholder="Include numbers and any # suffix" disabled={locked} value={tag}
            onChange={e => { setTag(e.target.value); issue('') }} />
          {matches.length > 0 && <div className="choices">{matches.map(t=>
            <button key={t} type="button" disabled={locked || tags.includes(t)} onClick={()=>act('player',t)}>
              <UserRound /> {t} <span>{tags.includes(t) ? 'Added' : 'Add'}</span>
            </button>)}</div>}
          {tag && !matches.length && <p>No matching friends found. Check the complete gamertag before adding it.</p>}
          <button className="main" disabled={locked || !tag.trim() || (!!hint && tagKey(tag)===tagKey(hint))} type="submit">
            {refreshing ? 'Checking…' : 'Add gamertag'}
          </button>
        </form>
        {error && <p role="alert" className="error">{error}</p>}
        {tags.length > 0 && <div className="choices">{tags.map((t:string)=>
          <button key={t} disabled={locked} onClick={()=>act('removePlayer',t)}>{t}<span>Remove</span></button>)}</div>}
        <p>Only activity shared with your account is visible. Player choices are encrypted on this PC. Changing them stops the current watch.</p>
      </section>
    </main>
  )
  if (details && signed && b) return (
    <main className="details">
      <header>
        <button aria-label="Back to Xbox Rescue" disabled={checking} onClick={() => { show(false); issue('') }}><ArrowLeft /></button>
        Connection details
        <button disabled={locked || checking} className="quiet" onClick={() => act('diagnose', selected)}>
          <RefreshCw className={checking ? 'spin' : ''} /> Recheck
        </button>
      </header>
      <section>
        <h1>{b.name}</h1>
        {checking ? <p role="status">Checking Xbox management and Remote Play…</p>
          : error ? <p role="alert" className="error">{error}</p>
          : report && <Report report={report} />}
      </section>
    </main>
  )
  return (
    <main className={signed && b ? 'linked' : ''}>
      <header>
        <span className="logo">
          <Activity size={20} strokeWidth={2.7} />
        </span>
        Xbox Rescue <span className="version">v{process.env.APP_VERSION}</span>
        {signed && (
          <button className="quiet" disabled={busy} onClick={() => act('logout')}>
            <LogOut /> Sign out
          </button>
        )}
      </header>
      <section>
        {(!signed || !b) && <ConsoleArt />}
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
                    <span className={seen && b.power === 'On' ? 'dot online' : 'dot'} />
                    {seen ? status : refreshing ? 'Checking…' : 'Status unavailable'}
                    <span>·</span>
                    {b.model.replace(/^XboxSeries([XS])$/, 'Xbox Series $1')}
                  </>
                )}
                <button
                  className="refresh"
                  title="Refresh console and player activity without connecting"
                  aria-label="Refresh console and player activity"
                  disabled={locked}
                  onClick={() => act('refresh')}
                >
                  <RefreshCw className={refreshing ? 'spin' : ''} />
                  {b ? 'Check now' : 'Refresh'}
                </button>
              </div>
            </div>
            {b && <>
              <div aria-live="polite" className={'summary ' + (direct || active.length ? 'occupied' : 'uncertain')}>
                <div className="summary-label"><Gamepad2 size={21}/>{direct ? 'This Xbox' : active.length ? 'Player activity' : 'Activity check'}</div>
                <h2>{activity?.label || (refreshing ? 'Checking activity…' : 'Check again')}</h2>
                <div className="summary-detail">{activity?.detail || 'Waiting for a fresh reading.'}</div>
                {!!active.length && !direct && <small>Xbox doesn’t identify the console for this profile.</small>}
              </div>
              <div className="signals">
                <div className="players-head"><strong>Players</strong>
                  <button className="change" disabled={locked} onClick={setup}>{tags.length ? 'Manage players' : '+ Add player'}</button>
                </div>
                {people.map(({tag:name,presence:p},i)=>{
                  const status = playerInfo(p)
                  return <div className={'person' + (status.active?' active':'')} key={name+i}>
                    <UserRound size={18}/>
                    <div><strong>{name}</strong>
                      {name===b.suggestion && <small>Possible friend match</small>}
                      <span>{playerDetail(p)}</span></div>
                    <span className="badge">{sameTitle(b,p) ? 'Same title' : status.label}</span>
                  </div>
                })}
                {!!b.suggestion && !!seen && <button className="own" disabled={locked} onClick={()=>act('player',b.suggestion)}>Save {b.suggestion}</button>}
                {seen > 0 && <Friends box={b} />}
              </div>
            </>}
            <button className={'main' + (b ? ' restart' : '')} disabled={blocked} onClick={() => act('restart', selected)}>
              <RotateCw className={busy ? 'spin' : ''} />
              {busy ? 'Checking restart…' : sleep ? 'Review wake & restart…' : 'Review restart…'}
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
            {b && (
              <footer>
                {watchUntil ? (
                  <button className="watch" title="Stop checking for changes" onClick={() => act('stopWatch')}>
                    <BellOff /> Stop watch
                  </button>
                ) : (
                  <button className="watch" disabled={locked || !seen || !['On','Off','ConnectedStandby'].includes(b.power)}
                    title="Alert me to a power return or new activity for one hour, even when minimized"
                    onClick={() => act('watch', selected)}>
                    <Bell /> Watch for 1 hour
                  </button>
                )}
                <button className="inspect" disabled={locked} onClick={() => act('diagnose', selected)}>
                  <Radio /> Connection details
                </button>
                <div className="checked">
                  {seen > 0 ? 'Checked ' + new Date(seen).toLocaleTimeString() : 'Status unavailable'}
                  {watchUntil > 0 && ' · Watching until ' + new Date(watchUntil).toLocaleTimeString()}
                </div>
                {watchResult && <div role="status" className="watch-result">{watchResult}</div>}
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
