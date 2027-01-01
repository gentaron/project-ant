'use strict'
const {randomBytes}=require('node:crypto')
const {Cloud,DotStop,work,open,blank,add,site,KEYS}=require('../lib/dots')
const {Health,ChatStop}=require('../lib/chat-router')
const {plan,round}=require('../lib/rounds')
const {authorized,secret}=require('../lib/session')
const health=new Health(), LONG=120000, HOPS=6
const bad=()=>{throw new DotStop('invalid_input',400)}
const words=(v,n)=>typeof v==='string'&&v.trim()&&v.length<=n?v.trim():bad()

// The user's own finger on the screen. It always takes the dot off its job first.
function touch(a){
 if(a?.act==='tap'&&[a.x,a.y].every(Number.isFinite)&&a.x>=0&&a.x<=1280&&a.y>=0&&a.y<=800)return {act:'tap',x:Math.round(a.x),y:Math.round(a.y)}
 if(a?.act==='type'&&typeof a.text==='string'&&a.text&&a.text.length<=2000)return {act:'type',text:a.text}
 if(a?.act==='press'&&KEYS.includes(a.key))return {act:'press',key:a.key}
 if(a?.act==='scroll')return {act:'scroll',dir:a.dir==='up'?'up':'down'}
 if(a?.act==='back')return {act:'back'}
 if(a?.act==='open'){const u=site(words(a.url,2000));if(u)return {act:'open',url:u.href}}
 bad()
}

async function go(req,res,cloud,q,env){
 const session=await cloud.open(q.id,true)
 let state, run=q.run
 const now=await cloud.hand(session,{})
 if(!now.ready){
  // A computer whose first set-up was cut off starts it again here.
  await cloud.prepare(session)
  throw new DotStop('not_ready',409,20)
 }
 state={...blank(),...now.state}
 if(run){if(run!==now.run)throw new DotStop('halted',409)}
 else{
  run=randomBytes(8).toString('hex')
  if(q.text!==undefined){
   const text=words(q.text,2000)
   // An answer continues the same task; anything else is a new one.
   if(!['ask','allow','hands','paused','halted'].includes(state.status)||!state.task)state.task=text
   else state.task=(state.task+'\nUSER ADDED: '+text).slice(-3000)
   delete state.pending;add(state,'me',text)
  }else if(q.allow===true&&state.status==='allow')add(state,'note','「'+state.question+'」を許可')
  else if(q.allow===false&&state.status==='allow'){delete state.pending;add(state,'me','「'+state.question+'」はしないで。ほかの方法を探すか、ここで終えて')}
  else if(!state.task)bad()
  Object.assign(state,{moves:0,again:0,last:'',hops:0,stage:undefined,brain:['auto','local'].includes(q.brain)?q.brain:'swift',retry:undefined})
  await cloud.hand(session,{begin:run,state:{...state,status:'running',beat:Date.now()}})
 }
 let gone=false
 res.on('close',()=>{gone=true})
 res.statusCode=200
 res.setHeader('Content-Type','text/event-stream; charset=utf-8')
 res.setHeader('X-Accel-Buffering','no')
 const send=x=>{if(!gone)res.write('data: '+JSON.stringify(x)+'\n\n')}
 res.write(': \n\n')
 const beat=setInterval(()=>{if(!gone)res.write(': \n\n')},10000)
 try{
  const steps=work({cloud,session,state,run,brain:state.brain,until:Date.now()+LONG,env,health})
  let step
  while(!(step=await steps.next()).done)send(step.value)
  if(step.value==='more'){
   // This request is out of time. Hand the job to a fresh one, so it goes on with the page closed.
   if((state.hops=(state.hops||0)+1)<=HOPS&&env.VERCEL_PROJECT_PRODUCTION_URL){
    await cloud.hand(session,{run,state})
    const next=new AbortController()
    await fetch('https://'+env.VERCEL_PROJECT_PRODUCTION_URL+'/api/dots',{method:'POST',redirect:'error',signal:next.signal,
     headers:{Authorization:'Bearer '+secret(env),'Content-Type':'application/json'},body:JSON.stringify({do:'go',id:q.id,run})}).catch(()=>{})
    next.abort()
   }
   send({type:'more'})
  }else if(gone&&['done','paused'].includes(state.status)){
   // Nobody is on this line. Leave a page that is following along time to read the end, then save the allowance.
   await new Promise(r=>setTimeout(r,20000))
   if((await cloud.hand(session,{})).run===run)await cloud.sleep(session)
  }
 }catch(e){
  const halted=e.message==='halted'
  if(!halted){
   if(!(e instanceof DotStop))console.error('dots:',e.message)
   Object.assign(state,{status:'paused',note:e instanceof DotStop?e.message:'internal'})
   await cloud.hand(session,{run,state}).catch(()=>{})
   send({type:'state',state:open(state)})
  }
 }finally{clearInterval(beat)}
 res.end()
}

