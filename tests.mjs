// Offline tests. No real account, credential cache, console or network is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Account, timed } from './src/api.ts'
import { diagnose } from './src/diagnostics.ts'
import { Notice, Observation, ChangeWatch, boxInfo, checkPower, safeError, activityInfo, DeliveryError, sameActivity, matchTitle } from './src/core.ts'
import { friendDirectory, suggestedPlayer, friendsOnXbox, playerDetail, playerInfo, readPresence, sameTitle } from './src/presence.ts'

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
  assert.equal(activityInfo(box).label, 'No Xbox activity reported')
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

const player = { xuid: '12345678901234567', tag: 'Player Two#1234' }
const title = { id: '77', name: 'Adventure', state: 'Active', placement: 'Full' }
const online = {
  state: 'Online', xuid: player.xuid,
  devices: [
    { type: 'PC', titles: [{ ...title, name: 'Wrong PC game' }] },
    { type: 'XboxOne', titles: [
      { ...title, name: 'Home', id: '750323071' },
      { ...title, name: 'Paused title', placement: 'Background' },
      { ...title, name: 'Old game', state: 'Inactive' }, title,
    ] },
  ],
}
test('read-only gamertag lookup encodes the suffix and uses the exact returned profile ID', async t => {
  const a = fakeAccount()
  const calls = replies(t, {profileUsers:[{id:player.xuid,settings:[
    {id:'Gamertag',value:'OldTag'}, {id:'UniqueModernGamertag',value:player.tag},
  ]}]}, online)
  const chosen = await a.resolvePlayer('  '+player.tag+' ')
  assert.deepEqual(chosen,player)
  assert.deepEqual(await a.presence(chosen), {kind:'title',title:'Adventure',id:'77'})
  assert.ok(calls[0].url.includes('/gt(Player%20Two%231234)/'))
  assert.equal(calls[1].url, 'https://userpresence.xboxlive.com/users/xuid('+player.xuid+')?level=all')
  assert.ok(calls.every(c => c.method === 'GET' && !c.body && c.headers['x-xbl-contract-version']==='3'))
})

test('invalid gamertags and mismatch responses never select or report another profile', async t => {
  const a = fakeAccount()
  const calls = replies(t, 404, {profileUsers:[]}, {...online,xuid:'123'})
  await assert.rejects(a.resolvePlayer('../bad)'),/gamertag/)
  await assert.rejects(a.resolvePlayer('NotFound'),/not found/)
  await assert.rejects(a.resolvePlayer('NoResult'),/identify/)
  assert.equal((await a.presence(player)).kind,'unavailable')
  assert.equal((await a.presence({...player,xuid:'1)?test'})).kind,'unavailable')
  assert.equal(calls.length,3)
})

test('profile presence does not mistake offline history, hidden titles or other devices for gameplay', () => {
  for (const data of [
    null, {}, {state:'Cloaked'}, {...online,state:'Offline',lastSeen:{titleName:'Old game'}},
    {...online,devices:[online.devices[0],{type:'iOS',titles:[title]}]},
    {...online,devices:null}, {...online,devices:[null]},
  ]) {
    const p = readPresence(data)
    assert.equal(playerInfo(p).active,false)
    assert.equal(p.title,'')
  }
  for (const type of ['XboxOne','Scarlett','XboxSeriesX','XboxSeriesS','Xbox360','Xbox Series X']) {
    const parse = titles => readPresence({...online,devices:[{type,titles}]})
    assert.equal(parse([null,{}, {...title,state:'Inactive'}]).kind,'console')
    assert.equal(parse([{...title,name:'Xbox Home'}]).kind,'home')
    assert.equal(parse([{...title,id:'750323071',name:'Accueil'}]).kind,'home')
    assert.equal(parse([{...title,name:'Example',state:'active',isGame:true}]).kind,'game')
    assert.equal(parse([{...title,placement:'Suspended'}]).title,'')
  }
})

test('shared account uses /me, and no profile failures are treated as idle', async t => {
  const a = fakeAccount()
  const calls = replies(t, online, 403, 429, Error('private'))
  assert.equal((await a.presence()).title,'Adventure')
  assert.equal(calls[0].url,'https://userpresence.xboxlive.com/users/me?level=all')
  for (let i=0;i<3;i++) assert.equal((await a.presence()).kind,'unavailable')
})

test('profile title can identify a game without claiming a console or a player at the controls', async t => {
  const a = fakeAccount()
  const reads = []
  t.mock.method(globalThis,'fetch',async (url,init) => {
    reads.push([init.method,url])
    if (url.includes('userpresence.')) return Response.json(online)
    if (url.includes('peoplehub.')) return Response.json({people:[]})
    if (url.includes('/consoles/')) return Response.json({powerState:'On'})
    if (url.includes('/installedApps')) return Response.json({result:[{titleId:77,isGame:true,name:'Adventure'}]})
    throw Error('Unexpected call')
  })
  const box = await a.activity(target.id, player)
  assert.equal(box.title,'')
  assert.equal(box.game,false)
  assert.equal(activityInfo(box).label,'Game active on Xbox')
  assert.equal(box.presence.kind,'game')
  assert.equal(box.presence.title,'Adventure')
  assert.equal(reads.length,5)
  assert.ok(reads.every(([method])=>method==='GET'))
  assert.ok(!JSON.stringify(box).includes(player.xuid))
})

