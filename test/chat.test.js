'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {chat,lanes,Health,seam,fit,seconds}=require('../lib/chat-router')
const {issue,authorized}=require('../lib/session')
const TOKEN='t'.repeat(40)
const env={RELAY_INFERENCE_ENABLED:'true',RELAY_INFERENCE_TOKEN:TOKEN,GROQ_API_KEY:'g',GROQ_FREE_ONLY:'true',CLOUDFLARE_AI_TOKEN:'c',CLOUDFLARE_FREE_ONLY:'true',
 CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),RELAY_GSQ_URL:'http://127.0.0.1:8083',RELAY_GSQ_TOKEN:'x'.repeat(32),RELAY_GSQ_FREE_ONLY:'true'}
const open={...env,OPENROUTER_API_KEY:'o'}
const free={'x-ratelimit-limit-requests':'100','x-ratelimit-remaining-requests':'50','x-ratelimit-remaining-tokens':'8000'}
const say=(parts,{finish='stop',headers=free,hang=false,cost}={})=>new Response(new ReadableStream({start(c){
 const put=x=>c.enqueue(new TextEncoder().encode('data: '+(typeof x==='string'?x:JSON.stringify(x))+'\n\n'))
 for(const p of parts)put({choices:[{delta:{content:p}}]})
 if(hang)return
 if(finish){put({choices:[{delta:{},finish_reason:finish}],usage:{cost}});put('[DONE]')}
 c.close()
}}),{headers})
const no=(status,headers={})=>new Response('private upstream detail',{status,headers})
const zero=()=>Response.json({data:{limit:0,usage:0,limit_remaining:0}})
// plan: host fragment or model -> function returning a response
function rig(plan,extra={}){
 const calls=[]
 const fetcher=async(url,o)=>{
  if(url.endsWith('/key'))return (plan.key||zero)()
  const body=JSON.parse(o.body);calls.push({url,body,auth:o.headers.Authorization})
  const k=Object.keys(plan).find(k=>body.model.includes(k)||url.includes(k))
  return k?plan[k](body):no(500)
 }
 return {calls,options:{env,fetcher,health:new Health(),...extra}}
}
const Q='分散処理の設計を段階的に検討して'
const ask=(q=Q)=>({messages:[{role:'user',content:q}]})
async function collect(input,options){
 const out=[];let text=''
 for await(const e of chat(input,options)){out.push(e);if(e.type==='text')text+=e.text;if(e.type==='reset')text=''}
 return {out,text,lanes:out.filter(e=>e.type==='lane').map(e=>e.id)}
}

