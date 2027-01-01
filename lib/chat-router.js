'use strict'
// One conversation over many free lanes. When a lane is full, slow, or dies mid-sentence,
// the next one carries on from the last character. No lane here can fall through to paid use.
const {workers}=require('../api/cpu')
class ChatStop extends Error{constructor(code,status=503,retry){super(code);this.status=status;this.retry=retry}}
const MIN=60000, DAY=86400000
const SYSTEM='あなたはRELAY。利用者と同じ言語で、自然に、要点から答える。分からないことは分からないと言う。どのモデルで動いているかは聞かれない限り話さない。'
const RESUME='直前のあなたの回答は途中で切れています。前置き・謝罪・繰り返しなしで、切れた文字のすぐ次から続きだけを書いてください。'

function lanes(env){
 const out=[], on=env.RELAY_INFERENCE_ENABLED==='true'
 const add=(id,label,o)=>out.push({id,label,external:true,first:10000,stall:15000,input:5000,output:2048,rank:0,extra:{},...o})
 if(on&&env.GROQ_API_KEY&&env.GROQ_FREE_ONLY==='true')
  for(const [model,extra] of [['openai/gpt-oss-120b',{reasoning_effort:'low'}],['qwen/qwen3.8-27b',{reasoning_effort:'low',reasoning_format:'parsed'}],['openai/gpt-oss-20b',{reasoning_effort:'low'}]])
   add('groq/'+model.split('/')[1],'Groq · '+model.split('/')[1],{provider:'groq',model,extra,url:'https://api.groq.com/openai/v1/chat/completions',key:env.GROQ_API_KEY,
    // Thinking is billed as output, so this lane trades input room for it inside the same 8,000 tokens a minute.
    ...(model.startsWith('qwen/')?{rank:1,input:4000,output:3500}:{})})
 if(on&&env.CLOUDFLARE_AI_TOKEN&&env.CLOUDFLARE_FREE_ONLY==='true'&&/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID||''))
  add('cloudflare/gemma-4-26b','Cloudflare · gemma-4-26b',{provider:'cloudflare',model:'@cf/google/gemma-4-26b-a4b-it',input:12000,
   url:'https://api.cloudflare.com/client/v4/accounts/'+env.CLOUDFLARE_ACCOUNT_ID+'/ai/v1/chat/completions',key:env.CLOUDFLARE_AI_TOKEN})
 if(on&&env.OPENROUTER_API_KEY)
  for(const [id,model,o] of [['openrouter/free','openrouter/free',{first:20000,input:12000}],
   ['openrouter/glm-5.3','z-ai/glm-5.3:free',{rank:2,scarce:true,first:30000,stall:30000,input:30000,output:8000,extra:{reasoning_effort:'high'}}],
   // GLM 5.3's free period ends on 2027-01-07. INTELLECT-4 takes its place; a withdrawn lane rests for a day at a time.
   ['openrouter/intellect-4','prime-intellect/intellect-4:free',{rank:2,scarce:true,first:30000,stall:30000,input:30000,output:8000}]])
   add(id,'OpenRouter · '+id.split('/')[1],{provider:'openrouter',model,...o,url:'https://openrouter.ai/api/v1/chat/completions',key:env.OPENROUTER_API_KEY,
    extra:{...o.extra,provider:{max_price:{prompt:0,completion:0,request:0,image:0,audio:0},data_collection:env.RELAY_OPENROUTER_ALLOW_LOGGING==='true'?'allow':'deny'}}})
 // The strongest free lanes, about 20 answers a day each: kept for questions that need them.
 // Google may use free-tier text to improve its products, so this is opt-in.
 if(on&&env.GEMINI_API_KEY&&env.GEMINI_FREE_ONLY==='true')
  for(const [model,rank] of [['gemini-4-hydrogen',4],['gemini-3.8-flash',3]])
   add('google/'+model,'Google · '+model,{provider:'google',model,rank,scarce:true,first:75000,stall:30000,input:30000,output:16000,extra:{reasoning_effort:'high'},
    url:'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',key:env.GEMINI_API_KEY})
 const pool=workers(env)
 for(const name of ['gsq','neutrino'])if(pool[name])
  add('cpu/'+name,'自分のCPU · '+name,{provider:'cpu/'+name,external:false,model:pool[name].model,first:60000,stall:40000,input:1300,output:600,
   url:pool[name].url+'/v1/chat/completions',key:pool[name].token})
 return out
}

