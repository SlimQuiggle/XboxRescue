import { app, BrowserWindow, ipcMain, safeStorage, shell, session, clipboard, dialog, Notification } from 'electron'
import { join } from 'node:path'
import fs from 'node:fs'
import { Account } from './api.ts'
import { diagnose } from './diagnostics.ts'
import { Notice, DeliveryError, Observation, ChangeWatch, activityInfo, regulars, matchingFriends, sameActivity, checkPower, safeError, wait, type Box, type Power } from './core.ts'
import { playerDetail, playerInfo, validPlayer, type Player } from './presence.ts'
declare const TEST_BUILD: boolean
if (TEST_BUILD) app.setPath('userData', join(process.cwd(), 'test-data'))
app.setName('Xbox Rescue')
app.setAppUserModelId('XboxRescue.Desktop')
if (!TEST_BUILD && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (dash) {
      dash.restore()
      dash.show()
      dash.focus()
    }
  })
  app
    .whenReady()
    .then(launch)
    .catch(() => app.quit())
}

let dash: BrowserWindow, auth: Account | undefined, watch: ChangeWatch | undefined
let groups = new Map<string,Player[]>()
const playersFor = (id:string) => groups.get(id) ?? groups.get('*') ?? []
const state = {
  tags: [] as string[],
  hint: '',
  watchUntil: 0,
  watchResult: '',
  signed: false,
  login: false,
  code: '',
  expires: 0,
  refreshing: false,
  busy: false,
  selected: '',
  boxes: [] as Box[],
  message: '',
  error: '',
  seen: 0,
  success: false,
}
const path = (file: string) => join(app.getPath('userData'), file)
function save(file: string, value: Buffer | string) {
  fs.writeFileSync(path(file + '.tmp'), value)
  fs.renameSync(path(file + '.tmp'), path(file))
}
function account(stored = '') {
  return new Account(stored, (data) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Notice('Windows secure storage is unavailable.')
    save('profile.bin', safeStorage.encryptString(data))
  })
}
function push() {
  if (dash && !dash.isDestroyed()) dash.webContents.send('changed', state)
}
function log(entry: string) {
  try {
    const f = path('activity.log')
    const recent = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').slice(0, 59) : []
    save(
      'activity.log',
      [new Date().toISOString() + '  ' + entry, ...recent].join('\n'),
    )
  } catch { console.warn('Could not write the local activity log.') }
  push()
}
function problem(e: unknown) {
  state.error = safeError(e)
  state.message = ''
  state.success = false
  log('Action failed · ' + state.error)
}
function current() {
  return state.boxes.find((b) => b.id === state.selected)
}
function stopWatch(message = '') {
  watch = undefined
  state.watchUntil = 0
  state.watchResult = message
}
function beginWatch() {
  const box = current()
  if (!box || !state.signed || state.busy || state.refreshing || !state.seen ||
      !['On','ConnectedStandby','Off'].includes(box.power)) return
  watch = new ChangeWatch(box)
  watch.observe(box)
  state.watchUntil = watch.until
  state.watchResult = ''
  log('Watching reported status for one hour')
}
function updateWatch(box?: Box) {
  if (!watch) return
  const result = watch.observe(box)
  if (result === 'waiting') return
  if (result === 'ended') {
    stopWatch('Watch ended. No confirmed change.')
    return
  }
  const message = result === 'power'
    ? 'Xbox reports power back on. Check activity before trying Remote Play.'
    : 'New Xbox activity reported. Someone may be playing.'
  stopWatch(message)
  log('Watch detected a change in ' + result)
  if (!TEST_BUILD && !dash.isDestroyed()) {
    dash.flashFrame(true)
    if (Notification.isSupported()) {
      const note = new Notification({ title:'Xbox Rescue', body:message })
      note.on('click', () => { if (!dash.isDestroyed()) { dash.show(); dash.focus() } })
      note.show()
    }
  }
}
async function refresh(background = false) {
  if (!auth || !state.signed || state.busy || state.refreshing) return
  const a = auth
  state.refreshing = true
  if (!background) {
    state.message = ''
    state.success = false
    state.error = ''
  }
  push()
  try {
    const list = background ? state.boxes : await a.list()
    if (a !== auth) return
    state.boxes = list
    if (!current()) {
      if (state.selected) {
        state.selected = ''
        state.error = 'Previously selected Xbox is missing. Select a console.'
      } else state.selected = list.length === 1 ? list[0].id : ''
    }
    const target = current()
    if (watch && target?.id !== watch.id) stopWatch()
    if (target) {
      state.tags = playersFor(target.id).map(p=>p.tag)
      const b = await a.activity(target.id, playersFor(target.id), true)
      if (a !== auth) return
      Object.assign(target, b)
      updateWatch(target)
    }
    state.seen = Date.now()
    if (!list.length)
      state.error = 'No linked consoles. Check your saved profile and Remote features, then refresh.'
    if (!background) log(list.length ? 'Console list updated' : 'No linked consoles')
  } catch (e) {
    if (a !== auth) return
    state.seen = 0
    updateWatch()
    if (!background) throw e
  } finally {
    if (auth === a) {
      state.refreshing = false
      push()
    }
  }
}
async function selectPlayer(input: unknown, remove = false) {
  const a = auth
  const id = current()?.id
  if (!a || !id || !state.signed || state.busy || state.refreshing || typeof input !== 'string')
    throw new Notice('Wait for the Xbox check to finish.')
  state.refreshing = true
  push()
  try {
    const existing = playersFor(id)
    let next:Player[]
    if (remove) next = existing.filter(p=>p.tag!==input)
    else {
      const p = await a.resolvePlayer(input)
      if (a !== auth || id !== state.selected) return
      if (a.ownerId===p.xuid || existing.some(row=>row.xuid===p.xuid))
        throw new Notice('This player is already checked.')
      next = [...existing,p]
    }
    const updated = new Map(groups)
    updated.delete('*')
    if (next.length) updated.set(id,next)
    else updated.delete(id)
    if (updated.size) {
      if (!safeStorage.isEncryptionAvailable()) throw new Notice('Windows secure storage is unavailable.')
      save('player.bin', safeStorage.encryptString(JSON.stringify([...updated])))
    } else fs.rmSync(path('player.bin'), { force: true })
    stopWatch()
    groups = updated
    state.tags = next.map(p=>p.tag)
    state.hint = a.hint = ''
    fs.rmSync(path('player-hint.txt'), {force:true})
    state.seen = 0
    state.error = state.message = ''
    state.success = false
  } finally {
    if (a === auth) { state.refreshing = false; push() }
  }
  await refresh(true)
}
async function login() {
  if (state.login || state.signed) return
  const a = (auth = account())
  state.login = true
  state.error = ''
  push()
  try {
    await a.sign((c, t) => {
      state.code = c
      state.expires = t
      push()
    })
    if (auth !== a) return
    state.signed = true
    state.code = ''
    state.login = false
    log('Profile linked')
    await refresh()
  } catch (e) {
    if (auth === a) problem(e)
  } finally {
    if (auth === a) {
      state.login = false
      state.code = ''
      push()
    }
  }
}
function signOut() {
  if (state.busy) return
  stopWatch()
  auth?.close()
  auth = undefined
  groups.clear()
  Object.assign(state, {
    tags: [], hint: '',
    signed: false,
    success: false,
    login: false,
    code: '',
    refreshing: false,
    selected: '',
    boxes: [],
    message: '',
    error: '',
    seen: 0,
  })
  fs.rmSync(path('player-hint.txt'), {force:true})
  fs.rmSync(path('profile.bin'), { force: true })
  fs.rmSync(path('player.bin'), { force: true })
  push()
}
async function reboot(selected: string) {
  const a = auth,
    b = current()
  if (state.busy || state.refreshing || !a || !b || !state.signed || selected !== b.id) return
  stopWatch()
  state.busy = true
  state.error = ''
  state.success = false
  state.message = 'Checking console…'
  push()
  const update = (next: Box) => {
    Object.assign(b, next)
    state.seen = Date.now()
    push()
  }
  const report = (text: string) => {
    state.message = text
    push()
  }
  const review = async (cmd: Power) => {
    checkPower(b, cmd)
    const wake = cmd === 'WakeUp'
    const consoleInfo = activityInfo(b)
    const profiles = regulars(b).map(({tag,presence:p}) =>
      tag + ' · ' + playerInfo(p).label + ' · ' + playerDetail(p))
    const same = matchingFriends(b)
    const visible = same.length ? same : (b.friends ?? [])
    const friends = visible.slice(0, 3).map(f => f.tag + ' · ' + playerDetail(f.presence))
    if (visible.length > 3) friends.push('and ' + (visible.length - 3) + ' more')
    const answer = await dialog.showMessageBox(dash, {
      type: 'warning', title: 'Xbox Rescue',
      message: (wake ? 'Wake ' : 'Restart ') + b.name + '?',
      detail: [
        wake ? 'Xbox reports standby.' : consoleInfo.label + ' · ' + consoleInfo.detail,
        profiles.join('\n'),
        ...(friends.length ? [(same.length ? 'Same title on Xbox' : 'Friends on Xbox') + '\n' + friends.join('\n')] : []),
        'Profile activity may be on another Xbox. Missing activity does not mean the console is free.',
        wake ? 'You’ll review the restart after the console wakes.' :
          'Restarting disconnects everyone and may lose unsaved progress.',
      ].join('\n\n'),
      buttons: ['Cancel', wake ? 'Wake and check' : 'Restart anyway'], defaultId: 0, cancelId: 0,
    })
    if (answer.response !== 1) return false
    report('Rechecking activity…')
    const previous = { ...b }
    update(await a.activity(selected, playersFor(selected)))
    if (!sameActivity(previous, b))
      throw new Notice('Activity changed. No restart sent. Check the console again.')
    return true
  }
  const run = async (cmd: Power) => {
    checkPower(b, cmd)
    report(cmd === 'WakeUp' ? 'Waking the Xbox…' : 'Sending restart request…')
    let id: string | undefined
    let failure: DeliveryError | undefined
    try {
      id = await a.send(selected, cmd)
    } catch (e) {
      if (!(e instanceof DeliveryError) || cmd !== 'Reboot') throw e
      failure = e
    }
    const start = Date.now(),
      obs = new Observation()
    log(failure ? 'Restart delivery failed · ErrorCallingWNS' : cmd === 'WakeUp' ? 'Wake requested' : 'Restart requested')
    report(
      failure ? 'ErrorCallingWNS · Delivery failed. Checking power for 45 seconds without resending…'
        : cmd === 'WakeUp' ? 'Waiting for the Xbox to wake…' : 'Restart requested. Waiting for shutdown…',
    )
    while (Date.now() - start < (cmd === 'WakeUp' ? 60000 : 150000)) {
      await wait(TEST_BUILD ? 110 : 4000)
      const [box, op] = await Promise.all([
        a.status(selected).catch(() => null),
        !id || obs.confirmed ? undefined : a.operation(selected, id).catch(() => null),
      ])
      if (box) update(box)
      const result = obs.step(op, box?.power, Date.now() - start, cmd)
      if (result !== 'waiting') return result
      if (failure && !obs.away && Date.now() - start >= (TEST_BUILD ? 250 : 45000)) throw failure
      if (cmd === 'Reboot' && obs.away)
        report(obs.onCount ? 'Back online. Verifying…' : 'Xbox went offline. Waiting for startup…')
      else if (!box) report('Waiting for a response from Xbox…')
    }
    throw new Notice(
      cmd === 'WakeUp'
        ? 'Could not verify wake. No restart sent.'
        : 'Restart unverified. Refresh status before retrying.',
    )
  }
  try {
    const wasSleeping = b.power === 'ConnectedStandby'
    const fresh = await a.activity(selected, playersFor(selected))
    update(fresh)
    if (wasSleeping && fresh.power === 'ConnectedStandby') {
      if (!await review('WakeUp')) return report('Cancelled. No wake or restart sent.')
      await run('WakeUp')
      update(await a.activity(selected, playersFor(selected)))
      if (b.power !== 'On') throw new Notice('Xbox is not ready. No restart sent.')
    } else if (wasSleeping && fresh.power === 'On') {
      throw new Notice('Xbox already woke up. Check who’s playing before restarting.')
    }
    if (b.power !== 'On')
      throw new Notice('Power status changed. Refresh and try again when online.')
    if (!await review('Reboot')) return report('Cancelled. No restart sent.')
    const start = Date.now()
    const result = await run('Reboot')
    if (result === 'returned') {
      state.success = true
      report(
        'Restart verified in ' +
          Math.max(1, Math.round((Date.now() - start) / 1000)) +
          's. Xbox is back online.',
      )
      log('Xbox went offline and returned.')
    } else {
      report('Xbox is online. Command accepted, but the restart could not be verified.')
      log('Restart acknowledged without observed shutdown')
    }
    const after = await a.activity(selected, playersFor(selected), true).catch(() => null)
    if (after) update(after)
    else state.seen = 0
  } catch (e) {
    problem(e)
  } finally {
    state.busy = false
    push()
  }
}
async function panel(key: string, arg: any) {
  switch (key) {
    case 'get':
      return state
    case 'login':
      void login().catch(problem)
      break
    case 'browser':
      if (state.code && auth) await shell.openExternal(auth.link)
      break
    case 'copy':
      if (state.code) clipboard.writeText(state.code)
      break
    case 'logout':
      signOut()
      break
    case 'refresh':
      void refresh().catch(problem)
      break
    case 'friends':
      return auth?.directory.map(p=>p.tag) ?? []
    case 'player':
    case 'removePlayer':
      await selectPlayer(arg,key==='removePlayer')
      break
    case 'watch':
      if (arg === state.selected && !watch) beginWatch()
      break
    case 'stopWatch':
      stopWatch()
      break
    case 'diagnose': {
      const a = auth
      if (!a || state.busy || state.refreshing || !state.signed || current()?.id !== arg)
        throw new Notice('Wait for the console check to finish.')
      state.refreshing = true
      push()
      try {
        const report = await diagnose(a, arg)
        if (a !== auth || current()?.id !== arg) throw new Notice('Console selection changed.')
        return report
      } finally {
        if (a === auth) {
          state.refreshing = false
          push()
        }
      }
    }
    case 'choose':
      if (!state.busy && !state.refreshing && state.boxes.some((b) => b.id === arg)) {
        stopWatch()
        state.selected = arg
        state.seen = 0
        state.message = ''
        void refresh().catch(problem)
      }
      break

    case 'restart':
      void reboot(arg).catch(problem)
      break
  }
  push()
}
async function launch() {
  session.defaultSession.setPermissionRequestHandler((_w, _p, answer) => answer(false))
  if (!TEST_BUILD && fs.existsSync(path('profile.bin'))) {
    try {
      auth = account(safeStorage.decryptString(fs.readFileSync(path('profile.bin'))))
      state.signed = true
    } catch {
      state.error = 'Saved session unavailable. Please sign in again.'
    }
  }
  if (!TEST_BUILD && state.signed && fs.existsSync(path('player.bin'))) {
    try {
      const saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(path('player.bin'))))
      if (validPlayer(saved)) groups.set('*',[saved])
      else if (Array.isArray(saved) && saved.every(x=>Array.isArray(x) && typeof x[0]==='string' &&
          Array.isArray(x[1]) && x[1].every(validPlayer))) groups = new Map(saved)
      else throw new Notice('Invalid player.')
    } catch {
      state.message = 'Could not load the saved player. Choose a gamertag again.'
    }
  }
  if (!TEST_BUILD && auth && !groups.size && fs.existsSync(path('player-hint.txt'))) {
    try { state.hint = auth.hint = fs.readFileSync(path('player-hint.txt'),'utf8').trim().slice(0,32) }
    catch { /* Optional local search term. */ }
  }
  if (!TEST_BUILD && process.argv.includes('--diagnose')) {
    const run = async (a: Account) => {
      const boxes = await a.list()
      if (boxes.length !== 1) throw new Notice('Choose a console in Xbox Rescue.')
      return diagnose(a, boxes[0].id)
    }
    const result = auth ? await run(auth).catch(e => ({error:safeError(e)})) : {error:'Sign in to Xbox Rescue first.'}
    save('diagnostics.log', JSON.stringify(result, null, 2))
    app.quit()
    return
  }
  ipcMain.handle('rescue', async (e, key, arg) => {
    try {
      if (e.senderFrame !== e.sender.mainFrame || e.sender !== dash.webContents)
        throw new Notice('Invalid window.')
      return { value: await panel(key, arg) }
    } catch (err) {
      return { error: safeError(err) }
    }
  })
  dash = new BrowserWindow({
    title: 'Xbox Rescue ' + app.getVersion(),
    width: 478,
    height: 716,
    minWidth: 415,
    minHeight: 590,
    autoHideMenuBar: true,
    backgroundColor: '#0d1418',
    show: false,
    webPreferences: {
      offscreen: TEST_BUILD,
      backgroundThrottling: !TEST_BUILD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: join(__dirname, 'preload.cjs'),
    },
  })
  dash.removeMenu()
  dash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  dash.webContents.on('will-navigate', (e) => e.preventDefault())
  dash.once('ready-to-show', () => {
    if (!TEST_BUILD) dash.show()
  })
  dash.on('closed', () => app.quit())
  dash.on('focus', () => {
    dash.flashFrame(false)
    if (!TEST_BUILD && current() && Date.now() - state.seen > 15000) void refresh(true).catch(problem)
  })
  await dash.loadFile(join(__dirname, 'index.html'))
  if (state.signed) {
    await refresh().catch(problem)
    if (!TEST_BUILD && process.argv.includes('--watch') && state.boxes.length === 1) beginWatch()
  }
  if (!TEST_BUILD) setInterval(() => {
    if (watch && Date.now() >= watch.until) {
      stopWatch('Watch ended. No confirmed change.')
      push()
    }
    if (current() && !dash.isDestroyed() && (watch || (dash.isVisible() && !dash.isMinimized())))
      void refresh(true).catch(problem)
  }, 30000)
  if (TEST_BUILD) await smoke()
}
async function smoke() {
  /*TEST*/
}
