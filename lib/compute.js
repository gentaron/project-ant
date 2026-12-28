'use strict'
// From a sentence to a checked calculation. The model only reads the request into numbers;
// this file decides what may run, and the job itself checks its own answer.
const {randomBytes}=require('node:crypto'), {inflateRawSync}=require('node:zlib')
const {chat,ChatStop}=require('./chat-router')
const REPO='gentaron/project-ant', FLOW='fabric.yml', GH='https://api.github.com/repos/'+REPO+'/actions'
const FILES={optimize:'fabric/jobs/optimize.py',simulate:'fabric/jobs/simulate.py'}
// quick runs in this server in a few seconds; wide goes to 18 machines.
const SIZES={optimize:{quick:1,wide:3000},simulate:{quick:10,wide:1000}}
const MAX_ITEMS=60, MAX_NUMBER=1e12

const PROMPT=`次の依頼を計算の入力に直し、JSONを1つだけ返す。説明やコードの囲みは書かない。計算はしない。
種類:
1. 予算や容量の中で、価値の合計が最大になる組合せを選ぶ
{"job":"select","items":[{"name":"A","value":10,"cost":3}],"budget":20,"cost_unit":"円","value_unit":"点","conflicts":[["A","B"]]}
2. 仕事や物を何人か（何台か）に分け、一番多い人の負担を最小にする
{"job":"assign","items":[{"name":"A","cost":30}],"people":3,"cost_unit":"分","conflicts":[["A","B"]]}
3. 積立や投資の将来を試算する。start=最初の額(円)、monthly=毎月の額(円)、years=年数、mean=年利(%)、vol=値動きの大きさ(年率%)、target=目標額(円)
{"job":"simulate","start":null,"monthly":null,"years":null,"mean":null,"vol":null,"target":null}
4. 1〜3のどれかだが、必要な数字が足りない
{"job":"ask","question":"足りないものを聞く短い質問"}
5. どれでもない（会話、説明、調べもの、文章、ほかの計算）
{"job":"none"}
きまり: conflicts は一緒にできない組だけ。無ければ []。「3万円」は 30000 のように数にする。書かれていない数字は作らず、3 では null、1 と 2 では ask にする。`

const bad=why=>{throw new ChatStop(why||'invalid_input',400)}
const amount=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=MAX_NUMBER
const word=(x,max=60)=>typeof x==='string'?x.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max):''

// Whole numbers only reach the job: 1.5 and 2 become 15 and 20 with scale 10.
function whole(list){
 for(const scale of [1,10,100,1000]){
  const out=list.map(x=>Math.round(x*scale))
  if(out.every((x,i)=>Math.abs(x/scale-list[i])<1e-9*Math.max(1,list[i]))){
   if(out.some(x=>x>MAX_NUMBER))break
   return {scale,out}
  }
 }
 bad('unsuitable_numbers')
}

const DEFAULTS={start:0,monthly:0,years:20,mean:5,vol:15,target:0}
const LIMITS={start:[0,1e12],monthly:[0,1e10],years:[1,60],mean:[-20,30],vol:[0,100],target:[0,1e13]}