test('console and profile titles can disagree, and a game is not hidden by media playback', () => {
  const b=boxInfo({...target,playbackState:'Playing'})
  b.presence=readPresence(online)
  matchTitle(b,[
    {aumid:' Example!Game ',name:'Console game',isGame:'True',titleId:'123'},
    {titleId:77,contentType:'Game',name:'Adventure'},
  ])
  assert.equal(activityInfo(b).label,'Game open')
  assert.equal(activityInfo(b).detail,'Console game')
  assert.equal(b.presence.title,'Adventure')
  assert.equal(b.presence.kind,'game')
})

test('a missing installed title is retried and ambiguous package matches are not guessed', async t => {
  const a = fakeAccount()
  const apps=[{aumid:'Example!Game',name:'Game',isGame:true},{aumid:'Example!Other',name:'Other'}]
  const calls=replies(t,{result:[]},{result:apps})
  const b=boxInfo(target)
  await a.describe(b)
  await a.describe(b)
  assert.equal(b.title,'Game')
  assert.equal(calls.length,2)
  const partial=boxInfo({...target,focusAppAumid:'Example'})
  matchTitle(partial,apps)
  assert.equal(partial.title,'')
  matchTitle(partial,apps.slice(0,1))
  assert.equal(partial.title,'Game')
})

test('review checks power, focus, playback and profile activity even with no foreground', () => {
  const b=boxInfo({...target,focusAppAumid:''})
  b.presence=readPresence(online)
  assert.equal(sameActivity(b,structuredClone(b)),true)
  for (const change of [
    {power:'Unknown'},{focus:'Other'},{playing:true},{id:'other'},
    {presence:readPresence(null)}, {presence:{...b.presence,id:'78'}},
    {presence:{...b.presence,title:'Other'}},
  ]) assert.equal(sameActivity(b,{...b,...change}),false)
  assert.throws(()=>checkPower({...b,power:'Unknown'},'Reboot'),Notice)
  assert.throws(()=>checkPower(b,'WakeUp'),Notice)
})

test('watch can detect a new game from profile activity alone', () => {
  const b=boxInfo({...target,focusAppAumid:''})
  const watch=new ChangeWatch(b)
  const playing={...b,presence:readPresence(online)}
  assert.equal(watch.observe(playing),'waiting')
  assert.equal(watch.observe(playing),'activity')
})

test('a profile going private or offline with the same console title does not trigger the watch', () => {
  const b=boxInfo(target)
  const watch=new ChangeWatch({...b,presence:readPresence(online)})
  for (const presence of [readPresence(null), readPresence({state:'Offline'})]) {
    assert.equal(watch.observe({...b,presence}),'waiting')
    assert.equal(watch.observe({...b,presence}),'waiting')
  }
})

test('profile stays visible during a console outage but no power or foreground is inferred', async t => {
  const a=fakeAccount()
  a.linked.set(target.id,target)
  t.mock.method(globalThis,'fetch',async url=>url.includes('userpresence.') ?
    Response.json(online) : new Response(null,{status:503}))
  const box=await a.activity(target.id,player,true)
  assert.equal(box.power,'Unknown')
  assert.equal(box.focus,'')
  assert.equal(box.presence.title,'Adventure')
  assert.throws(()=>checkPower(box,'Reboot'),Notice)
  await assert.rejects(a.activity(target.id,player),/503/)
})

const detail={Device:'XboxOne',State:'Active',TitleId:'77',PresenceText:'Adventure',IsGame:true,RichPresenceText:'Playing co-op'}
const friend={xuid:player.xuid,uniqueModernGamertag:player.tag,realName:'Private value',
  presenceState:'Online',presenceDetails:[detail]}
test('friends show active Xbox titles and shared activity only, with no account IDs or unrelated profile fields',()=>{
  const data={people:[friend,
    {...friend,gamertag:'NotActive',presenceState:'Offline'},
    {...friend,isCloaked:true},
    {...friend,presenceDetails:[{...detail,State:'LastSeen'}]},
    {...friend,presenceDetails:[{...detail,Device:'PC'}]},
    {...friend,presenceDetails:[null,{}]},null,
  ]}
  const {friends}=friendsOnXbox(data)
  assert.equal(friends.length,1)
  assert.equal(friends[0].tag,player.tag)
  assert.equal(playerDetail(friends[0].presence),'Adventure · Playing co-op')
  assert.ok(!JSON.stringify(friends).includes(player.xuid))
  assert.ok(!JSON.stringify(friends).includes('Private value'))
  const pinned=friendsOnXbox(data,player)
  assert.equal(pinned.friends.length,0)
  assert.deepEqual(pinned.pinned,friends[0].presence)
})

