// Offline tests. No real account, credential cache, console or network is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Account, timed } from './src/api.ts'
import { Notice, Observation, boxInfo, checkPower, safeError } from './src/core.ts'

// Fail closed if new production HTTP calls appear outside a per-test stub.
globalThis.fetch = async () => {
  throw Error('Unmocked network call')
}

const target = {
  id: 'box-1',
  name: 'Shared Xbox',
  powerState: 'On',
  consoleType: 'Series S',
  remoteManagementEnabled: 'True',
  focusAppAumid: 'Example!Game',
}
const management = 'https://xccs.xboxlive.com'
const success = { operationStatus: 'Succeeded', succeeded: true }

function fakeAccount() {
  const a = new Account('', () => assert.fail('Unexpected write to profile'))
  a.ms = {
    async refreshUserToken() {},
    async getWebToken() {
      return {
        data: {
          Token: 'fake-web',
          DisplayClaims: { xui: [{ uhs: 'sample' }] },
          NotAfter: new Date(Date.now() + 3600000).toISOString(),
        },
      }
    },
  }
  return a
}

// The fetch stub consumes one reply per request. Assert calls outside the stub
// because production code deliberately sanitizes transport exceptions.
function replies(t, ...queue) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body ? JSON.parse(init.body) : undefined,
    })
    if (!queue.length) throw Error('Unexpected HTTP call')
    const item = queue.shift()
    if (item instanceof Error) throw item
    if (typeof item === 'number') return new Response(null, { status: item })
    return Response.json(item)
  })
  t.after(() => assert.equal(queue.length, 0, 'Not all mocked replies consumed'))
  return calls
}

test('device flow exposes the user code only and does not persist after sign-out', async (t) => {
  const a = fakeAccount()
  const elapsed = [],
    saved = []
  const realTimeout = setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms === 5000 || ms === 10000) {
      elapsed.push(ms)
      return realTimeout(fn, 0, ...args)
    }
    return realTimeout(fn, ms, ...args)
  })
  a.store.persist = (value) => saved.push(value)
  a.ms._clientId = 'fake-client'
  a.ms.doDeviceCodeAuth = async () => ({
    user_code: 'TEST',
    device_code: 'PRIVATE',
    expires_in: 180,
    verification_uri: 'https://invalid.example/',
  })
  const queue = [
    { error: 'authorization_pending' },
    { error: 'slow_down' },
    { access_token: 'example', refresh_token: 'example', expires_in: 3600 },
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).hostname, 'login.microsoftonline.com')
    assert.equal(init.body.get('device_code'), 'PRIVATE')
    return Response.json(queue.shift())
  })
  const shown = []
  await a.sign((...args) => shown.push(args))
  assert.equal(shown[0][0], 'TEST')
  assert.ok(shown[0][1] > Date.now())
  assert.ok(!JSON.stringify(shown).includes('PRIVATE'))
  assert.equal(new URL(a.link).hostname, 'microsoft.com')
  assert.deepEqual(elapsed, [5000, 5000, 10000])
  assert.equal(saved.length, 1)
  a.close()
  a.store.save()
  assert.equal(saved.length, 1)
  await assert.rejects(a.ready(), /Signed out/)
})

test('parallel management requests share a single refresh', async () => {
  const a = fakeAccount()
  let count = 0
  a.ms.refreshUserToken = async () => {
    count++
  }
  await Promise.all([a.management(), a.management()])
  assert.equal(count, 1)
})

test('console discovery, reboot and status use only the management service', async (t) => {
  const a = fakeAccount()
  const calls = replies(
    t,
    { result: [target] },
    target,
    { opId: 'ours' },
    {
      opStatusList: [
        { opId: 'other', operationStatus: 'Error' },
        { opId: 'ours', ...success },
      ],
    },
  )
  const [box] = await a.list()
  assert.deepEqual(box, await a.status(box.id))
  assert.equal(box.manage, true)
  assert.equal(box.activity, 'Example')
  const id = await a.send(box.id, 'Reboot')
  const op = await a.operation(box.id, id)
  assert.equal(op.operationStatus, 'Succeeded')
  assert.ok(calls.every((c) => c.url.startsWith(management + '/')))
  assert.equal(calls[2].method, 'POST')
  assert.equal(calls[2].url, management + '/commands')
  assert.equal(calls[2].body.command, 'Reboot')
  assert.equal(calls[2].body.type, 'Power')
  assert.equal(calls[2].body.linkedXboxId, target.id)
  assert.equal(calls[3].headers['x-xbl-opId'], 'ours')
  assert.equal(calls[3].headers['x-xbl-deviceId'], target.id)
  assert.equal(calls[3].headers['x-xbl-contract-version'], '3')
})