// Model output is a suggestion: every field is checked, and missing ones are filled here, visibly.
function build(x){
 if(!x||typeof x!=='object'||Array.isArray(x))bad('not_understood')
 if(x.job==='none')return null
 if(x.job==='ask')return {ask:word(x.question,300)||'計算に必要な数字を教えてください。'}
 if(x.job==='simulate'){
  const params={},assumed=[]
  for(const k of Object.keys(DEFAULTS)){
   const v=x[k]
   if(v===null||v===undefined){
    params[k]=DEFAULTS[k]
    if(['years','mean','vol'].includes(k))assumed.push(k)
    continue
   }
   if(typeof v!=='number'||!Number.isFinite(v)||v<LIMITS[k][0]||v>LIMITS[k][1])bad('unsuitable_numbers')
   params[k]=k==='years'?Math.max(1,Math.round(v)):v
  }
  if(!params.start&&!params.monthly)return {ask:'最初に入れる金額か、毎月の積立額を教えてください。'}
  return {job:'simulate',params,view:{assumed}}
 }
 if(x.job!=='select'&&x.job!=='assign')bad('not_understood')
 const select=x.job==='select', items=x.items
 if(!Array.isArray(items)||!items.length)return {ask:select?'候補ごとの費用と価値、それから予算を教えてください。':'仕事ごとの時間と、分ける人数を教えてください。'}
 if(items.length>MAX_ITEMS)bad('too_many_items')
 if(items.some(i=>!i||!amount(i.cost)||select&&!amount(i.value)))bad('unsuitable_numbers')
 const names=items.map((i,n)=>word(String(i.name??''))||'項目'+(n+1))
 const conflicts=[]
 for(const pair of Array.isArray(x.conflicts)?x.conflicts:[]){
  const at=Array.isArray(pair)&&pair.length===2?pair.map(n=>names.indexOf(word(String(n)))):[-1]
  // A rule that cannot be applied must not vanish quietly.
  if(at.includes(-1)||at[0]===at[1])bad('unclear_conflict')
  conflicts.push(at)
 }
 const view={names,cost_unit:word(x.cost_unit,8),value_unit:word(x.value_unit,8)}
 if(select){
  if(!amount(x.budget))return {ask:'予算（上限）を教えてください。'}
  const cost=whole([...items.map(i=>i.cost),x.budget]), value=whole(items.map(i=>i.value))
  return {job:'optimize',params:{mode:'select',cost:cost.out.slice(0,-1),value:value.out,budget:cost.out.at(-1),conflicts},
   view:{...view,cost_scale:cost.scale,value_scale:value.scale}}
 }
 if(!Number.isInteger(x.people)||x.people<1||x.people>9)return {ask:'何人（何台）に分けますか？1〜9で教えてください。'}
 const cost=whole(items.map(i=>i.cost))
 return {job:'optimize',params:{mode:'assign',cost:cost.out,people:x.people,conflicts},view:{...view,cost_scale:cost.scale}}
}

function parse(text){
 const from=text.indexOf('{'), to=text.lastIndexOf('}')
 try{return JSON.parse(text.slice(from,to+1))}catch{bad('not_understood')}
}

async function plan({text,route='auto',previous},options){
 if(typeof text!=='string'||!text.trim()||text.length>8000||!['auto','cpu'].includes(route))bad()
 if(previous!==undefined&&(typeof previous!=='string'||previous.length>8000))bad()
 const content=PROMPT+(previous?'\n\n直前の計算の入力（「月5万なら？」のような言い直しなら、これを直して返す）:\n'+previous:'')+'\n\n依頼:\n'+text
 let out=''
 for await(const e of chat({messages:[{role:'user',content}],route:route==='auto'?'swift':route},options)){
  if(e.type==='text')out+=e.text
  if(e.type==='reset')out=''
 }
 const spec=parse(out), card=build(spec)
 return card&&(card.ask?card:{...card,spec:JSON.stringify(spec)})
}

// What a browser may ask to run. The job file checks the meaning; this keeps the shape numeric.
function check(job,params){
 if(!Object.hasOwn(FILES,job)||!params||typeof params!=='object'||Array.isArray(params))bad()
 const plain=v=>typeof v==='number'?Number.isFinite(v):Array.isArray(v)&&v.every(plain)
 for(const [k,v] of Object.entries(params))
  if(!/^[a-z]{1,12}$/.test(k)||!(k==='mode'?['select','assign'].includes(v):plain(v)))bad()
 const json=JSON.stringify(params)
 if(json.length>8000||/e/.test(json.replace(/"[a-z]+"/g,'')))bad('unsuitable_numbers')
 return json
}

function github(env,fetcher){
 const token=env.RELAY_GITHUB_TOKEN
 if(!token)throw new ChatStop('no_fabric',503)
 return async(path,o={})=>{
  let r
  try{
   r=await fetcher(path.startsWith('https://')?path:GH+path,{...o,signal:AbortSignal.timeout(15000),
    headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'RELAY',...(o.body?{'Content-Type':'application/json'}:{}),Authorization:'Bearer '+token}})
  }catch{throw new ChatStop('github_unreachable',502)}
  if(r.ok)return r
  r.body?.cancel().catch(()=>{})
  throw new ChatStop([401,403,404].includes(r.status)?'github_refused':'github_unreachable',502)
 }
}
const branch=env=>env.RELAY_COMPUTE_REF||'master'
const recent=async gh=>(await (await gh('/workflows/'+FLOW+'/runs?event=workflow_dispatch&per_page=50')).json()).workflow_runs

