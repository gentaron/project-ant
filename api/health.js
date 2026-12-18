const targets = [
 ['GitHub Actions','https://www.githubstatus.com/api/v2/components.json','Actions'],
 ['CircleCI','https://circleci.com/api/v2/me','API'],
 ['InstaBox','https://instabox.sh/','Web'],
 ['IQM Resonance','https://resonance.iqm.tech/api/v1/calibration-sets/garnet/default/dynamic-quantum-architecture','Garnet'],
 ['Quantum Inspire','https://www.quantum-inspire.com/','Web'],
 ['Quandela','https://cloud.quandela.com/','Web'],
]
async function probe([name,url,type]){
 const start=Date.now()
 const circle=name==='CircleCI', iqm=name==='IQM Resonance'
 const key=circle?process.env.CIRCLE_TOKEN:iqm?process.env.IQM_TOKEN:null
 const headers={'User-Agent':'RELAY-service-monitor/3'}
 if(key)headers[circle?'Circle-Token':'Authorization']=circle?key:'Bearer '+key
 try {
  const r=await fetch(url,{signal:AbortSignal.timeout(6500),headers,redirect:circle||iqm?'error':'follow'})
  let state=[401,403].includes(r.status)?'AUTH':r.ok?'HTTP OK':'FAULT'
  if(circle||iqm){
   if(!key)state='NO KEY'
   else if(r.ok){
    const data=await r.json()
    const ok=circle?typeof data.id==='string'&&data.id.length>0:
      typeof data.calibration_set_id==='string'&&Array.isArray(data.qubits)&&data.qubits.length>0
    state=ok?'VERIFIED':'INVALID'
   }
   if(!r.bodyUsed)await r.body?.cancel()
  }else if(type==='Actions' && r.ok){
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
if(require.main===module)fetch('https://relay-compute-gtn.vercel.app/api/health',{signal:AbortSignal.timeout(18000)}).then(r=>r.json()).then(({time,rows})=>{
 if(!Number.isFinite(time)||Math.abs(Date.now()-time)>120000||!targets.every(([name])=>rows.some(x=>x.name===name)))throw Error('stale or incomplete monitor')
 console.table(rows)
 if(rows.some(x=>!['NORMAL','HTTP OK','VERIFIED'].includes(x.state)))process.exitCode=1
})