// Remembered per server instance. Losing it costs one refused request, never money.
class Health{
 constructor(){this.until=new Map();this.keyChecked=0;this.recent=[]}
 rest(id,ms,now){this.until.set(id,Math.max(this.until.get(id)||0,now+ms))}
 wait(lane,now){return Math.max(0,(this.until.get(lane.id)||0)-now,(this.until.get('*'+lane.provider)||0)-now)}
 admit(now){
  this.recent=this.recent.filter(t=>now-t<MIN)
  if(this.recent.length>=30)throw new ChatStop('slow_down',429,10)
  this.recent.push(now)
 }
}

const SECRETS=/-----BEGIN [A-Z ]*PRIVATE KEY-----|\bgithub_pat_\w{30,}|\bgh[pousr]_\w{30,}|\bgsk_\w{30,}|\bsk-[\w-]{24,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[\w-]{35}|\bxox[abprs]-[\w-]{20,}|\bhf_\w{30,}/
const tokens=s=>{const ascii=(s.match(/[\x00-\x7f]/g)||[]).length;return Math.ceil(ascii/3+(s.length-ascii)*1.1)+4}

function validate(body){
 const bad=()=>{throw new ChatStop('invalid_input',400)}
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['messages','route'].includes(k)))bad()
 const {messages,route='auto'}=body
 if(!['auto','swift','cpu'].includes(route)||!Array.isArray(messages)||!messages.length||messages.length>80)bad()
 let size=0
 const clean=messages.map((m,i)=>{
  if(!m||typeof m!=='object'||m.role!==(i%2?'assistant':'user')||typeof m.content!=='string'||!m.content.trim())bad()
  size+=m.content.length
  if(m.content.length>32000||size>90000)bad()
  return {role:m.role,content:m.content}
 })
 return {messages:clean,route}
}

// Newest turns first; never cut inside a message.
function fit(messages,budget){
 const kept=[];let left=budget-tokens(SYSTEM)
 for(const m of [...messages].reverse()){
  left-=tokens(m.content)
  if(left<0)break
  kept.unshift(m)
 }
 const dropped=kept.length<messages.length
 if(kept[0]?.role==='assistant')kept.shift()
 return kept.length?{messages:kept,dropped}:null
}

// Strongest first. The sort is stable, so equals keep the order above.
const strongest=list=>[...list].sort((a,b)=>b.rank-a.rank)

