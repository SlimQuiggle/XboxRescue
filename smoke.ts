// Included only in the isolated test build. No profile, network, or real devices.
const trace=(s:string)=>fs.appendFileSync('smoke.log',s+'\n')
fs.writeFileSync('smoke.log','')
const limit=setTimeout(()=>{trace('timeout');app.exit(2)},12000)
try{
 const check=(value:unknown,msg:string)=>{if(!value)throw new Error(msg);trace('PASS '+msg)}
 const ui=(expr:string)=>dash.webContents.executeJavaScript(expr)
 const shot=async(name:string)=>{await wait(220);fs.writeFileSync(name+'.png',(await dash.webContents.capturePage()).toPNG())}
 let power='On'
 const fake={name:'Living room',model:'XboxSeriesS',power,id:'demo',manage:true,activity:''}
 const sent:string[]=[],steps:string[]=[]
 globalThis.fetch=async()=>{throw new Error('Unexpected network request')}
 auth={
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
 trace('DONE')
 clearTimeout(limit);app.exit(0)
}catch(e){trace('FAIL '+String(e));app.exit(1)}
