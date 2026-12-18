// Offline tests. No real account, credential cache, console or network is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Account, timed } from './src/api.ts'
import { diagnose } from './src/diagnostics.ts'
import { Notice, Observation, ChangeWatch, boxInfo, checkPower, safeError, activityInfo, DeliveryError } from './src/core.ts'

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

function diagnosticsAccount(region = 'https://example.xboxlive.com/') {
  const a = fakeAccount()
  a.linked.set(target.id, target)
  a.ms.getGssvToken = async () => ({data:{Token:'secret-ticket'}})
  a.ms.getStreamToken = async () => ({getDefaultRegion:()=>({baseUri:region}),data:{gsToken:'private-bearer'}})
  return a
}

test('a watch ignores unchanged records, a missing signal and transient activity', () => {
  const box = boxInfo(target)
  const watch = new ChangeWatch(box)
  const next = {...box,focus:'Other!Game'}
  for (const sample of [box,undefined,box,{...box,power:'Unknown'},box,box,next,undefined,next,{...box,focus:''},next])
    assert.equal(watch.observe(sample),'waiting')
  assert.equal(watch.observe(next),'activity')
})

test('a watch needs two on readings after a power transition and stops at expiry or a different console', () => {
  const box = boxInfo(target)
  const watch = new ChangeWatch(box,0)
  for (const sample of [box,{...box,power:'ConnectedStandby'},box,undefined,box])
    assert.equal(watch.observe(sample,1000),'waiting')
  assert.equal(watch.observe(box,2000),'power')
  assert.equal(watch.observe(box,3600000),'ended')
  assert.equal(watch.observe({...box,id:'other'},3000),'ended')
})

test('diagnostics only read management, streaming catalog and session status', async t => {
  const a = diagnosticsAccount()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url,init.method])
    if (url.includes('/consoles/')) return Response.json(target)
    if (url.endsWith('/v6/servers/home')) return Response.json({results:[
      {serverId:'other',powerState:'Off'},
      {serverId:target.id,powerState:'On',wirelessWarning:false,outOfHomeWarning:true},
    ]})
    return Response.json({sessions:[{sessionId:'private-key'}]})
  })
  const report=await diagnose(a, target.id)
  assert.equal(report.consoleReport.data.foreground,true)
  assert.deepEqual(report.remotePlay.data,{listed:true,power:'On',wireless:false,away:true,sessions:1})
  assert.deepEqual(calls.sort(),[
    ['https://example.xboxlive.com/v5/sessions/home/active','GET'],
    ['https://example.xboxlive.com/v6/servers/home','GET'],
    [management+'/consoles/box-1','GET'],
  ])
  assert.doesNotMatch(JSON.stringify(report),/box-1|Shared Xbox|Example|secret|private|fake-web/)
})

test('diagnostics fail closed for unlinked targets and untrusted streaming hosts', async t => {
  const a = diagnosticsAccount('https://example.xboxlive.com.invalid')
  const calls = replies(t,target)
  await assert.rejects(diagnose(a,'other'),/linked console/)
  const report = await diagnose(a, target.id)
  assert.equal(report.consoleReport.data.power,'On')
  assert.match(report.remotePlay.error,/Unexpected/)
  assert.equal(calls.length,1)
})

test('a failed session query never reports zero or another console as the target', async t => {
  const a=diagnosticsAccount()
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/active')) return new Response(null,{status:503})
    if(url.includes('/consoles/'))return new Response(null,{status:403})
    return Response.json({results:[{serverId:'other',powerState:'On'}]})
  })
  const report=await diagnose(a,target.id)
  assert.equal(report.consoleReport.data,null)
  assert.equal(report.remotePlay.data.listed,false)
  assert.equal(report.remotePlay.data.power,'Unknown')
  assert.equal(report.remotePlay.data.sessions,null)
})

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

test('WNS errors on wake and restart are actionable, sanitized and not replayed', async (t) => {
  const error = { status: {errorCode: 'ErrorCallingWNS', errorMessage: 'private'} }
  const calls = replies(t, error, error, error)
  const a = fakeAccount()
  for (const cmd of ['WakeUp','Reboot']) {
    await assert.rejects(a.send(target.id, cmd), e =>
      e instanceof DeliveryError && !e.message.includes('private') &&
      e.message.includes(cmd === 'WakeUp' ? 'No restart sent' : 'Restart unverified'))
  }
  await assert.rejects(a.status(target.id), e => e instanceof Notice && !(e instanceof DeliveryError))
  assert.equal(calls.length, 3)
})

test('missing foreground data never means idle and stale app metadata is discarded', async (t) => {
  const a = fakeAccount()
  replies(t, {result:[target]}, {powerState:'On'})
  await a.list()
  const box = await a.status(target.id)
  assert.equal(activityInfo(box).label, 'Player activity unknown')
  assert.equal(activityInfo({...box,playing:true}).label, 'Media playing')
  assert.equal(activityInfo(boxInfo({...target,focusAppAumid:'Dashboard!App'})).label, 'Dashboard open')
})

test('only exact foreground matches provide a game title and a failed lookup still warns', async (t) => {
  const calls = replies(t, {result:[
    {aumid:'Example!Other',name:'Unrelated'},
    {aumid:'example!game',name:'Demo game',isGame:true},
  ]}, 403)
  const box = boxInfo(target)
  const a = fakeAccount()
  await a.describe(box)
  assert.deepEqual(activityInfo(box), {warn:true,label:'Game open',detail:'Demo game'})
  await a.describe(box)
  const other = boxInfo({...target,id:'other'})
  await a.describe(other)
  assert.equal(activityInfo(other).warn,true)
  assert.equal(other.title,'')
  assert.equal(calls.length,2)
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
