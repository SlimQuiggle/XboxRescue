import { Msal, TokenStore } from 'xal-node'
import { randomUUID } from 'node:crypto'
import { Notice, DeliveryError, boxInfo, matchTitle, onDashboard, type Power, type Box } from './core.ts'
import { clean, friendDirectory, suggestedPlayer, friendsOnXbox, playerFromProfile, readPresence, validPlayer, type Player, type Presence } from './presence.ts'

export async function request(
  service: string,
  url: string,
  body?: any,
  headers: Record<string, string> = {},
  method = body === undefined ? 'GET' : 'POST',
  signal?: AbortSignal,
) {
  let res: Response
  const timeout = AbortSignal.timeout(15000)
  try {
    res = await fetch(url, {
      method,
      redirect: 'error',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Notice(service + ' unreachable. Check the network.' +
      (method === 'GET' ? '' : ' A submitted command may still run.'))
  }
  if (!res.ok)
    throw new Notice(
      service +
        ' returned ' +
        res.status +
        (res.status === 401
          ? ' · Sign in again.'
          : res.status === 403
            ? ' · Check this profile’s access.'
            : res.status === 429
              ? ' · Wait before retrying.'
              : ''),
    )
  return await res.json().catch(() => null)
}
export async function timed<T>(p: Promise<T>, message: string, ms = 25000) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Notice(message)), ms)
      }),
    ])
  } catch (e) {
    throw e instanceof Notice ? e : new Notice(message)
  } finally {
    clearTimeout(timer)
  }
}
class Vault extends TokenStore {
  closed = false
  persist: (value: string) => void = () => {}
  save() {
    if (!this.closed) this.persist(JSON.stringify({ userToken: this.getUserToken()?.data }))
  }
  removeAll() {
    this._userToken = undefined
  }
}
export class Account {
  linked = new Map<string, any>()
  directory: Player[] = []
  hint = ''
  private displayName = ''
  ownerTag = 'Your profile'
  ownerId = ''
  cancel = new AbortController()
  link = 'https://microsoft.com/devicelogin'
  store = new Vault()
  ms = new Msal(this.store)
  private web?: { value: string; expires: number }
  private renewing?: Promise<any>
  constructor(stored: string, persist: (value: string) => void) {
    this.store.persist = persist
    if (stored) this.store.loadJson(stored)
  }
  close() {
    this.cancel.abort()
    this.store.closed = true
    this.store.removeAll()
    this.web = undefined
  }
  async sign(show: (code: string, expires: number) => void) {
    const x = await timed(this.ms.doDeviceCodeAuth(), 'Could not start Microsoft sign-in.')
    if (this.store.closed) return
    if (!x?.user_code || !x.device_code) throw new Notice('Microsoft sign-in is unavailable.')
    const end = Date.now() + 1000 * x.expires_in
    if (/^https:\/\/(www\.)?microsoft\.com\/(link|devicelogin)\/?$/i.test(x.verification_uri))
      this.link = x.verification_uri
    show(x.user_code, end)
    // Use the library's registered client, with bounded, cancellable polling at Microsoft's interval.
    let interval = Math.max(5, x.interval || 5) * 1000
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, interval))
      if (this.store.closed) return
      const res = await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([this.cancel.signal, AbortSignal.timeout(18000)]),
        body: new URLSearchParams({
          client_id: (this.ms as any)._clientId,
          device_code: x.device_code,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      })
      const data = await res.json()
      if (this.store.closed) return
      if (data?.error === 'authorization_pending') continue
      if (data?.error === 'slow_down') {
        interval += 5000
        continue
      }
      if (!res.ok || !data?.access_token || !data.refresh_token)
        throw new Notice('Sign-in declined or expired. Please start again.')
      this.store.loadJson(
        JSON.stringify({
          userToken: {
            ...data,
            expires_on: new Date(Date.now() + 1000 * data.expires_in).toISOString(),
          },
        }),
      )
      this.store.save()
      return
    }
    throw new Notice('The code expired. Start sign-in again.')
  }
  async ready() {
    if (this.store.closed) throw new Notice('Signed out.')
    if ((this.store.getUserToken()?.getSecondsValid() ?? 0) < 120) {
      await (this.renewing ??= timed(
        this.ms.refreshUserToken(),
        'Could not refresh Xbox sign-in. Sign out and sign in again.',
      ).finally(() => {
        this.renewing = undefined
      }))
    }
  }
  async management() {
    if (this.web && this.web.expires > Date.now() + 90000) return this.web.value
    await this.ready()
    const x = (
      await timed(
        this.ms.getWebToken(),
        'Could not authorize Xbox management. Check your account and sign in again.',
      )
    ).data
    const identity = x.DisplayClaims.xui[0] as {gtg?:string;xid?:string}
    this.ownerTag = clean(identity.gtg, 32) || 'Your profile'
    this.ownerId = clean(identity.xid, 20)
    this.web = {
      value: 'XBL3.0 x=' + x.DisplayClaims.xui[0].uhs + ';' + x.Token,
      expires: Date.parse(x.NotAfter),
    }
    return this.web.value
  }
  async remote(
    path: string,
    body?: any,
    headers: Record<string, string> = {},
    retry = true,
  ): Promise<any> {
    const auth = await this.management()
    if (this.store.closed) throw new Notice('Signed out.')
    let data
    try {
      data = await request('Xbox management', 'https://xccs.xboxlive.com' + path, body, {
        Authorization: auth,
        'x-xbl-contract-version': '4',
        skillplatform: 'RemoteManagement',
        ...headers,
      })
    } catch (e) {
      if (e instanceof Notice && e.message.includes('returned 401')) {
        this.web = undefined
        this.ms = new Msal(this.store)
        if (retry && !body) return this.remote(path, body, headers, false)
      }
      throw e
    }
    const error = data?.status?.errorCode
    if (error === 'ErrorCallingWNS' && path === '/commands') throw new DeliveryError(body.command)
    if (!data || (error && error !== 'OK'))
      throw new Notice(
        'Xbox management · ' +
          (/^[a-z0-9_.-]{1,50}$/i.test(error || '') ? error : 'No confirmation received'),
      )
    return data
  }
  async list() {
    const x = await this.remote('/lists/devices?queryCurrentDevice=false&includeStorageDevices=true')
    if (!Array.isArray(x.result)) throw new Notice('Could not read your linked consoles.')
    this.linked = new Map(x.result.map((r: any) => [r.id, r]))
    return x.result.map(boxInfo) as ReturnType<typeof boxInfo>[]
  }
  async status(id: string) {
    const x = await this.remote('/consoles/' + encodeURIComponent(id))
    const linked = this.linked.get(id)
    const b = boxInfo({ id, name: linked?.name, consoleType: linked?.consoleType,
      remoteManagementEnabled: linked?.remoteManagementEnabled, ...(x.result ?? x) })
    if (b.id !== id) throw new Notice('Console identity changed. Refresh the list.')
    return b
  }
  private async xboxGet(service: string, url: string, version = '3') {
    const auth = await this.management()
    if (this.store.closed) throw new Notice('Signed out.')
    return request(service, url, undefined, {
      Authorization: auth, 'x-xbl-contract-version': version, Accept: 'application/json',
      'Accept-Language': 'en-US',
    }, 'GET', AbortSignal.any([this.cancel.signal, AbortSignal.timeout(5500)]))
  }
  async resolvePlayer(input: string): Promise<Player> {
    const tag = input.trim()
    const friend = this.directory.find(p => p.tag.toLowerCase() === tag.toLowerCase())
    if (friend) return friend
    if (!/^[\p{L}\p{M}\p{N} ]{1,24}(?:#\d{1,6})?$/u.test(tag))
      throw new Notice('Enter an Xbox gamertag, including the # suffix if shown.')
    const data = await this.xboxGet('Xbox profile', 'https://profile.xboxlive.com/users/gt(' +
      encodeURIComponent(tag) + ')/profile/settings?settings=Gamertag,UniqueModernGamertag')
      .catch(e => {
        if (e instanceof Notice && e.message.includes('returned 404'))
          throw new Notice('Gamertag not found. Check the spelling and suffix.')
        throw e
      })
    const player = playerFromProfile(data)
    if (!player) throw new Notice('Xbox could not identify this gamertag. Check the spelling and suffix.')
    return player
  }
  async presence(player?: Player): Promise<Presence> {
    if (player && !validPlayer(player)) return readPresence(null)
    const user = player ? 'xuid(' + player.xuid + ')' : 'me'
    try {
      const data = await this.xboxGet('Xbox activity', 'https://userpresence.xboxlive.com/users/' + user + '?level=all')
      return readPresence(data, player)
    } catch (error) {
      const message = error instanceof Notice ? error.message : ''
      const reason = message.includes('403') ? 'Xbox denied access to activity' :
        message.includes('401') ? 'Sign in again to see activity' :
        message.includes('429') ? 'Too many checks. Wait a moment.' :
        'Xbox activity service unavailable'
      return { ...readPresence(null), reason }
    }
  }
  private async friends() {
    try {
      const data = await this.xboxGet('Xbox friends',
        'https://peoplehub.xboxlive.com/users/me/people/friends/decoration/presenceDetail', '7')
      const social = friendsOnXbox(data)
      this.directory = friendDirectory(data)
      return social.friends
    } catch {
      this.directory = []
      return null
    }
  }
  private lastTitle?: { key:string; expires:number; apps:any[] }
  async describe(box: Box) {
    const profiles = [box.presence, ...box.players.map(f=>f.presence)]
    const ids = profiles.map(p=>p?.id).filter(Boolean)
    const app = box.power === 'On' && box.focus && !onDashboard(box)
    if (!app && !ids.length) return
    const key = JSON.stringify([box.id, app ? box.focus : '', ids])
    const last = this.lastTitle
    if (last && last.key === key && last.expires > Date.now()) {
      matchTitle(box,last.apps)
      return
    }
    try {
      const x = await timed(this.remote('/lists/installedApps?deviceId=' + encodeURIComponent(box.id)), 'Title unavailable', 5500)
      if (!Array.isArray(x.result)) return
      matchTitle(box, x.result)
      if ((!app || box.title) && profiles.every(p=>!p?.id || p.title)) {
        // Only resolved foreground and active profile metadata survives this read.
        const apps = x.result.filter((item:any) => {
          const aumid = clean(item?.aumid ?? item?.aumId,256).toLowerCase()
          const focus = box.focus.toLowerCase()
          return ids.includes(String(item?.titleId)) || (app && (aumid === focus || aumid.startsWith(focus+'!')))
        }).map(({aumid,aumId,name,isGame,contentType,titleId}:any)=>({aumid,aumId,name,isGame,contentType,titleId}))
        if (apps.length) this.lastTitle = { key, expires:Date.now()+300000, apps }
      }
    } catch { /* The reported activity still counts if a title lookup fails. */ }
  }
  async activity(id: string, selected: Player[] | Player = [], allowProfileOnly = false) {
    await this.management()
    if (!this.displayName && this.ownerTag !== 'Your profile') {
      const profile = await this.xboxGet('Xbox profile',
        'https://profile.xboxlive.com/users/me/profile/settings?settings=Gamertag,UniqueModernGamertag')
        .then(playerFromProfile).catch(()=>undefined)
      this.displayName = profile?.tag || this.ownerTag
      this.ownerId ||= profile?.xuid || ''
    }
    const players = (Array.isArray(selected) ? selected : [selected]).filter(p=>p.xuid !== this.ownerId)
    const status = this.status(id).catch((error: unknown) => {
      const linked = this.linked.get(id)
      if (!allowProfileOnly || !linked || !(error instanceof Notice) ||
          !error.message.startsWith('Xbox management')) throw error
      return boxInfo({ id, name: linked.name, consoleType: linked.consoleType })
    })
    // Keep /me independent of every saved gamertag, even when the friends service is down.
    const [box, own, social, readings] = await Promise.all([
      status, this.presence(), this.friends(), Promise.all(players.map(p => this.presence(p))),
    ])
    box.owner = this.displayName || this.ownerTag
    box.presence = own
    const suggestion = !players.length && this.hint ? suggestedPlayer(this.directory,this.hint) : undefined
    if (suggestion && suggestion.xuid !== this.ownerId) {
      box.suggestion = suggestion.tag
      players.push(suggestion)
      readings.push(await this.presence(suggestion))
    }
    box.players = players.map(({tag,xuid},i) => {
      let presence = readings[i]
      const socialTag = this.directory.find(f=>f.xuid===xuid)?.tag ?? tag
      const friend = social?.find(f=>f.tag===socialTag)?.presence
      if (friend && ['unavailable','online','console'].includes(presence.kind)) presence = friend
      else if (friend?.id && friend.id === presence.id) {
        if (friend.kind === 'game') presence.kind = 'game'
        presence.title ||= friend.title
        presence.doing ||= friend.doing
      }
      return {tag:socialTag,presence}
    })
    box.friends = social?.filter(f=>!box.players.some(p=>p.tag===f.tag)) ?? null
    if (box.power !== 'Unknown') await this.describe(box)
    return box
  }
  async send(id: string, command: Power) {
    const x = await this.remote('/commands', {
      destination: 'Xbox',
      type: 'Power',
      command,
      sessionId: randomUUID(),
      sourceId: 'com.microsoft.smartglass',
      parameters: [{}],
      linkedXboxId: id,
    })
    if (!x.opId)
      throw new Notice('Command submitted without a tracking ID. Check status before retrying.')
    return x.opId
  }
  async operation(id: string, opId: string) {
    const x = await this.remote('/opStatus', undefined, {
      'x-xbl-contract-version': '3',
      'x-xbl-opId': opId,
      'x-xbl-deviceId': id,
    })
    return x.opStatusList?.find((v: any) => v.opId === opId)
  }
}
