'use strict'
// Weekly rounds for Relay Dots: read the listed pages with the dot's own signed-in browser and log them on its disk.
const {randomBytes}=require('node:crypto')
const {DotStop,site}=require('./dots')
const MOST=15, STALE=240000
const bad=()=>{throw new DotStop('invalid_input',400)}

function plan(x){
 if(!x||typeof x.on!=='boolean'||!Array.isArray(x.places)||x.places.length>MOST)bad()
 const places=x.places.map(p=>{const u=typeof p==='string'&&p.length<=500&&site(p.trim());return u?u.href:bad()})
 return {on:x.on,places:[...new Set(places)]}
}

async function round({cloud,session,until,clock=Date.now}){
 const now=await cloud.hand(session,{rounds:true})
 if(!now.ready)throw new DotStop('not_ready',409,20)
 if(!now.plan.places.length)throw new DotStop('no_places',409)
 if(now.state?.status==='running'&&clock()-(now.state.beat||0)<STALE)throw new DotStop('busy',409)
 const run=randomBytes(8).toString('hex'), at=new Date(clock()).toISOString().slice(0,16).replace(':','-'), rows=[]
 await cloud.hand(session,{begin:run})
 for(const url of now.plan.places){
  // Time for one slow page must be left, or the server is cut off in the middle.
  if(clock()>until){rows.push({url,status:'late'});continue}
  await cloud.extend(session)
  try{
   const r=await cloud.hand(session,{run,visit:{at,url}})
   // Stop, or a new job, takes the browser back.
   if(r.halted)break
   rows.push(r.row)
  }catch(e){
   if(!(e instanceof DotStop)||!['browser_error','cloud_silent'].includes(e.message))throw e
   rows.push({url,status:'failed'})
  }
 }
 return {at,rows}
}

// Every dot whose rounds are on. One dot's trouble does not stop the others.
async function everyone({cloud,until,clock}){
 const out=[]
 for(const dot of await cloud.list()){
  let session
  try{
   session=await cloud.open(dot.id,true)
   const {plan}=await cloud.hand(session,{rounds:true})
   if(plan?.on&&plan.places.length)out.push({id:dot.id,...await round({cloud,session,until,clock})})
  }catch(e){
   if(!(e instanceof DotStop))throw e
   out.push({id:dot.id,error:e.message})
  }
  // It was resting before, so it rests again: a computer left on uses up the free allowance.
  if(session&&!dot.awake)await cloud.sleep(session).catch(()=>{})
 }
 return out
}
module.exports={plan,round,everyone,MOST}
