'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {plan,round,everyone}=require('../lib/rounds'), {DotStop}=require('../lib/dots')
const PLAN={on:true,places:['https://a.example/','https://b.example/']}
function stage(first={},visit=q=>({row:{url:q.visit.url,status:'ok'}})){
 const calls=[], slept=[]
 const cloud={extend:async()=>{},sleep:async s=>{slept.push(s.id)},open:async id=>({id}),list:async()=>[{id:'dot-1',awake:false},{id:'dot-2',awake:true}],
  hand:async(s,q)=>{calls.push(q);return q.visit?visit(q):{ready:true,plan:PLAN,...first}}}
 return {cloud,calls,slept}
}
test('only ordinary public pages can be listed',()=>{
 assert.deepEqual(plan({on:true,places:['a.example',' https://a.example/ ']}),{on:true,places:['https://a.example/']})
 for(const p of [null,{on:1,places:[]},{on:true,places:'x'},{on:true,places:['http://localhost/']},{on:true,places:['file:///etc/passwd']},{on:true,places:Array(16).fill('a.example')}])assert.throws(()=>plan(p),/invalid_input/)
})
test('a round reads each page in turn and only reads',async()=>{
 const s=stage(), r=await round({cloud:s.cloud,session:{},until:Infinity})
 assert.match(r.at,/^\d{4}-\d\d-\d\dT\d\d-\d\d$/);assert.deepEqual(r.rows.map(x=>x.status),['ok','ok'])
 assert.deepEqual(s.calls.filter(q=>q.visit).map(q=>q.visit.url),PLAN.places);assert.ok(s.calls.every(q=>!q.act&&!q.state))
})
test('a round never takes the browser from a job, and a job can take it back',async()=>{
 await assert.rejects(round({cloud:stage({state:{status:'running',beat:Date.now()}}).cloud,session:{},until:Infinity}),/busy/)
 const s=stage({},()=>({halted:true}));assert.deepEqual((await round({cloud:s.cloud,session:{},until:Infinity})).rows,[]);assert.equal(s.calls.filter(q=>q.visit).length,1)
})
test('one broken page does not end the round, a used-up allowance does, and time runs out cleanly',async()=>{
 let n=0;const s=stage({},q=>{if(!n++)throw new DotStop('browser_error',502);return {row:{url:q.visit.url,status:'ok'}}})
 assert.deepEqual((await round({cloud:s.cloud,session:{},until:Infinity})).rows.map(r=>r.status),['failed','ok'])
 await assert.rejects(round({cloud:stage({},()=>{throw new DotStop('free_used_up',402)}).cloud,session:{},until:Infinity}),/free_used_up/)
 assert.deepEqual((await round({cloud:stage().cloud,session:{},until:0})).rows.map(r=>r.status),['late','late'])
})
test('the weekly run puts a resting dot back to rest and skips dots that are switched off',async()=>{
 const s=stage();assert.equal((await everyone({cloud:s.cloud,until:Infinity})).length,2);assert.deepEqual(s.slept,['dot-1'])
 const off=stage({plan:{...PLAN,on:false}});assert.deepEqual(await everyone({cloud:off.cloud,until:Infinity}),[]);assert.ok(off.calls.every(q=>!q.visit))
})
test('the schedule door stays shut without the right secret',async()=>{
 const api=require('../api/rounds'), old=process.env.CRON_SECRET, key='c'.repeat(40)
 const ask=async authorization=>{const res={setHeader(){},status(n){this.code=n;return this},json(){}};await api({method:'GET',headers:{authorization}},res);return res.code}
 try{
  delete process.env.CRON_SECRET;assert.equal(await ask('Bearer undefined'),403);assert.equal(await ask(undefined),403)
  process.env.CRON_SECRET=key;assert.equal(await ask('Bearer x'),403);assert.equal(await ask('Bearer '+key),503)
 }finally{if(old===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=old}
})