// Rules only, no model call: small talk spends the small model's own daily allowance,
// and RELAY's own short errands ("swift") leave the scarce lanes for the user's questions.
function order(list,messages,route){
 const last=messages.findLast(m=>m.role==='user').content
 const light=last.length<=20&&messages.length<=4&&!/[`{}=<>?？]|設計|実装|証明|計算|分析|比較|なぜ|コード|教えて|説明|何|どう|どの|どれ|考え|作って|書いて/.test(last)
 if(!light&&route!=='swift')return strongest(list)
 const plain=[...list.filter(l=>!l.scarce),...list.filter(l=>l.scarce)]
 const small=light&&plain.find(l=>l.id==='groq/gpt-oss-20b')
 return small?[small,...plain.filter(l=>l!==small)]:plain
}

const seconds=v=>{
 if(!v)return 0
 if(/^\d+(\.\d+)?$/.test(v))return Number(v)
 let n=0
 for(const [,a,u] of v.matchAll(/([\d.]+)(ms|s|m|h|d)/g))n+=Number(a)*({ms:.001,s:1,m:60,h:3600,d:86400})[u]
 return n
}

async function* events(body){
 const reader=body.getReader(), decoder=new TextDecoder()
 let buffer=''
 try{
  while(true){
   const {done,value}=await reader.read()
   buffer+=done?decoder.decode()+'\n':decoder.decode(value,{stream:true})
   if(buffer.length>1000000)throw Error('oversized')
   const lines=buffer.split(/\r?\n/)
   buffer=lines.pop()
   for(const line of lines)if(line.startsWith('data:')){
    const data=line.slice(5).trim()
    if(data==='[DONE]')return
    if(data)yield JSON.parse(data)
   }
   if(done)return
  }
 }finally{reader.cancel().catch(()=>{})}
}

// One attempt on one lane. Yields text; returns the finish reason; throws when the lane failed.
async function* attempt(lane,messages,{fetcher,health,clock,signal}){
 const control=new AbortController()
 let timer, reject
 const broken=new Promise((_,r)=>reject=r)
 broken.catch(()=>{})
 const cut=why=>{reject(Error(why));control.abort()}
 const arm=ms=>{clearTimeout(timer);timer=setTimeout(cut,ms,'timeout')}
 const gone=()=>cut('client_gone')
 signal?.addEventListener('abort',gone,{once:true})
 if(signal?.aborted)gone()
 const wait=p=>Promise.race([p,broken])
 try{
  arm(lane.first)
  if(lane.provider==='openrouter'&&clock()-health.keyChecked>5*MIN){
   const r=await wait(fetcher('https://openrouter.ai/api/v1/key',{headers:{Authorization:'Bearer '+lane.key},redirect:'error',signal:control.signal}))
   const k=r.ok?(await wait(r.json())).data:null
   if(k?.limit!==0||k.usage!==0||k.limit_remaining!==0){health.rest('*openrouter',10*MIN,clock());throw Error('not_zero_budget')}
   health.keyChecked=clock()
  }
  const headers={'Content-Type':'application/json'}
  if(lane.key)headers.Authorization='Bearer '+lane.key
  const r=await wait(fetcher(lane.url,{method:'POST',headers,redirect:'error',signal:control.signal,
   body:JSON.stringify({model:lane.model,messages:[{role:'system',content:SYSTEM},...messages],max_tokens:lane.output,stream:true,...lane.extra})}))
  const h=k=>r.headers.get(k), now=clock()
  if(!r.ok){
   // Google says only in the body whether the minute or the whole day is used up.
   const spent=lane.provider==='google'&&r.status===429&&/PerDay/.test(await wait(r.text()).catch(()=>''))
   if(!r.bodyUsed)r.body?.cancel().catch(()=>{})
   if(spent)health.rest(lane.id,60*MIN,now)
   else if(r.status===429)health.rest(lane.id,1000*Math.min(86400,Math.max(2,seconds(h('retry-after'))||(lane.provider==='cloudflare'?600:60))),now)
   else if([401,402,403].includes(r.status))health.rest('*'+lane.provider,10*MIN,now)
   // A free model that was withdrawn, or that keeps data we refuse to give, will not be back in five minutes.
   else if(r.status===404)health.rest(lane.id,DAY,now)
   else if(r.status!==413)health.rest(lane.id,r.status>=500?20000:5*MIN,now)
   throw Error('http_'+r.status)
  }
  if(lane.provider==='groq'){
   // The free plan is 100 requests a day per model. A larger allowance means someone enabled billing.
   const cap=Number(h('x-ratelimit-limit-requests'))
   if(!(cap>0&&cap<=100)){health.rest('*groq',DAY,now);throw Error('not_free_plan')}
   // Step aside before the refusal, not after it.
   if(h('x-ratelimit-remaining-requests')==='0')health.rest(lane.id,1000*(seconds(h('x-ratelimit-reset-requests'))||600),now)
   const left=h('x-ratelimit-remaining-tokens')
   if(left!==null&&Number(left)<2500)health.rest(lane.id,1000*(seconds(h('x-ratelimit-reset-tokens'))||30),now)
  }
  const stream=events(r.body)
  let finish, total=0
  while(true){
   const {done,value}=await wait(stream.next())
   if(done)break
   arm(lane.stall)
   if(value.error)throw Error('stream_error')
   if(lane.provider==='openrouter'&&value.usage?.cost>0)health.rest('*openrouter',DAY,clock())
   const choice=value.choices?.[0], text=choice?.delta?.content
   if(typeof text==='string'&&text){
    total+=text.length
    if(total>60000)throw Error('oversized')
    yield text
   }
   if(choice?.finish_reason)finish=choice.finish_reason
  }
  // A clean ending always says why it ended. Silence is a dropped line.
  if(!finish||finish==='error')throw Error('cut_off')
  if(!total)throw Error('empty')
  return finish
 }catch(e){
  if(!signal?.aborted&&!/^(http_|not_|empty)/.test(e.message))health.rest(lane.id,20000,clock())
  throw e
 }finally{
  clearTimeout(timer)
  signal?.removeEventListener('abort',gone)
  control.abort()
 }
}

// Join a continuation to what the reader already sees.
function seam(shown,next){
 const head=shown.trimStart().slice(0,40)
 if(head.length>=20&&next.trimStart().startsWith(head))return {restart:true,text:next}
 for(let k=Math.min(shown.length,next.length);k>=2;k--){
  const lap=next.slice(0,k)
  // Two or three plain letters or digits can meet by chance ("100"+"00"); Japanese ones hardly ever do.
  if(shown.endsWith(lap)&&(k>=4||/^[^\x00-\x7f]+$/.test(lap)))return {text:next.slice(k)}
 }
 return {text:next}
}

async function* chat(input,{env=process.env,fetcher=fetch,clock=Date.now,health,signal,sleep=ms=>new Promise(r=>setTimeout(r,ms)),deadline=110000}={}){
 const {messages,route}=validate(input), begin=clock()
 let list=lanes(env)
 if(route==='cpu')list=list.filter(l=>!l.external)
 const secret=messages.some(m=>SECRETS.test(m.content))
 if(secret)list=list.filter(l=>!l.external)
 if(!list.length)throw new ChatStop(secret?'secret_detected':route==='cpu'?'no_cpu':'no_lane',secret?400:503)
 health.admit(begin)
 // The browser may send back a half answer after a dropped connection: carry on from it.
 let shown=messages.at(-1).role==='assistant'?messages.pop().content:''
 list=order(list,messages,route)
 const tried=new Set();let waited=false, switches=0, tooLong=0
 while(!signal?.aborted){
  const lane=list.find(l=>!tried.has(l.id)&&!health.wait(l,clock()))
  if(!lane){
   // Everything is resting. A short pause beats an error; a long one does not.
   const pause=Math.min(...list.map(l=>health.wait(l,clock())).filter(x=>x>0))
   if(tooLong===list.length)throw new ChatStop('too_long',413)
   if(!waited&&pause<=25000&&clock()-begin+pause<deadline){
    waited=true;tried.clear();tooLong=0
    yield {type:'wait',seconds:Math.ceil(pause/1000)}
    await sleep(pause+50)
    continue
   }
   throw new ChatStop('all_resting',503,Number.isFinite(pause)?Math.ceil(pause/1000):30)
  }
  tried.add(lane.id)
  if(clock()-begin>deadline)throw new ChatStop('all_resting',503,30)
  const history=shown?[...messages,{role:'assistant',content:shown.slice(-3000)},{role:'user',content:RESUME}]:messages
  const fitted=fit(history,lane.input)
  // The question itself must survive trimming, resumed or not.
  if(!fitted||fitted.messages.length<(shown?3:1)){tooLong++;continue}
  yield {type:'lane',id:lane.id,label:lane.label,external:lane.external,switched:switches>0,trimmed:fitted.dropped}
  switches++
  let held=shown?'':null
  const join=function*(){
   const s=seam(shown,held);held=null
   if(s.restart){shown='';yield {type:'reset'}}
   if(s.text){shown+=s.text;yield {type:'text',text:s.text}}
  }
  try{
   const run=attempt(lane,fitted.messages,{fetcher,health,clock,signal})
   let step
   while(!(step=await run.next()).done){
    if(held!==null){held+=step.value;if(held.length>=120)yield* join();continue}
    shown+=step.value
    yield {type:'text',text:step.value}
   }
   if(held!==null)yield* join()
   yield {type:'done',truncated:step.value==='length',ms:clock()-begin}
   return
  }catch(e){
   if(signal?.aborted)return
   if(held)yield* join()
  }
 }
}
module.exports={chat,lanes,strongest,Health,ChatStop,validate,fit,seam,seconds,order}
