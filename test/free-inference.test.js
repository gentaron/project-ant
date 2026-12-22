'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {run}=require('../lib/free-inference')
const now=Date.UTC(2026,11,20), env={RELAY_INFERENCE_ENABLED:'true',RELAY_INFERENCE_TOKEN:'x'.repeat(32),RELAY_LEDGER_TOKEN:'test',RELAY_LEDGER_REPO:'gentaron/private-ledger',OPENROUTER_API_KEY:'test'}
const base=()=>({version:1,revision:0,events:[],halted:false,inflight:false})
function fixture(state=base(), response={}){
 let calls=[],sha='0'
 const store={get:async()=>({sha,state:structuredClone(state)}),put:async(s,v)=>{if(s!==sha)throw Error('conflict');state=structuredClone(v);sha=String(+sha+1);return sha}}
 const fetcher=async(url,opts)=>{
  calls.push({url,opts})
  if(url.endsWith('/key'))return new Response(JSON.stringify(response.key||{data:{limit:0,usage:0,limit_remaining:0}}))
  return new Response(JSON.stringify({model:'test:free',usage:{total_tokens:100,cost:0},choices:[{message:{content:'ok'}}],...response.body}),{status:response.status||200})
 }
 return {options:{env,clock:()=>now,store,fetcher},calls,state:()=>state}
}
const req={prompt:'hello',provider:'openrouter'}
test('disabled or missing config fails before network',async()=>{let f=fixture();await assert.rejects(run(req,{...f.options,env:{}}));assert.equal(f.calls.length,0)})
test('only fixed free model and zero price; bounded harness',async()=>{let f=fixture();let r=await run({...req,mode:'agent'},f.options);assert.equal(r.steps,2);let posts=f.calls.filter(x=>x.opts.method==='POST');assert.equal(posts.length,2);for(const p of posts){let b=JSON.parse(p.opts.body);assert.equal(b.model,'openrouter/free');assert.deepEqual(b.provider.max_price,{prompt:0,completion:0,request:0,image:0,audio:0});assert.equal(b.provider.allow_fallbacks,false);assert.equal(b.stream,false)}assert.equal(f.state().events.length,2);assert.equal(f.state().inflight,false)})
test('caller cannot override models, URLs, max tokens or tools',async()=>{let f=fixture();await assert.rejects(run({...req,model:'paid'},f.options));assert.equal(f.calls.length,0)})
test('quota stops before send, no paid fallback',async()=>{let f=fixture({...base(),events:Array.from({length:45},()=>({provider:'openrouter',time:now-100000,tokens:3600}))});await assert.rejects(run(req,f.options),/free_quota/);assert.equal(f.calls.length,0)})
test('unknown or nonzero key budget stops before paid-capable request',async()=>{let f=fixture(base(),{key:{data:{limit:10,usage:0,limit_remaining:10}}});await assert.rejects(run(req,f.options),/key_not_zero_budget/);assert.equal(f.calls.length,1);assert.equal(f.state().halted,true)})
test('429 persists halt; subsequent request never sent',async()=>{let f=fixture(base(),{status:429});await assert.rejects(run(req,f.options),/429/);assert.equal(f.state().halted,true);await assert.rejects(run(req,f.options),/safety_lock/);assert.equal(f.calls.length,2)})
test('unexpected or unknown charge persists halt',async()=>{let f=fixture(base(),{body:{usage:{total_tokens:100,cost:0.001}}});await assert.rejects(run(req,f.options),/cost_unverified/);assert.equal(f.state().halted,true)})
test('durable reservation must succeed before external calls',async()=>{let f=fixture();f.options.store.put=async()=>{throw Error('conflict')};await assert.rejects(run(req,f.options));assert.equal(f.calls.length,0)})
test('inflight survives process failures and blocks further calls',async()=>{let f=fixture({...base(),inflight:true});await assert.rejects(run(req,f.options),/safety_lock/);assert.equal(f.calls.length,0)})
test('Groq default disabled even if API key supplied',async()=>{let f=fixture();await assert.rejects(run({prompt:'test',provider:'groq'},{...f.options,env:{...env,GROQ_API_KEY:'test'}}),/free_quota/);assert.equal(f.calls.length,0)})
test('two concurrent callers with CAS only one reserves',async()=>{let f=fixture();let r=await Promise.allSettled([run(req,f.options),run(req,f.options)]);assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(f.calls.filter(x=>x.opts.method==='POST').length,1)})

test('oversized plan halts before second inference',async()=>{
 const f=fixture(base(),{body:{usage:{total_tokens:3601,cost:0}}})
 await assert.rejects(run({...req,mode:'agent'},f.options),/reservation_exceeded/)
 assert.equal(f.calls.filter(c=>!c.url.endsWith('/key')).length,1)
 assert.equal(f.state().halted,true)
})
test('a slow inference retains its entire quota window after completion',async()=>{
 const f=fixture()
 let time=now
 const send=f.options.fetcher
 await run(req,{...f.options,clock:()=>time,fetcher:async(...a)=>{time+=31000;return send(...a)}})
 assert.equal(f.state().events[0].time,time)
})
