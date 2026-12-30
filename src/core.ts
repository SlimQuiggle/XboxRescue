import { clean, playerDetail, playerInfo, sameTitle, titleId, type Friend, type Presence } from './presence.ts'

export class Notice extends Error {}
export class DeliveryError extends Notice {
  constructor(command: Power) {
    super(command === 'WakeUp'
      ? 'ErrorCallingWNS · Xbox could not deliver the wake request. No restart sent. Turn on the console locally.'
      : 'ErrorCallingWNS · Restart unverified. Xbox could not deliver the request. If this persists, restart at the console.')
  }
}
export const safeError = (e: any) =>
  e instanceof Notice ? e.message : 'Unexpected error. Refresh and try again.'
export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
export function boxInfo(x: any) {
  if (!x?.id || typeof x.id !== 'string') throw new Notice('Missing console ID.')
  const flag = (v: any) => (v == null ? null : String(v).toLowerCase() === 'true')
  const focus = clean(x.focusAppAumid ?? x.focusAppAUMID, 256)
  return {
    id: x.id,
    name: String(x.name || 'Xbox'),
    model: String(x.consoleType || 'Xbox'),
    power: String(x.powerState || 'Unknown'),
    manage: flag(x.remoteManagementEnabled),
    signedIn: /^(?:signedin|loggedin|signedon|loggedon)$/i.test(clean(x.loginState).replace(/[ _-]/g,'')),
    playing: /^playing$/i.test(clean(x.playbackState)),
    focus,
    title: '',
    titleId: '',
    game: false,
    activity: focus.split('!')[0].slice(0, 96),
    presence: undefined as Presence | undefined,
    friends: null as Friend[] | null,
    owner: 'Your profile',
    suggestion: '',
    players: [] as Friend[],
  }
}
export type Box = ReturnType<typeof boxInfo>
export type Power = 'WakeUp' | 'Reboot'
export function regulars(b: Box): Friend[] {
  return [...(b.players ?? []), ...(b.presence ? [{tag:b.owner || 'Your profile',presence:b.presence}] : [])]
}
export function matchingFriends(b: Box) {
  return b.friends?.filter(f => sameTitle(b, f.presence)) ?? []
}
function matches(b: Box) {
  return matchingFriends(b).map(f => f.tag).sort()
}
export function sameActivity(a: Box, b: Box) {
  return a.id === b.id && a.signedIn === b.signedIn && a.power === b.power && a.focus === b.focus && a.playing === b.playing &&
    a.titleId === b.titleId && a.title === b.title && a.game === b.game &&
    a.presence?.kind === b.presence?.kind && a.presence?.id === b.presence?.id &&
    a.presence?.title === b.presence?.title &&
    JSON.stringify(playerSnapshot(a)) === JSON.stringify(playerSnapshot(b)) &&
    JSON.stringify(matches(a)) === JSON.stringify(matches(b))
}
function playerSnapshot(b: Box) {
  return b.players?.map(({tag,presence:p}) => [tag, p.kind, p.id, p.title]) ?? []
}
// A cloud response is not a heartbeat. Require two matching new observations
// before alerting. Missing fields and network failures cannot signal recovery.
export class ChangeWatch {
  readonly id: string
  readonly until: number
  private initial: string
  private initialPlayer: string
  private pending = ''
  private leftOn = false
  constructor(box: Box, now = Date.now()) {
    this.id = box.id
    this.initial = this.consoleSignal(box)
    this.initialPlayer = this.playerSignal(box)
    this.until = now + 60 * 60 * 1000
  }
  private consoleSignal(b: Box) {
    return JSON.stringify([b.focus || '', !!b.playing])
  }
  private playerSignal(b: Box) {
    const tags = matches(b)
    const current = regulars(b).filter(f => playerInfo(f.presence).active)
      .map(({tag, presence:p}) => [tag, p.id || p.title || p.kind])
    return current.length || tags.length ? JSON.stringify([current, tags]) : ''
  }
  observe(b?: Box, now = Date.now()) {
    if (now >= this.until || (b && b.id !== this.id)) return 'ended'
    if (!b || b.power !== 'On') {
      if (b && ['Off', 'ConnectedStandby', 'Restarting', 'Booting', 'SystemUpdate'].includes(b.power))
        this.leftOn = true
      this.pending = ''
      return 'waiting'
    }
    const consoleSignal = this.consoleSignal(b)
    const profileSignal = this.playerSignal(b)
    const newConsole = (b.focus || b.playing) && consoleSignal !== this.initial
    const newPlayer = profileSignal && profileSignal !== this.initialPlayer
    if (!this.leftOn && !newConsole && !newPlayer) {
      this.pending = ''
      return 'waiting'
    }
    const candidate = this.leftOn ? 'power' : newConsole ? consoleSignal : 'profile' + profileSignal
    if (this.pending === candidate) return this.leftOn ? 'power' : 'activity'
    this.pending = candidate
    return 'waiting'
  }
}
export function activityInfo(box: Box) {
  const active = regulars(box).filter(f => playerInfo(f.presence).active)
  const title = active.find(f => ['game','title'].includes(f.presence.kind))
  const displayed = title ?? active[0]
  const on = box.power === 'On'
  if (on && (box.playing || (box.focus && !onDashboard(box)))) {
    const label = box.game ? 'Game open' : box.playing ? 'Media playing' : box.title ? 'App open' : 'Game or app open'
    return { warn:true, label, detail:box.title || 'Someone may be using the Xbox.' }
  }
  if (displayed) {
    const p = displayed.presence
    const label = p.kind === 'game' ? 'Game active on Xbox' : p.kind === 'title' ? 'Xbox activity detected' : 'Xbox may be in use'
    return {warn:true, label, detail: displayed.tag + ' · ' + playerDetail(p)}
  }
  if (on && onDashboard(box))
    return {warn:true, label:'Dashboard open', detail:'Someone may still be using the Xbox.'}
  if (box.power === 'ConnectedStandby' || box.power === 'Off')
    return {warn:false, label: box.power === 'Off' ? 'Xbox reports off' : 'Xbox reports standby', detail:'No active game reported.'}
  if (on && box.signedIn)
    return {warn:true, label:'Profile signed in',detail:'Xbox hasn’t shared a game or the player’s name.'}
  const missing = regulars(box).filter(f => f.presence.kind === 'unavailable')
  if (missing.length || box.power !== 'On')
    return {warn:true, label:'Couldn’t verify activity', detail: !on ? 'Console power unavailable.' : missing.map(f=>f.tag).join(', ') + ' · ' + playerInfo(missing[0].presence).detail}
  return {warn:false, label:'No Xbox activity reported', detail:box.players?.length
    ? 'No game or app reported by this Xbox or the selected profiles.'
    : 'Only your profile is selected. Add other players below.'}
}