async function start({job,params},{env=process.env,fetcher=fetch}={}){
 const json=check(job,params), gh=github(env,fetcher)
 if((await recent(gh)).some(r=>r.status!=='completed'))throw new ChatStop('busy',409)
 const request=randomBytes(8).toString('hex')
 await gh('/workflows/'+FLOW+'/dispatches',{method:'POST',body:JSON.stringify({ref:branch(env),
  inputs:{job:FILES[job],size:String(SIZES[job].wide),shards:'18',minutes:'30',params:json,request}})})
 return {request}
}

async function find(request,gh,env){
 if(!/^[a-f0-9]{16}$/.test(request||''))bad()
 return (await recent(gh)).find(r=>r.display_title==='RELAY '+request&&r.head_branch===branch(env))
}

// One file out of a zip, by its directory at the end.
function unzip(buf,name){
 let end=buf.length-22
 while(end>=0&&buf.readUInt32LE(end)!==0x06054b50)end--
 if(end<0)throw Error('zip')
 let at=buf.readUInt32LE(end+16)
 for(let n=buf.readUInt16LE(end+10);n--;){
  if(buf.readUInt32LE(at)!==0x02014b50)throw Error('zip')
  const method=buf.readUInt16LE(at+10), size=buf.readUInt32LE(at+20), label=buf.readUInt16LE(at+28), local=buf.readUInt32LE(at+42)
  if(buf.toString('utf8',at+46,at+46+label)===name){
   const data=local+30+buf.readUInt16LE(local+26)+buf.readUInt16LE(local+28), body=buf.subarray(data,data+size)
   if(method!==0&&method!==8)throw Error('zip')
   return method?inflateRawSync(body,{maxOutputLength:2e6}):body
  }
  at+=46+label+buf.readUInt16LE(at+30)+buf.readUInt16LE(at+32)
 }
 throw Error('zip')
}

async function status(request,{env=process.env,fetcher=fetch}={}){
 const gh=github(env,fetcher), run=await find(request,gh,env)
 if(!run)return {state:'starting'}
 const url=run.html_url, {jobs}=await (await gh('/runs/'+run.id+'/jobs?per_page=100')).json()
 const shards=jobs.filter(j=>j.name.startsWith('shard')), stage=n=>jobs.find(j=>j.name===n)
 if(run.status!=='completed'){
  const done=shards.filter(j=>j.conclusion==='success').length
  const step=stage('merge')?.status==='in_progress'||stage('attest')?'checking':shards.some(j=>j.status!=='queued')?'computing':'preparing'
  return {state:'running',step,done,total:shards.length,url}
 }
 if(run.conclusion==='cancelled')return {state:'stopped',url}
 if(run.conclusion!=='success')return {state:'failed',why:stage('merge')?.conclusion==='failure'?'check':'run',url}
 const {artifacts}=await (await gh('/runs/'+run.id+'/artifacts?per_page=100')).json()
 const file=artifacts.find(a=>a.name==='report'&&!a.expired&&a.size_in_bytes<1e6)
 if(!file)return {state:'failed',why:'expired',url}
 let report
 try{report=JSON.parse(unzip(Buffer.from(await (await gh('/artifacts/'+file.id+'/zip')).arrayBuffer()),'report.json'))}
 catch(e){if(e instanceof ChatStop)throw e;return {state:'failed',why:'run',url}}
 return report.ok===true?{state:'done',report,url}:{state:'failed',why:'check',url}
}

async function stop(request,{env=process.env,fetcher=fetch}={}){
 const gh=github(env,fetcher), run=await find(request,gh,env)
 if(!run)throw new ChatStop('not_started_yet',409)
 if(run.status!=='completed')await gh('/runs/'+run.id+'/cancel',{method:'POST'})
 return {state:'stopping'}
}
module.exports={plan,build,parse,check,start,status,stop,unzip,SIZES,FILES}
