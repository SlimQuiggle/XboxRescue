import { app, BrowserWindow, ipcMain, safeStorage, shell, session, clipboard } from 'electron'
import { join } from 'node:path'
import fs from 'node:fs'
import { Account } from './api.ts'
import { Notice, Observation, checkPower, safeError, wait, type Box, type Power } from './core.ts'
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

let dash: BrowserWindow, auth: Account | undefined
const state = {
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
      [new Date().toLocaleTimeString('en-US', { hour12: false }) + '  ' + entry, ...recent].join('\n'),
    )
  } catch {}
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
async function refresh() {
  if (!auth || !state.signed || state.busy || state.refreshing) return
  const a = auth
  state.refreshing = true
  state.message = ''
  state.success = false
  state.error = ''
  push()
  try {
    const list = await a.list()
    if (a !== auth) return
    state.boxes = list
    if (!current()) {
      if (state.selected) {
        state.selected = ''
        state.error = 'Previously selected Xbox is missing. Select a console.'
      } else state.selected = list.length === 1 ? list[0].id : ''
    }
    const target = current()
    if (target) {
      const b = await a.status(target.id).catch(() => null)
      if (a !== auth) return
      if (b) Object.assign(target, b)
    }
    state.seen = Date.now()
    if (!list.length)
      state.error = 'No linked consoles. Check your saved profile and Remote features, then refresh.'
    log(list.length ? 'Console list updated' : 'No linked consoles')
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
    const id = await a.send(selected, cmd)
    const start = Date.now(),
      obs = new Observation()
    log(cmd === 'WakeUp' ? 'Wake requested' : 'Restart requested')
    report(
      cmd === 'WakeUp' ? 'Waiting for the Xbox to wake…' : 'Restart requested. Waiting for shutdown…',
    )
    while (Date.now() - start < (cmd === 'WakeUp' ? 60000 : 150000)) {
      await wait(TEST_BUILD ? 110 : 4000)
      const [box, op] = await Promise.all([
        a.status(selected).catch(() => null),
        obs.confirmed ? undefined : a.operation(selected, id).catch(() => null),
      ])
      if (box) update(box)
      const result = obs.step(op, box?.power, Date.now() - start, cmd)
      if (result !== 'waiting') return result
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
    case 'choose':
      if (!state.busy && !state.refreshing && state.boxes.some((b) => b.id === arg)) {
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
    height: 568,
    minWidth: 415,
    minHeight: 525,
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
  await dash.loadFile(join(__dirname, 'index.html'))
  if (state.signed) void refresh().catch(problem)
  if (TEST_BUILD) await smoke()
}
async function smoke() {
  /*TEST*/
}