module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store')
 if(req.method!=='POST')return res.status(405).json({error:'method_not_allowed'})
 if(!authorized(req))return res.status(403).json({error:'forbidden'})
 if(!/^application\/json\b/i.test(req.headers['content-type']||''))return res.status(415).json({error:'json_required'})
 const env=process.env, q=req.body
 try{
  if(!q||typeof q!=='object'||Array.isArray(q)||q.id!==undefined&&!/^dot-[a-f0-9]{10}$/.test(q.id))bad()
  // Only Vercel itself can set this header, and only there.
  const cloud=new Cloud(env.VERCEL?String(req.headers['x-vercel-oidc-token']||''):'')
  if(q.do==='list')return res.status(200).json({dots:await cloud.list()})
  if(q.do==='make')return res.status(200).json({id:await cloud.make(words(q.name,24))})
  if(!q.id)bad()
  if(q.do==='go')return await go(req,res,cloud,q,env)
  if(q.do==='drop'){await cloud.drop(q.id);return res.status(200).json({ok:true})}
  if(['rounds','round'].includes(q.do)){
   const set=q.plan===undefined?undefined:plan(q.plan)
   if(q.log!==undefined&&!/^\d{4}-\d\d-\d\dT\d\d-\d\d$/.test(q.log))bad()
   const session=await cloud.open(q.id,true)
   if(q.do==='round')return res.status(200).json(await round({cloud,session,until:Date.now()+150000}))
   const r=await cloud.hand(session,{rounds:true,...(set?{plan:set}:{}),...(q.log?{log:q.log}:{})})
   return res.status(200).json({plan:r.plan,logs:r.logs,log:r.log})
  }
  const session=await cloud.open(q.id,q.wake===true||q.do==='touch')
  if(q.do==='sleep'){await cloud.hand(session,{begin:''});await cloud.sleep(session);return res.status(200).json({ok:true})}
  let r
  if(q.do==='look'){
   r=await cloud.hand(session,{look:true})
   if(!r.ready&&r.failed)await cloud.prepare(session)
  }else if(q.do==='stop'||q.do==='touch'){
   const act=q.do==='touch'?touch(q.touch):undefined
   const was=(await cloud.hand(session,{begin:''})).state||blank()
   if(['running','allow'].includes(was.status)){delete was.pending;was.status='halted';was.note=undefined}
   if(act){was.typed=was.typed||act.act==='type';was.searching=false}
   r=await cloud.hand(session,{state:was,look:true,...(act?{act}:{})})
   if(r.view&&r.view.url!==was.url){was.url=r.view.url;await cloud.hand(session,{state:was})}
  }else bad()
  const {view}=r
  return res.status(200).json({ready:r.ready,failed:!!r.failed,state:open({...blank(),...r.state}),view:view&&{url:view.url,title:view.title,shot:view.shot},spot:r.done?.spot})
 }catch(e){
  if(res.headersSent)return res.end()
  const known=e instanceof DotStop||e instanceof ChatStop
  if(!known)console.error('dots:',e.message)
  return res.status(known?e.status:500).json({error:known?e.message:'internal',retry:e.retry})
 }
}
