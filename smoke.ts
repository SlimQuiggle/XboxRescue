// Included only in the isolated test build. No profile, network, or real devices.
const trace=(s:string)=>fs.appendFileSync('smoke.log',s+'\n')
fs.writeFileSync('smoke.log','')
const limit=setTimeout(()=>{trace('timeout');app.exit(2)},20000)
try{
 const check=(value:unknown,msg:string)=>{if(!value)throw new Error(msg);trace('PASS '+msg)}
 const ui=(expr:string)=>dash.webContents.executeJavaScript(expr)
 const shot=async(name:string)=>{await wait(220);fs.writeFileSync(name+'.png',(await dash.webContents.capturePage()).toPNG())}
 let power='On'
 const fake={name:'Living room',model:'XboxSeriesS',power,id:'demo',manage:true,activity:''}
 const sent:string[]=[],steps:string[]=[]
 globalThis.fetch=async()=>{throw new Error('Unexpected network request')}
 auth={
  describe:async()=>{},
  list:async()=>[{...fake,power}],
  status:async()=>({...fake,power:steps.shift()??power}),
  send:async(id:string,cmd:string)=>{if(id!==fake.id)throw Error('Incorrect id');sent.push(cmd);return 'test'},
  operation:async()=>({operationStatus:'Succeeded',succeeded:true})
 } as any
 await shot('login-new')
 state.signed=true
 await refresh()
 await shot('reboot-new')
 check(sent.length===0,'Opening and reading status never send a command')
 check(await ui("document.querySelector('button.main').innerText==='Restart Xbox' && document.querySelectorAll('button.main').length===1 && !document.querySelector('video')"),'One primary action, no player')
 steps.push('On','Off','On','On')
 await ui("document.querySelector('button.main').click();document.querySelector('button.main').click()")
 await wait(70)
 check(state.busy&&sent.join()==='Reboot','Duplicate clicks ignored')
 await wait(480)
 check(state.success&&state.message.startsWith('Restart verified'),'Verified after observed shutdown and two online readings')
 await wait(900)
 check(await ui("document.querySelector('[role=status]').innerText.includes('Restart verified') && !document.querySelector('button.main').disabled"),'Window shows final result')
 await shot('complete-new')
 power='ConnectedStandby'
 await refresh();await wait(150)
 check(await ui("document.querySelector('button.main').innerText==='Wake & restart'"),'Sleep label')
 steps.push('ConnectedStandby','On','On','Off','On','On')
 await ui("document.querySelector('button.main').click()")
 await wait(710)
 check(state.success&&sent.join()==='Reboot,WakeUp,Reboot','One wake and one restart from standby')
 power='SystemUpdate'
 await refresh();await wait(140)
 await ui("document.querySelector('button.main').click()")
 await wait(100)
 check(sent.length===3&&await ui("document.querySelector('button.main').disabled"),'Updates block restarts')
 power='On'
 Object.assign(fake,{activity:'Sample',focus:'Sample!Game',title:'Demo game',game:true})
 await refresh();await wait(150)
 check(await ui("document.body.innerText.includes('Game open') && document.body.innerText.includes('Review restart')"),'Game warning visible')
 await shot('game-new')
 dialog.showMessageBox=async()=>({response:0,checkboxChecked:false})
 await reboot(fake.id)
 check(sent.length===3 && state.message.includes('Cancelled'),'Cancel protects an open game')
 Object.assign(fake,{activity:'',focus:'',title:'',game:false})
 await refresh()
 auth!.send=async()=>{sent.push('Reboot');throw new DeliveryError('Reboot')}
 await reboot(fake.id)
 check(sent.length===4 && state.error.includes('ErrorCallingWNS') && !state.success,'Delivery failure is not retried or counted as a restart')
 await shot('wns-new')
 steps.push('On','Off','On','On')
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