test('reject mismatched console identities and missing IDs', async (t) => {
  replies(t, { ...target, id: 'box-2' })
  await assert.rejects(fakeAccount().status(target.id), /identity changed/)
  assert.throws(() => boxInfo({}), Notice)
})

test('sparse status keeps the identity and display labels of the selected linked console', async (t) => {
  const a = fakeAccount()
  const second = { ...target, id: 'box-2', name: 'Second', consoleType: 'Series X' }
  const calls = replies(
    t,
    { result: [target, second] },
    {
      status: { errorCode: 'OK' },
      powerState: 'ConnectedStandby',
      remoteManagementEnabled: true,
      consoleStreamingEnabled: true,
      focusAppAumid: 'Dashboard!App',
    },
  )
  const [, box] = await a.list()
  const status = await a.status(box.id)
  assert.equal(calls[1].url, management + '/consoles/box-2')
  assert.equal(status.id, box.id)
  assert.equal(status.name, box.name)
  assert.equal(status.model, box.model)
  assert.equal(status.power, 'ConnectedStandby')
  assert.equal(status.activity, 'Dashboard')
})

test('standby allows wake, updates and disabled remote management block power commands', async (t) => {
  const standby = boxInfo({ ...target, powerState: 'ConnectedStandby' })
  checkPower(standby, 'WakeUp')
  assert.throws(() => checkPower(standby, 'Reboot'), /Wake/)
  for (const command of ['Reboot', 'WakeUp']) {
    assert.throws(() => checkPower({ ...standby, power: 'SystemUpdate' }, command), /updating/)
    assert.throws(() => checkPower({ ...standby, manage: false }, command), /disabled/)
  }
  const calls = replies(t, { opId: 'wake' })
  await fakeAccount().send(standby.id, 'WakeUp')
  assert.equal(calls[0].body.command, 'WakeUp')
  assert.equal(new Observation().step(null, 'On', 5000, 'WakeUp'), 'online')
})

for (const [name, reply] of [
  ['expired login', 401],
  ['profile denied', 403],
  ['rate limit', 429],
  ['unavailable service', 503],
  ['transport fault', Error('private')],
  ['missing tracking ID', {}],
  ['unpaired console', { status: { errorCode: 'XboxNotPaired' } }],
]) {
  test('reboot is never replayed after ' + name, async (t) => {
    const calls = replies(t, reply)
    await assert.rejects(fakeAccount().send(target.id, 'Reboot'), Notice)
    assert.equal(calls.length, 1)
  })
}

test('unknown results and transient network loss do not imply a successful reboot', () => {
  const o = new Observation()
  const pending = { operationStatus: 'Pending', succeeded: false }
  for (const p of ['On', undefined, 'On', 'On', 'Unknown']) {
    assert.equal(o.step(pending, p, 90000, 'Reboot'), 'waiting')
  }
  assert.equal(o.step(success, 'Restarting', 95000, 'Reboot'), 'waiting')
  assert.equal(o.step(null, 'On', 100000, 'Reboot'), 'waiting')
  assert.equal(o.step(null, 'On', 105000, 'Reboot'), 'returned')
})

test('command acknowledgment without a visible power transition is reported separately', () => {
  const o = new Observation()
  assert.equal(o.step(success, 'On', 1000, 'Reboot'), 'waiting')
  assert.equal(o.step(null, 'On', 44000, 'Reboot'), 'waiting')
  assert.equal(o.step(null, 'On', 45000, 'Reboot'), 'acknowledged')
  for (const operationStatus of ['Error', 'OffConsoleError', 'TimedOut']) {
    assert.throws(() => new Observation().step({ operationStatus }, 'On', 90000, 'Reboot'), Notice)
  }
})

test('request timeout and unexpected exceptions do not expose raw errors', async () => {
  assert.ok(!safeError(Error('private')).includes('private'))
  await assert.rejects(timed(new Promise(() => {}), 'deadline reached', 10), /deadline reached/)
})
