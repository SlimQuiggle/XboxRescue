// Xbox presence belongs to a profile. It does not identify a specific console.
export type Player = { xuid: string; tag: string }
export type Presence = {
  kind: 'unavailable' | 'offline' | 'online' | 'console' | 'home' | 'title' | 'game'
  title: string
  id: string
  doing?: string
  reason?: string
}
export type Friend = { tag: string; presence: Presence }
export const clean = (value: unknown, limit = 96) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, limit)
  : ''
export function validPlayer(p: any): p is Player {
  return typeof p?.xuid === 'string' && /^\d{1,20}$/.test(p.xuid) &&
    !!p.tag && clean(p.tag, 32) === p.tag
}
export function playerFromProfile(data: any): Player | undefined {
  const user = data?.profileUsers?.length === 1 && data.profileUsers[0]
  if (!Array.isArray(user?.settings)) return
  const read = (key: string) => clean(user.settings.find((s: any) => s?.id === key)?.value, 32)
  const p = { xuid: user.id, tag: read('UniqueModernGamertag') || read('Gamertag') }
  return validPlayer(p) ? p : undefined
}
export function titleId(value: unknown) {
  return (typeof value === 'string' || typeof value === 'number') && /^[1-9]\d{0,9}$/.test(String(value))
    ? String(value) : ''
}
const consoleType = /^(?:XboxOne(?:S|X)?|XboxSeries(?:X|S|XS|X\|S)?|Xbox360|Scarlett|Durango)$/i
const isConsole = (value: unknown) => consoleType.test(clean(value).replace(/\s/g, ''))
const homeName = /^(?:Xbox(?: One)? )?(?:Home|Dashboard)$/i
const isHome = (t: any) => titleId(t.id) === '750323071' || homeName.test(clean(t.name))
const empty = (kind: Presence['kind']): Presence => ({ kind, title: '', id: '' })

export function readPresence(data: any, player?: Player): Presence {
  if (player && data?.xuid !== player.xuid) return empty('unavailable')
  const state = clean(data?.state).toLowerCase()
  // Ignore historical titles, including lastSeen on hidden or offline profiles.
  if (state === 'offline') return empty('offline')
  if (!['online', 'away'].includes(state)) return empty('unavailable')
  const devices = Array.isArray(data.devices) ? data.devices : []
  const consoles = devices.filter((d: any) => isConsole(d?.type))
  if (!consoles.length) return empty('online')
  const active = consoles.flatMap((d: any) => Array.isArray(d.titles) ? d.titles : [])
    .filter((t: any) => clean(t?.state).toLowerCase() === 'active' &&
      !/^(background|suspended|inactive|hidden)$/i.test(clean(t.placement)))
  const candidates = active.filter((t: any) => !isHome(t))
  const t = candidates.find((t: any) => /^(full|fill|fullscreen)$/i.test(clean(t.placement))) ?? candidates[0]
  if (!t) return empty(active.length ? 'home' : 'console')
  const details = Array.isArray(t.activity) ? t.activity[0] : t.activity
  const doing = clean(details?.richPresence, 140)
  return { kind: t.isGame === true ? 'game' : 'title', title: clean(t.name), id: titleId(t.id),
    ...(doing && doing !== clean(t.name) ? { doing } : {}) }
}

// Keep only Xbox activity and gamertags. Never pass friend records or account IDs to the UI.
export function friendsOnXbox(data: any, pinned?: Player): { friends: Friend[]; pinned?: Presence } {
  if (!Array.isArray(data?.people)) throw new Error('Missing friends list')
  const result: { friends: Friend[]; pinned?: Presence } = { friends: [] }
  for (const person of data.people) {
    if (!/^(online|away)$/i.test(clean(person?.presenceState)) || person.isCloaked === true ||
        !Array.isArray(person.presenceDetails)) continue
    const tag = clean(person.uniqueModernGamertag, 32) || clean(person.gamertag, 32)
    if (!tag) continue
    const active = person.presenceDetails.filter((d: any) =>
      isConsole(d?.Device ?? d?.device) && /^(active|online)$/i.test(clean(d.State ?? d.state)))
    const d = active.find((v: any) => (v.IsGame ?? v.isGame) === true) ??
      active.find((v: any) => (v.IsPrimary ?? v.isPrimary) === true) ?? active[0]
    if (!d) continue
    const id = titleId(d.TitleId ?? d.titleId)
    const title = clean(d.TitleName ?? d.titleName) || clean(d.PresenceText ?? d.presenceText)
    const doing = clean(d.RichPresenceText ?? d.richPresenceText, 140)
    const game = (d.IsGame ?? d.isGame) === true
    const presence: Presence = isHome({id, name:title}) ? empty('home') : {
      kind: game ? 'game' : (id || title) ? 'title' : 'console',
      title, id, ...(doing && doing !== title ? { doing } : {}),
    }
    if (pinned && person.xuid === pinned.xuid) result.pinned = presence
    else result.friends.push({ tag, presence })
  }
  return result
}

export function playerDetail(p: Presence) {
  return [playerInfo(p).detail, p.doing].filter(Boolean).join(' · ')
}

export function sameTitle(box: {power: string; title: string; titleId: string}, p?: Presence) {
  if (box.power !== 'On' || !p || !['game','title'].includes(p.kind)) return false
  if (box.titleId && p.id) return box.titleId === p.id
  return !!box.title && box.title.toLowerCase() === p.title.toLowerCase()
}

export function playerInfo(p?: Presence) {
  switch (p?.kind) {
    case 'game': return { active: true, label: 'Game active on Xbox', detail: p.title || 'Game name unavailable' }
    case 'title': return { active: true, label: 'Active on Xbox', detail: p.title || 'Game or app name unavailable' }
    case 'home': return { active: true, label: 'On Xbox Home', detail: 'May still be using an Xbox' }
    case 'console': return { active: true, label: 'Online on Xbox', detail: 'No title shared' }
    case 'online': return { active: false, label: 'Online', detail: 'No Xbox console activity shared' }
    case 'offline': return { active: false, label: 'Appears offline', detail: 'Activity may be hidden' }
    default: return { active: false, label: 'Couldn’t check', detail: p?.reason || 'No activity shared by Xbox' }
  }
}

export const tagKey = (s: string) => s.normalize('NFKC').replace(/[ #]/g,'').toLowerCase()
export function friendDirectory(data: any): Player[] {
  if (!Array.isArray(data?.people)) return []
  const friends: Player[] = []
  for (const p of data.people) {
    const tag = clean(p?.uniqueModernGamertag, 32) || clean(p?.gamertag, 32)
    const entry = { tag, xuid: p?.xuid }
    if (validPlayer(entry)) friends.push(entry)
  }
  return friends
}
// Only suggest an unambiguous full numeric match from this account's own friends.
export function suggestedPlayer(friends: Player[], prefix: string) {
  const key = tagKey(prefix)
  if (key.length < 3) return
  const matching = friends.filter(p => {
    const value = tagKey(p.tag)
    return value.startsWith(key) && /^\d+$/.test(value.slice(key.length))
  })
  return matching.length === 1 ? matching[0] : undefined
}
