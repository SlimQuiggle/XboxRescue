import { Account, timed } from './api.ts'
import { Notice, safeError } from './core.ts'

// Keep diagnostics separate from commands. Only return fixed labels and counts.
// An Xbox listed as On by either service may be unreachable.
function power(value: unknown) {
  switch (value) {
    case 'On': return 'On'
    case 'ConnectedStandby': return 'Asleep'
    case 'SystemUpdate': return 'Updating'
    case 'Off': return 'Off'
    case 'Booting': return 'Starting'
    case 'Restarting': return 'Restarting'
    default: return 'Unknown'
  }
}
function flag(value: unknown) {
  if (value === true || value === 'True' || value === 'true') return true
  if (value === false || value === 'False' || value === 'false') return false
  return null
}
async function management(a: Account, id: string) {
  const x = await a.remote('/consoles/' + encodeURIComponent(id))
  const b = x.result ?? x
  if (b.id && b.id !== id) throw new Notice('Console mismatch.')
  return {
    power: power(b.powerState),
    management: flag(b.remoteManagementEnabled),
    streaming: flag(b.consoleStreamingEnabled),
    foreground: typeof b.focusAppAumid === 'string' && !!b.focusAppAumid.trim(),
    playback: ['Playing', 'Paused', 'Stopped'].includes(b.playbackState) ? String(b.playbackState) : 'Unknown',
  }
}

async function streaming(a: Account, id: string) {
  await a.ready()
  const ticket = await timed(a.ms.getGssvToken(), 'Could not authorize Remote Play.')
  const x = await timed(a.ms.getStreamToken(ticket.data.Token, 'xhome'), 'Remote Play login failed.')
  const region = x.getDefaultRegion() ?? x.getRegions()[0]
  if (!region?.baseUri || !x.data.gsToken || a.store.closed) throw new Notice('No Remote Play region available.')
  const u = new URL(region.baseUri)
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.xboxlive.com') || u.port || u.username || u.password)
    throw new Notice('Unexpected Remote Play service.')
  async function get(path: '/v6/servers/home' | '/v5/sessions/home/active') {
    const r = await fetch(u.origin + path, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + x.data.gsToken, 'X-Gssv-Client': 'XboxComBrowser' },
      redirect: 'error',
      signal: AbortSignal.any([a.cancel.signal, AbortSignal.timeout(12000)]),
    })
    if (!r.ok) throw new Notice('Remote Play returned ' + r.status + '.')
    const raw = await r.text()
    return raw.trim() ? JSON.parse(raw) : null
  }
  const [catalog, active] = await Promise.all([
    get('/v6/servers/home'),
    get('/v5/sessions/home/active').catch(() => undefined),
  ])
  const servers = catalog?.results ?? catalog?.servers ?? catalog?.result ?? catalog
  if (!Array.isArray(servers)) throw new Notice('Remote Play list unavailable.')
  const target = servers.find(s => (s?.serverId ?? s?.id) === id)
  const sessions = active?.results ?? active?.sessions ?? active?.result ?? active
  return {
    listed: !!target,
    power: power(target?.powerState),
    wireless: flag(target?.wirelessWarning),
    away: flag(target?.outOfHomeWarning),
    sessions: Array.isArray(sessions) ? sessions.length : active === null ? 0 : null,
  }
}

async function inspect<T>(read: Promise<T>) {
  try {
    return { data: await read, error: '' }
  } catch (e) {
    return { data: null, error: e instanceof Notice ? safeError(e) : 'Service unavailable.' }
  }
}

export async function diagnose(a: Account, id: string) {
  if (!a.linked.has(id)) throw new Notice('Choose a linked console.')
  const [consoleReport, remotePlay] = await Promise.all([
    inspect(management(a, id)),
    inspect(streaming(a, id)),
  ])
  return { consoleReport, remotePlay, checked: Date.now() }
}
export type Diagnostics = Awaited<ReturnType<typeof diagnose>>
