// Included only in the isolated test build. No profile, network, or real devices.
const trace=(s:string)=>fs.appendFileSync('smoke.log',s+'\n')
fs.writeFileSync('smoke.log','')
const limit=setTimeout(()=>{trace('timeout');app.exit(2)},35000)
try{
 const check=(value:unknown,msg:string)=>{if(!value)throw new Error(msg);trace('PASS '+msg)}
 const ui=(expr:string)=>dash.webContents.executeJavaScript(expr)
 const until=async(ready:()=>unknown)=>{
   const deadline=Date.now()+3000
   while(!(await ready())) {
     if(Date.now()>deadline)throw new Error('Timeout waiting for '+String(ready)+' · '+state.message+' · '+state.error)
     await wait(25)
   }
 }
 const shot=async(name:string)=>{
   await wait(260)
   trace('Capture '+name)
   const frame = new Promise<Buffer>((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error('No window frame')),3000)
     dash.webContents.once('paint',(_event,_rect,img)=>{clearTimeout(timer);resolve(img.toPNG())})
     dash.webContents.invalidate()
   })
   fs.writeFileSync(name+'.png',await frame)
 }
 let power='On'
 const fake={name:'Living room',model:'XboxSeriesS',power,id:'demo',manage:true,activity:'',focus:'',playing:false,title:'',titleId:'',game:false,friends:[] as any[]}
 const sent:string[]=[],steps:string[]=[]
 const reviews:any[]=[]
 let approve=false
 dialog.showMessageBox=async(_win:any,options:any)=>{
   reviews.push(options)
   return {response:approve?1:0,checkboxChecked:false}
 }
 let sample={kind:'offline',title:'',id:''}
 const snapshot=()=>({...fake,power:steps.shift()??power})
 globalThis.fetch=async()=>{throw new Error('Unexpected network request')}
 auth={
  list:async()=>[{...fake,power}],
  status:async()=>snapshot(),
  directory:[],ownerId:'2222',
  activity:async(_id:string,selected:any[]=[])=>({...snapshot(),owner:'FirstPlayer',presence:selected.length?{kind:'offline',title:'',id:''}:{...sample},
    players:selected.map(({tag})=>({tag,presence:{...sample}}))}),
  resolvePlayer:async(tag:string)=>({tag,xuid:'1234'}),
  send:async(id:string,cmd:string)=>{if(id!==fake.id)throw Error('Incorrect id');sent.push(cmd);return 'test'},
  operation:async()=>({operationStatus:'Succeeded',succeeded:true})
 } as any
 await shot('login-new')
 state.signed=true
 await refresh()
 await shot('reboot-new')
 check(sent.length===0,'Opening and reading status never send a command')
 check(await ui("document.querySelector('button.main').innerText.includes('Review restart') && !document.querySelector('video')"),'Review required even with no title')
 await reboot(fake.id)
 check(!sent.length && reviews.at(-1).defaultId===0 && reviews.at(-1).cancelId===0,'Cancel is the default with unknown activity')
 await until(()=>ui("!document.querySelector('button.main').disabled && document.body.innerText.includes('Cancelled')"))
 approve=true
 steps.push('On','On','Off','On','On')
 await ui("document.querySelector('button.main').click();document.querySelector('button.main').click()")
 await until(()=>sent.length>0)
 check(state.busy&&sent.join()==='Reboot','Duplicate clicks ignored')
 await until(()=>!state.busy)
 check(state.success&&state.message.startsWith('Restart verified'),'Verified after observed shutdown and two online readings')
 await wait(900)
 check(await ui("document.querySelector('[role=status]').innerText.includes('Restart verified') && !document.querySelector('button.main').disabled"),'Window shows final result')
 await shot('complete-new')
 power='ConnectedStandby'
 await refresh();await wait(150)
 check(await ui("document.querySelector('button.main').innerText.includes('wake & restart')"),'Sleep label')
 steps.push('ConnectedStandby','ConnectedStandby','On','On','On','Off','On','On')
 await ui("document.querySelector('button.main').click()")
 await until(()=>sent.length>1&&!state.busy)
 check(state.success&&sent.join()==='Reboot,WakeUp,Reboot','One wake and one restart from standby')
 check(reviews.at(-2).buttons[1]==='Wake and check'&&reviews.at(-1).buttons[1]==='Restart anyway','Review again after wake')
 power='SystemUpdate'
 await refresh();await wait(140)
 await ui("document.querySelector('button.main').click()")
 await wait(100)
 check(sent.length===3&&await ui("document.querySelector('button.main').disabled"),'Updates block restarts')
 power='On'
 Object.assign(fake,{activity:'Sample',focus:'Sample!Game',title:'Co-op Adventure',titleId:'777',game:true,
   friends:[{tag:'PlayerTwo#1234',presence:{kind:'game',id:'777',title:'Co-op Adventure',doing:'In a match'}}]})
 await refresh();await wait(150)
 check(await ui("document.body.innerText.includes('Game open') && document.body.innerText.includes('Review restart')"),'Game warning visible')
 await shot('game-new')
 check(await ui("document.body.innerText.includes('Same title on Xbox') && document.body.innerText.includes('PlayerTwo#1234') && document.body.innerText.includes('In a match')"),'Friends can match the game before a gamertag is pinned')
 approve=false
 await reboot(fake.id)
 check(sent.length===3 && state.message.includes('Cancelled'),'Cancel protects an open game')
 check(reviews.at(-1).detail.includes('PlayerTwo#1234') && reviews.at(-1).detail.includes('In a match'),'Restart review names visible same-title friends')
 Object.assign(fake,{activity:'',focus:'',title:'',titleId:'',game:false,friends:[]})
 await refresh()
 await wait(250)
 await ui("document.querySelector('.change').click()")
 await shot('choose-new')
 sample={kind:'game',id:'777',title:'Co-op Adventure'}
 await ui("const t=document.querySelector('#gamertag');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(t,'PlayerTwo#1234');t.dispatchEvent(new Event('input',{bubbles:true}))")
 await wait(200)
 await ui("document.querySelector('form button').click()")
 await wait(550)
 check(state.tags.includes('PlayerTwo#1234') && await ui("document.body.innerText.includes('Co-op Adventure') && document.body.innerText.includes('FirstPlayer') && document.querySelector('h2').innerText.includes('Game active')"),'Selected profile visible despite missing console foreground')
 await shot('player-new')
 await reboot(fake.id)
 check(sent.length===3 && reviews.at(-1).detail.includes('PlayerTwo#1234') && reviews.at(-1).detail.includes('Co-op Adventure'),'Player and title are reviewed before restart')
 approve=true
 const original=auth!.activity
 let readsBefore=0
 auth!.activity=async()=>{
   if (++readsBefore===2) sample={kind:'game',id:'999',title:'Different title'}
   return original(fake.id,playersFor(fake.id))
 }
 await reboot(fake.id)
 check(sent.length===3 && state.error.includes('Activity changed'),'Profile change during confirmation blocks restart')
 auth!.activity=original
 await panel('removePlayer','PlayerTwo#1234')
 check(!state.tags.length && !fs.existsSync(path('player.bin')),'Can switch back to the shared profile')
 sample={kind:'unavailable',title:'',id:''}
 await refresh()
 auth!.send=async()=>{sent.push('Reboot');throw new DeliveryError('Reboot')}
 await reboot(fake.id)
 check(sent.length===4 && state.error.includes('ErrorCallingWNS') && !state.success,'Delivery failure is not retried or counted as a restart')
 await shot('wns-new')
 steps.push('On','On','Off','On','On')
 await reboot(fake.id)
 check(sent.length===5 && state.success,'Delayed power cycle observed after a delivery error without retrying')
 const reads:string[]=[]
 Object.assign(auth!,{
   linked:new Map([[fake.id,fake]]),
   remote:async (route:string)=>{reads.push(route);return {powerState:'On',playbackState:'Stopped',remoteManagementEnabled:true,consoleStreamingEnabled:true}},
   ready:async()=>{},store:{closed:false},cancel:new AbortController(),
   ms:{
     getGssvToken:async()=>({data:{Token:'fake'}}),
     getStreamToken:async()=>({getDefaultRegion:()=>({baseUri:'https://test.xboxlive.com'}),data:{gsToken:'test'}})
   }
 })
 globalThis.fetch=async (input,init)=>{
   if(init?.method!=='GET')throw Error('Expected GET')
   const path=new URL(String(input)).pathname
   reads.push(path)
   if(path.endsWith('/active'))return new Response(null,{status:200})
   return Response.json({results:[{serverId:fake.id,powerState:'On',outOfHomeWarning:false,wirelessWarning:false}]})
 }
 await wait(800)
 await ui("document.querySelector('.inspect').click()")
 await wait(1100)
 await shot('details-new')
 check(await ui("document.body.innerText.includes('None reported') && !document.querySelector('button.main')"),'Read-only connection screen')
 check(sent.length===5 && reads.sort().join()==='/consoles/demo,/v5/sessions/home/active,/v6/servers/home','No power or streaming command during diagnostics')
 await ui("document.querySelector('.details header button').click()")
 await wait(450)
 check(await ui("document.body.innerText.includes('Reported on')"),'Returns to the reported power state')
 await ui("document.querySelector('button.watch').click()")
 await wait(650)
 await shot('watch-new')
 check(!!watch && state.watchUntil>Date.now() && sent.length===5,'Starts a read-only watch')
 power='Off'
 await refresh(true)
 power='On'
 await refresh(true)
 check(!!watch && !state.watchResult,'One online reading does not alert')
 await refresh(true)
 check(!watch && state.watchResult.includes('power back on') && sent.length===5,'Alerts on return without power or streaming commands')
 await shot('alert-new')
 await panel('watch',fake.id)
 await panel('stopWatch',null)
 check(!watch && !state.watchUntil && !state.watchResult,'Stop watch clears monitoring')
 trace('DONE')
 clearTimeout(limit);app.exit(0)
}catch(e){trace('FAIL '+String(e));app.exit(1)}