test('a full lane hands over and is left alone until it recovers',async()=>{
 const r=rig({'qwen':()=>no(429,{'retry-after':'300'}),'120b':()=>say(['こんにちは'])})
 const a=await collect(ask(),r.options)
 assert.equal(a.text,'こんにちは');assert.deepEqual(a.lanes,['groq/qwen3.8-27b','groq/gpt-oss-120b'])
 const b=await collect(ask(),r.options)
 assert.deepEqual(b.lanes,['groq/gpt-oss-120b'])
})
test('a lane steps aside before it is refused',async()=>{
 const r=rig({'qwen':()=>say(['一'],{headers:{...free,'x-ratelimit-remaining-tokens':'100','x-ratelimit-reset-tokens':'7.66s'}}),'120b':()=>say(['二'])})
 assert.equal((await collect(ask(),r.options)).text,'一')
 assert.equal((await collect(ask(),r.options)).text,'二')
})
test('a line cut mid-sentence is continued without a repeat or a gap',async()=>{
 const r=rig({'qwen':()=>say(['計算を分けて、','それぞれの結果を'],{finish:null}),'120b':()=>say(['それぞれの結果を','まとめます。'])})
 const a=await collect(ask(),r.options)
 assert.equal(a.text,'計算を分けて、それぞれの結果をまとめます。')
 assert.equal(r.calls[1].body.messages.at(-2).content,'計算を分けて、それぞれの結果を')
})
test('a lane that starts over replaces the first half instead of duplicating it',async()=>{
 const half='これは二十文字を確実に超えるための長めの書き出しの文章です。', full=half+'そして最後まで届きました。'
 const r=rig({'qwen':()=>say([half],{finish:null}),'120b':()=>say([full])})
 assert.equal((await collect(ask(),r.options)).text,full)
})
test('a stalled lane is abandoned',async()=>{
 const r=rig({'qwen':()=>say(['止まる'],{hang:true}),'120b':()=>say(['。動いた'])})
 const real=setTimeout
 global.setTimeout=(f,ms,...a)=>real(f,ms>=10000?30:ms,...a)
 try{assert.equal((await collect(ask(),r.options)).text,'止まる。動いた')}finally{global.setTimeout=real}
})
test('every outside lane down: own CPU answers; nothing left: an honest error',async()=>{
 const r=rig({'8083':()=>say(['自前'])},{env:open})
 const a=await collect(ask(),r.options)
 assert.equal(a.text,'自前');assert.equal(a.lanes.at(-1),'cpu/gsq')
 await assert.rejects(collect(ask(),rig({}).options),e=>e.message==='all_resting'||e.status===503)
})
test('a short rest is waited out',async()=>{
 let time=1e12,busy=true
 const r=rig({'groq':()=>busy?no(429,{'retry-after':'5'}):say(['戻った'])},{env:{...env,CLOUDFLARE_AI_TOKEN:'',OPENROUTER_API_KEY:'',RELAY_GSQ_URL:''},clock:()=>time,sleep:async ms=>{time+=ms;busy=false}})
 const a=await collect(ask(),r.options)
 assert.equal(a.text,'戻った');assert.equal(a.out.filter(e=>e.type==='wait').length,1)
})
test('signs of a billed Groq account stop all Groq lanes for the day',async()=>{
 for(const headers of [{...free,'x-ratelimit-limit-requests':'1000'},{}]){
  const r=rig({'groq.com':()=>say(['有料'],{headers}),'cloudflare':()=>say(['無料'])})
  assert.equal((await collect(ask(),r.options)).text,'無料')
  assert.equal(r.calls.filter(c=>c.url.includes('groq.com')).length,1)
 }
})
test('Google answers hard questions first and is kept out of errands and small talk',async()=>{
 const g={...env,GEMINI_API_KEY:'k',GEMINI_FREE_ONLY:'true'}, all=()=>rig({'gemini':()=>say(['深'],{headers:{}}),'groq':()=>say(['軽'])},{env:g})
 let r=all()
 assert.deepEqual((await collect(ask(),r.options)).lanes,['google/gemini-4-hydrogen'])
 assert.equal(r.calls[0].body.reasoning_effort,'high')
 assert.deepEqual((await collect(ask('こんにちは'),all().options)).lanes,['groq/gpt-oss-20b'])
 assert.deepEqual((await collect({...ask(),route:'swift'},all().options)).lanes,['groq/gpt-oss-120b'])
 assert.ok(lanes({...g,GEMINI_FREE_ONLY:''}).every(l=>l.provider!=='google'))
 assert.ok(lanes({...g,RELAY_INFERENCE_ENABLED:''}).every(l=>l.provider!=='google'))
})
test('a day of Google used up rests that model only, for longer than a busy minute',async()=>{
 let now=1e12
 const g={...env,GEMINI_API_KEY:'k',GEMINI_FREE_ONLY:'true'}
 const r=rig({'hydrogen':()=>new Response('[{"error":{"details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}}]',{status:429}),'3.8-flash':()=>say(['次'],{headers:{}})},{env:g,clock:()=>now})
 assert.deepEqual((await collect(ask(),r.options)).lanes,['google/gemini-4-hydrogen','google/gemini-3.8-flash'])
 now+=10*60000
 assert.deepEqual((await collect(ask(),r.options)).lanes,['google/gemini-3.8-flash'])
 now+=60*60000
 assert.equal((await collect(ask(),r.options)).lanes[0],'google/gemini-4-hydrogen')
})
test('OpenRouter is skipped unless its key can spend nothing',async()=>{
 const only={...open,GROQ_API_KEY:'',CLOUDFLARE_AI_TOKEN:''}
 const r=rig({key:()=>Response.json({data:{limit:5,usage:0,limit_remaining:5}}),'8083':()=>say(['自前'])},{env:only})
 assert.equal((await collect(ask(),r.options)).text,'自前')
 assert.ok(r.calls.every(c=>!c.url.includes('openrouter')))
 const ok=rig({'openrouter':()=>say(['無料'])},{env:only})
 await collect(ask(),ok.options)
 assert.deepEqual(ok.calls[0].body.provider,{max_price:{prompt:0,completion:0,request:0,image:0,audio:0},data_collection:'deny'})
})
test('a stronger free model on OpenRouter goes first; once withdrawn its successor answers and it is left alone for the day',async()=>{
 let now=1e12
 const r=rig({'glm':()=>no(404),'intellect':()=>say(['次'])},{env:open,clock:()=>now})
 assert.deepEqual((await collect(ask(),r.options)).lanes,['openrouter/glm-5.3','openrouter/intellect-4'])
 for(const {body} of r.calls){assert.equal(body.provider.max_price.completion,0);assert.equal(body.provider.data_collection,'deny')}
 const sent=r.calls[0].body
 assert.equal(sent.model,'z-ai/glm-5.3:free');assert.equal(sent.provider.max_price.completion,0);assert.equal(sent.provider.data_collection,'deny')
 now+=3600000
 assert.deepEqual((await collect(ask(),r.options)).lanes,['openrouter/intellect-4'])
})
test('CPU-only and secret-bearing chats never leave',async()=>{
 const r=rig({'8083':()=>say(['内側']),'groq':()=>say(['外'])})
 await collect({...ask(),route:'cpu'},r.options)
 await collect(ask('これを直して gsk_'+'a1'.repeat(20)),r.options)
 assert.equal(r.calls.length,2);assert.ok(r.calls.every(c=>c.url.startsWith('http://127.0.0.1')))
 await assert.rejects(collect(ask('-----BEGIN PRIVATE KEY-----'),{...r.options,env:{...env,RELAY_GSQ_URL:''}}),/secret_detected/)
})
test('emergency stop removes every outside lane',()=>{
 assert.ok(lanes({...open,RELAY_INFERENCE_ENABLED:'false',GEMINI_API_KEY:'k',GEMINI_FREE_ONLY:'true'}).every(l=>!l.external))
 assert.ok(lanes({...env,GROQ_FREE_ONLY:'',CLOUDFLARE_FREE_ONLY:''}).every(l=>!['groq','cloudflare'].includes(l.provider)))
})
test('callers cannot choose models, roles or extra fields',async()=>{
 const r=rig({})
 for(const bad of [{...ask(),model:'paid'},{messages:[{role:'system',content:'x'}]},{messages:[]},{...ask(),route:'groq'},{messages:[{role:'user',content:'x'.repeat(32001)}]}])
  await assert.rejects(collect(bad,r.options),/invalid_input/)
 assert.equal(r.calls.length,0)
})
test('closing the page stops the upstream call and tries no other lane',async()=>{
 const stop=new AbortController(), r=rig({'qwen':()=>say(['途中'],{hang:true})},{signal:stop.signal})
 for await(const e of chat(ask(),r.options))if(e.type==='text')stop.abort()
 assert.equal(r.calls.length,1)
})
test('trimming keeps the newest turns and starts with the user',()=>{
 const m=Array.from({length:9},(_,i)=>({role:i%2?'assistant':'user',content:'あ'.repeat(300)}))
 const f=fit(m,1300)
 assert.equal(f.dropped,true);assert.equal(f.messages[0].role,'user');assert.equal(f.messages.at(-1),m.at(-1))
 assert.equal(fit([{role:'user',content:'あ'.repeat(5000)}],1300),null)
})
test('small helpers',()=>{
 assert.equal(seconds('2m59.56s'),179.56);assert.equal(seconds('7'),7);assert.equal(seconds('500ms'),.5);assert.equal(seconds(null),0)
 assert.equal(seam('3. 実行：','実行：返す').text,'返す');assert.equal(seam('100','00円').text,'00円')
})
test('session cookie: valid, tampered, expired, cross-site, rotated',()=>{
 const now=Date.now(), cookie=issue(env,now).split(';')[0], h={cookie,host:'relay.test'}
 const post=x=>({method:'POST',headers:{...h,...x}})
 assert.match(issue(env,now),/HttpOnly; Secure; SameSite=Strict/)
 assert.ok(authorized(post({'sec-fetch-site':'same-origin',origin:'https://relay.test'}),env,now))
 assert.ok(!authorized(post({'sec-fetch-site':'cross-site',origin:'https://evil.test'}),env,now))
 assert.ok(!authorized(post({}),env,now))
 assert.ok(!authorized({method:'GET',headers:{...h,cookie:cookie.slice(0,-1)+(cookie.endsWith('A')?'B':'A')}},env,now))
 assert.ok(!authorized({method:'GET',headers:h},env,now+31*86400000))
 assert.ok(!authorized({method:'GET',headers:h},{...env,RELAY_INFERENCE_TOKEN:'u'.repeat(40)},now))
 assert.ok(!authorized({method:'GET',headers:h},{...env,VERCEL:'1',VERCEL_ENV:'preview'},now))
})