test('friend activity can match the foreground game without the signed-in account playing',async t=>{
  const a=fakeAccount()
  const reads=[]
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    reads.push({method:init.method,url,version:init.headers['x-xbl-contract-version']})
    if(url.includes('peoplehub.'))return Response.json({people:[friend]})
    if(url.includes('userpresence.'))return Response.json({state:'Offline'})
    if(url.includes('installedApps'))return Response.json({result:[{aumid:target.focusAppAumid,titleId:77,name:'Adventure',isGame:true}]})
    return Response.json(target)
  })
  const b=await a.activity(target.id)
  assert.ok(reads.every(c=>c.method==='GET'))
  assert.ok(reads.some(c=>c.url==='https://peoplehub.xboxlive.com/users/me/people/friends/decoration/presenceDetail' && c.version==='7'))
  assert.equal(b.presence.kind,'offline')
  assert.equal(b.friends[0].tag,player.tag)
  assert.equal(sameTitle(b,b.friends[0].presence),true)
  assert.equal(sameTitle({...b,titleId:'78'},b.friends[0].presence),false)
  assert.equal(sameTitle({...b,power:'ConnectedStandby'},b.friends[0].presence),false)
  assert.equal(sameActivity({...b,friends:[]},b),false)
  const watch = new ChangeWatch({...b,friends:[]})
  assert.equal(watch.observe(b),'waiting')
  assert.equal(watch.observe(b),'activity')
})

test('friends lookup failures and pinned profile failures are independent', async t=>{
  const a=fakeAccount()
  let failFriends=false
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.includes('peoplehub.'))return failFriends ? new Response(null,{status:503}) : Response.json({people:[friend]})
    if(url.includes('userpresence.'))return failFriends ? Response.json(online) : new Response(null,{status:503})
    if(url.includes('installedApps'))return Response.json({result:[]})
    return Response.json({powerState:'On'})
  })
  const b=await a.activity(target.id,player)
  assert.equal(b.players[0].presence.title,'Adventure')
  assert.equal(b.players[0].presence.doing,'Playing co-op')
  assert.deepEqual(b.friends,[])
  failFriends=true
  const next=await a.activity(target.id,player)
  assert.equal(next.presence.title,'Adventure')
  assert.equal(next.players[0].presence.doing,undefined)
  assert.equal(next.friends,null)
})

test('rich presence is shown only for the active Xbox title',()=>{
  const p=readPresence({...online,devices:[{type:'XboxOne',titles:[
    {...title,state:'Inactive',activity:[{richPresence:'Old level'}]},
    {...title,activity:{richPresence:'In the lobby'}},
  ]}]})
  assert.equal(playerDetail(p),'Adventure · In the lobby')
})

test('always check the signed-in profile and every selected player even if focus is blank',async t=>{
  const a=fakeAccount()
  const calls=[]
  const second={xuid:'999',tag:'OtherPlayer'}
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    calls.push(url)
    if (url.includes('peoplehub.'))return Response.json({people:[]})
    if (url.includes('installedApps'))return Response.json({result:[{titleId:77,isGame:true,name:'Adventure'}]})
    if (url.includes('/consoles/'))return Response.json({powerState:'On',loginState:null,focusAppAumid:''})
    if (url.includes('xuid(999)'))return new Response(null,{status:403})
    if (url.includes('xuid('))return Response.json(online)
    return Response.json({...online,xuid:'555'})
  })
  const b=await a.activity(target.id,[player,second])
  assert.equal(b.presence.title,'Adventure')
  assert.equal(b.players[0].presence.kind,'game')
  assert.match(b.players[1].presence.reason,/denied/)
  assert.equal(activityInfo(b).label,'Game active on Xbox')
  assert.match(activityInfo(b).detail,/Player Two#1234/)
  assert.equal(calls.filter(url=>url.includes('userpresence.')).length,3)
  assert.equal(sameActivity(b,{...b,players:b.players.slice(1)}),false)
  assert.ok(!JSON.stringify(b).includes(player.xuid))
})
test('only a unique numeric match in the friend list can be suggested',()=>{
  const friends=friendDirectory({people:[{gamertag:'Test Player#1234',xuid:'88'},{gamertag:'TestPlayer',xuid:'99'}]})
  assert.equal(suggestedPlayer(friends,'TestPlayer')?.xuid,'88')
  assert.equal(suggestedPlayer(friends.slice(1),'TestPlayer'),undefined)
  assert.equal(suggestedPlayer([...friends,{tag:'TestPlayer55',xuid:'44'}],'TestPlayer'),undefined)
})
test('signed in, dashboard, missing service and media do not report an idle Xbox',()=>{
  const b=boxInfo({id:'x',powerState:'On',loginState:'SignedIn'})
  assert.equal(activityInfo(b).label,'Profile signed in')
  assert.equal(activityInfo({...b,playing:true}).label,'Media playing')
  assert.equal(activityInfo({...b,signedIn:false,presence:readPresence(null)}).label,'Couldn’t verify activity')
})
