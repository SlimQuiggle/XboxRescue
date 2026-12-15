export class Notice extends Error {}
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
    activity: String(x.focusAppAumid || '')
      .split('!')[0]
      .slice(0, 96),
  }
}
export type Box = ReturnType<typeof boxInfo>
export type Power = 'WakeUp' | 'Reboot'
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
