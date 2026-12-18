import { Msal, TokenStore } from 'xal-node'
import { randomUUID } from 'node:crypto'
import { Notice, DeliveryError, activityInfo, boxInfo, matchTitle, type Power, type Box } from './core.ts'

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
    throw new Notice(service + ' unreachable. Check the network. A submitted command may still run.')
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
    const b = boxInfo({ ...this.linked.get(id), id, powerState: 'Unknown', focusAppAumid: '', playbackState: '', ...(x.result ?? x) })
    if (b.id !== id) throw new Notice('Console identity changed. Refresh the list.')
    return b
  }
  private lastTitle?: Pick<Box, 'id' | 'focus' | 'game' | 'title'>
  async describe(box: Box) {
    if (!box.focus || !activityInfo(box).warn) return
    if (this.lastTitle && this.lastTitle.id === box.id && this.lastTitle.focus === box.focus) {
      Object.assign(box, this.lastTitle)
      return
    }
    // Keep only the foreground title in memory. Never send the library to the window or log.
    try {
      const x = await timed(this.remote('/lists/installedApps?deviceId=' + encodeURIComponent(box.id)), 'Title unavailable', 2500)
      if (Array.isArray(x.result)) matchTitle(box, x.result)
      const { id, focus, game, title } = box
      this.lastTitle = { id, focus, game, title }
    } catch { /* The foreground signal is enough to warn before restarting. */ }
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
