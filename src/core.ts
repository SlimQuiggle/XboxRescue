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
  return {
    id: x.id,
    name: String(x.name || 'Xbox'),
    model: String(x.consoleType || 'Xbox'),
    power: String(x.powerState || 'Unknown'),
    manage: flag(x.remoteManagementEnabled),
    playing: x.playbackState === 'Playing',
    focus: String(x.focusAppAumid || '').trim().slice(0, 256),
    title: '',
    game: false,
    activity: String(x.focusAppAumid || '').trim()
      .split('!')[0]
      .slice(0, 96),
  }
}
export type Box = ReturnType<typeof boxInfo>
export type Power = 'WakeUp' | 'Reboot'
// A cloud response is not a heartbeat. Require two matching new observations
// before alerting. Missing fields and network failures cannot signal recovery.
export class ChangeWatch {
  readonly id: string
  readonly until: number
  private initial: string
  private pending = ''
  private leftOn = false
  constructor(box: Box, now = Date.now()) {
    this.id = box.id
    this.initial = this.signal(box)
    this.until = now + 60 * 60 * 1000
  }
  private signal(b: Box) {
    return JSON.stringify([b.focus || '', !!b.playing])
  }
  observe(b?: Box, now = Date.now()) {
    if (now >= this.until || (b && b.id !== this.id)) return 'ended'
    if (!b || b.power !== 'On') {
      if (b && ['Off', 'ConnectedStandby', 'Restarting', 'Booting', 'SystemUpdate'].includes(b.power))
        this.leftOn = true
      this.pending = ''
      return 'waiting'
    }
    const next = this.signal(b)
    if (!this.leftOn && (next === this.initial || !(b.focus || b.playing))) {
      this.pending = ''
      return 'waiting'
    }
    const candidate = this.leftOn ? 'power' : next
    if (this.pending === candidate) return this.leftOn ? 'power' : 'activity'
    this.pending = candidate
    return 'waiting'
  }
}
export function activityInfo(box: Box) {
  const known = box.power === 'On'
  const dashboard = /^(?:Microsoft\.)?(?:Xbox\.)?Dashboard(?:_|$)/i.test(box.activity)
  if (known && (box.playing || (box.focus && !dashboard))) {
    const label = box.playing ? 'Media playing' : box.game ? 'Game open' : box.title ? 'App open' : 'Game or app open'
    return { warn: true, label, detail: box.title || 'Someone may be using the Xbox.' }
  }
  if (known && dashboard)
    return { warn: false, label: 'Dashboard open', detail: 'Someone may still be using the Xbox.' }
  return { warn: false, label: 'Player activity unknown', detail: 'Xbox hasn’t reported a game or app.' }
}

export function matchTitle(box: Box, apps: any[]) {
  const match = apps.find(x => typeof x?.aumid === 'string' && x.aumid.toLowerCase() === box.focus.toLowerCase())
  if (match && box.focus) {
    box.game = match.isGame === true
    box.title = typeof match.name === 'string' ? match.name.trim().slice(0, 96) : ''
  }
}
export function checkPower(box: Box, command: Power) {
  if (box.manage === false)
    throw new Notice('Remote management is disabled. Check Remote features on the Xbox.')
  if (box.power === 'SystemUpdate') throw new Notice('Xbox is updating. Wait until it finishes.')
  if (command === 'Reboot' && ['Off', 'ConnectedStandby'].includes(box.power))
    throw new Notice('Wake the console first, then restart when online.')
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