export function onDashboard(box: Box) {
  return /^(?:Microsoft\.)?(?:Xbox\.)?Dashboard(?:_|$)/i.test(box.activity)
}
export function matchTitle(box: Box, apps: any[]) {
  const focus = box.focus.toLowerCase()
  const key = (x: any) => clean(x?.aumid ?? x?.aumId, 256).toLowerCase()
  const game = (x: any) => x?.isGame === true || /^true$/i.test(clean(x?.isGame)) ||
    (x?.isGame == null && /^game$/i.test(clean(x?.contentType)))
  // A package alone is usable only if it has a single launch target.
  if (box.power === 'On' && focus && !onDashboard(box)) {
    let match = apps.find(x => key(x) === focus)
    if (!match && !focus.includes('!')) {
      const candidates = apps.filter(x => key(x).startsWith(focus + '!'))
      if (candidates.length === 1) match = candidates[0]
    }
    if (match) {
      box.game = game(match)
      box.title = clean(match.name)
      box.titleId = titleId(match.titleId)
    }
  }
  // A title ID can name a profile's game, but never places it on this Xbox.
  for (const {presence:p} of regulars(box)) {
    if (!p.id) continue
    const match = apps.find(x => titleId(x?.titleId) === p.id && game(x))
    if (match) {
      p.kind = 'game'
      p.title ||= clean(match.name)
    }
  }
}
export function checkPower(box: Box, command: Power) {
  if (box.manage === false)
    throw new Notice('Remote management is disabled. Check Remote features on the Xbox.')
  if (box.power === 'SystemUpdate') throw new Notice('Xbox is updating. Wait until it finishes.')
  if (command === 'Reboot' && box.power !== 'On')
    throw new Notice('Wake the console or refresh until Xbox reports it online. No restart sent.')
  if (command === 'WakeUp' && box.power !== 'ConnectedStandby')
    throw new Notice('Power status changed. No wake sent.')
}
export class Observation {
  away = false
  confirmed = false
  onCount = 0
  step(op: any, power: string | undefined, elapsed: number, action: Power) {
    if (op && ['Error', 'OffConsoleError', 'TimedOut'].includes(op.operationStatus))
      throw new Notice('Xbox reported a failed or timed-out command. Check console status.')
    if (op?.operationStatus === 'Succeeded' && op.succeeded !== false) this.confirmed = true
    if (['Off', 'ConnectedStandby', 'Restarting', 'Booting'].includes(power || '')) this.away = true
    this.onCount = power === 'On' ? this.onCount + 1 : 0
    if (action === 'WakeUp' && power === 'On') return 'online'
    if (this.onCount >= 2 && this.away) return 'returned'
    if (this.onCount >= 2 && this.confirmed && elapsed >= 45000) return 'acknowledged'
    return 'waiting'
  }
}
