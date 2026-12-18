const targets = [
 ['GitHub Actions','https://www.githubstatus.com/api/v2/components.json','Actions'],
 ['CircleCI','https://circleci.com/api/v2/me','API'],
 ['InstaBox','https://instabox.sh/','Web'],
 ['IQM Resonance','https://resonance.iqm.tech/','Web'],
 ['Quantum Inspire','https://www.quantum-inspire.com/','Web'],
 ['Quandela','https://cloud.quandela.com/','Web'],
 ['Ray','https://docs.ray.io/','Docs'],
 ['Covalent','https://docs.covalent.xyz/','Docs']
]
async function probe([name,url,type]){
 const start=Date.now()
 try {
  const r=await fetch(url,{signal:AbortSignal.timeout(6500),headers:{'User-Agent':'RELAY-service-monitor/2'}})
  let state=[401,403].includes(r.status)?'AUTH':r.ok?'HTTP OK':'FAULT'
  if(type==='Actions' && r.ok){
   const component=(await r.json()).components.find(x=>x.name==='Actions')
   state=component?.status==='operational'?'NORMAL':component?'DEGRADED':'UNKNOWN'
  }else await r.body?.cancel()
  return {name,url,type,state,code:r.status,ms:Date.now()-start}
 } catch {return {name,url,type,state:'UNKNOWN',ms:Date.now()-start}}
}
async function observe(){return {time:Date.now(),rows:await Promise.all(targets.map(probe))}}
module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','public, max-age=0, s-maxage=55')
 res.status(200).json(await observe())
}
if(require.main===module)observe().then(({rows})=>{
 console.table(rows)
 if(rows.some(x=>!['AUTH','NORMAL','HTTP OK'].includes(x.state)))process.exitCode=1
})
