import { app, BrowserWindow, ipcMain, safeStorage, shell, session, clipboard, dialog, Notification } from 'electron'
import { join } from 'node:path'
import fs from 'node:fs'
import { Account } from './api.ts'
import { diagnose } from './diagnostics.ts'
import { Notice, DeliveryError, Observation, ChangeWatch, activityInfo, checkPower, safeError, wait, type Box, type Power } from './core.ts'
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
const state = {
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
      const b = await a.status(target.id)
      await a.describe(b)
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
  Object.assign(state, {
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
  fs.rmSync(path('profile.bin'), { force: true })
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
    const fresh = await a.status(selected)
    update(fresh)
    if (wasSleeping && fresh.power === 'ConnectedStandby') {
      await run('WakeUp')
      update(await a.status(selected))
      if (b.power !== 'On') throw new Notice('Xbox is not ready. No restart sent.')
    } else if (wasSleeping && fresh.power === 'On') {
      throw new Notice('Xbox already woke up. Check who’s playing before restarting.')
    }
    if (!['On', 'Unknown'].includes(b.power))
      throw new Notice('Power status changed. Refresh and try again when online.')
    if (activityInfo(b).warn) {
      await a.describe(b)
      push()
      const { label, detail } = activityInfo(b)
      const answer = await dialog.showMessageBox(dash, {
        type: 'warning', title: 'Xbox Rescue', message: label + ' · ' + b.name,
        detail: detail + '\nRestarting will disconnect anyone playing and may lose unsaved progress.',
        buttons: ['Cancel', 'Restart anyway'], defaultId: 0, cancelId: 0,
      })
      if (answer.response !== 1) return report('Cancelled. No restart sent.')
      const previous = { ...b }
      update(await a.status(selected))
      if (b.power !== 'On' || b.focus !== previous.focus || b.playing !== previous.playing)
        throw new Notice('Activity changed. No restart sent. Check the console again.')
    }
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
    title: 'Xbox Rescue',
    width: 478,
    height: 658,
    minWidth: 415,
    minHeight: 590,
    autoHideMenuBar: true,
    backgroundColor: '#0d1418',
    show: false,
    webPreferences: {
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
  dash.on('focus', () => dash.flashFrame(false))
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
