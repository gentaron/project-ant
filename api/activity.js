// Read-only. No submissions, retries, raw logs, account identifiers or result payloads.
const gh='https://api.github.com', ci='https://circleci.com/api/v2'
async function read(url,headers={}){
 const r=await fetch(url,{headers:{'User-Agent':'RELAY-history',...headers},redirect:'error',signal:AbortSignal.timeout(4500)})
 if(!r.ok) throw Error(String(r.status))
 return r.json()
}
const valid=x=> (typeof x==='number' ? Number.isSafeInteger(x) : !isNaN(Number(x))) && Number(x)>0
function identify(repo,run,j){
 if(!j.started_at||j.conclusion==='skipped'||!valid(j.id))return
 const base=(run.path||'').split('@')[0]
 const runner=[...(j.labels||[]),j.runner_name||'']
 const host=runner.some(x=>/^instabox(?:-|$)/i.test(x))?'InstaBox':runner.includes('self-hosted')?'self-hosted':runner.some(x=>/^(ubuntu|windows|macos)-/.test(x))?'標準OSラベル':'ランナー不明'
 const tags=[],devices=[]
 for(const s of j.steps||[]){
  if(!s.started_at||s.conclusion==='skipped'||!['success','failure','cancelled','in_progress'].includes(s.conclusion||s.status))continue
  const ok=s.conclusion==='success'
  if(/^(Ray local worker|Ray audit (on two CPUs|with bounded CPU budget)|Covalent local task|Covalent paired controls)$/i.test(s.name))
   tags.push(s.name.split(' ')[0]+(ok?' 完了':' 試行・未確認'))
  if(repo==='QALEA'&&base==='.github/workflows/ascella-one.yml'&&s.name==='Measure once')
   // Public log for this exact job contains SUCCESS and counts 449+62+1.
   devices.push(ok&&run.id===50218865500&&j.id===154881248021?'Quandela Ascella · 測定完了 · 512件':'Quandela Ascella · 測定処理あり／結果未確認')
  if(!['project-ant','QALEA'].includes(repo)&&base==='.github/workflows/qalea-garnet-once.yml'&&s.name==='Single physical measurement and receipt')
   devices.push('IQM Garnet · '+(ok&&run.run_number===1&&run.run_attempt===1&&j.steps.some(t=>t.name==='Preserve private research ledger'&&t.conclusion==='success')?'測定結果受領 · 4,096 shots':'測定処理あり／結果未確認'))
 }
 return {repo,host,via:'GitHub Actions',tags,devices,job:j.name,id:j.id,run:run.id,at:j.started_at,end:j.completed_at,state:j.conclusion||j.status}
}
async function actions(repo,workflow,n,headers={}){
 const root=gh+'/repos/gentaron/'+repo+'/actions'
 const path=workflow?'/workflows/'+workflow:''
 const runs=(await read(root+path+'/runs?per_page='+n,headers)).workflow_runs
 const parts=await Promise.allSettled(runs.filter(x=>valid(x.id)).map(async run=>{
  const data=await read(root+'/runs/'+run.id+'/jobs?per_page=100',headers)
  return data.jobs.map(j=>identify(repo,run,j)).filter(Boolean)
 }))
 const missing=parts.filter(x=>x.status==='rejected')
 return {rows:parts.flatMap(x=>x.value||[]),note:missing.length?'一部未取得 '+missing.length+'件':'取得済み'}
}
async function circle(repo,owner){
 if(owner&&!process.env.CIRCLE_TOKEN)throw Error('403')
 const h=owner&&process.env.CIRCLE_TOKEN?{'Circle-Token':process.env.CIRCLE_TOKEN}:{}
 const root=ci+'/project/gh/gentaron/'+repo
 let pipelines
 try{pipelines=(await read(root+'/pipeline',h)).items.slice(0,5)}
 catch(e){
  if(!owner||e.message!=='404')throw e
  const recent=await read(ci+'/pipeline?org-slug=gh%2Fgentaron',h)
  pipelines=recent.items.filter(x=>x.project_slug?.toLowerCase()===('gh/gentaron/'+repo).toLowerCase()).slice(0,5)
  if(!pipelines.length)throw e
 }
 const parts=await Promise.allSettled(pipelines.map(async p=>{
  if(!/^[a-f0-9-]{36}$/i.test(p.id))throw Error('ID')
  const flows=(await read(ci+'/pipeline/'+p.id+'/workflow',h)).items.slice(0,4)
  return (await Promise.all(flows.map(async w=>{
   if(!/^[a-f0-9-]{36}$/i.test(w.id))throw Error('ID')
   const jobs=(await read(ci+'/workflow/'+w.id+'/job',h)).items
   return jobs.filter(j=>j.started_at&&valid(j.job_number)&&j.type!=='approval').map(j=>({
    repo,via:'CircleCI',host:'CircleCI',job:owner?j.name:'Job #'+j.job_number,id:j.job_number,
    at:j.started_at,end:j.stopped_at,state:j.status,tags:[],devices:[]}))
  }))).flat()
 }))
 return {rows:parts.flatMap(x=>x.value||[]),note:parts.some(x=>x.status==='rejected')?'一部未取得':'取得済み'}
}
async function handler(req,res){
 const auth=req.headers.authorization
 res.setHeader('Cache-Control','private, no-store')
 if(req.method!=='GET')return res.status(405).end()
 const owner=!!auth
 if(owner!==(req.query?.personal==='1'))return res.status(403).json({error:'scope'})
 const h=owner?{Authorization:auth}:{}
 const repo=owner?req.headers['x-relay-repo']:''
 if(owner&&(!/^[a-z0-9][a-z0-9_.-]{0,99}$/i.test(repo||'')||!auth.startsWith('Bearer github_pat_')))return res.status(400).json({error:'input'})
 if(owner){
  try{if(!auth.startsWith('Bearer ')||(await read(gh+'/user',h)).login!=='gentaron')throw Error()}
  catch{return res.status(403).json({error:'owner'})}
 }else res.setHeader('Cache-Control','public, max-age=0, s-maxage=890')
 const sources={
  'RELAY':actions('project-ant','watch.yml',3,h),
  'Fabric':actions('project-ant','fabric.yml',1,h),
  'QALEA':actions('QALEA','cloud.yml',3,h),
  'Quandela':actions('QALEA','ascella-one.yml',3,h),
  'CircleCI / QALEA':circle('QALEA',owner)
 }
 if(owner){
  sources['IQM']=actions(repo,'qalea-garnet-once.yml',3,h)
  sources['InstaBox / Lab']=actions(repo,'',3,h)
  sources['CircleCI / Lab']=circle(repo,true)
 }
 const rows=new Map(),status={}
 await Promise.all(Object.entries(sources).map(async ([k,p])=>{
  try{
   const out=await p
   status[k]=out.note+' · '+out.rows.length+'件'
   for(const x of out.rows)rows.set([x.via,x.repo,x.id].join('/'),x)
  }catch(e){status[k]='未取得 '+(/^\d{3}$/.test(e.message)?e.message:'通信・形式')}
 }))
 res.status(200).json({time:Date.now(),status,rows:[...rows.values()].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))})
}
module.exports=handler
module.exports.identify=identify
