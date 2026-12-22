const {test}=require('node:test')
const assert=require('node:assert/strict')
const html=require('node:fs').readFileSync(__dirname+'/../public/index.html','utf8')
const source=html.split('// Hybrid workload compilers.')[1].split('\n').slice(1).join('\n').split('// End hybrid compilers')[0]
const {toIsing,spikeJob}=require('node:vm').runInNewContext(source+'\n;({toIsing,spikeJob})')
test('all 1024 five-column graphs, all spin assignments',()=>{
 const names=['QB1','QB2','QB3','QB4','QB5']
 const columns=Object.fromEntries(names.map(q=>[q,{passed:true}]))
 const pairs=names.flatMap((a,i)=>names.slice(i+1).map(b=>[a,b]))
 for(let m=0;m<1024;m++){
  const conflicts=pairs.filter((_,k)=>m>>k&1)
  const {offset,h,J}=toIsing({columns,conflicts})
  for(let b=0;b<32;b++){
   const x=names.map((_,i)=>b>>i&1),s=x.map(v=>2*v-1)
   const cost=-2*x.reduce((a,v)=>a+v,0)+4*conflicts.filter(([i,j])=>x[names.indexOf(i)]&&x[names.indexOf(j)]).length
   assert.equal(offset+h.reduce((a,v,i)=>a+v*s[i],0)+J.reduce((a,[i,j,v])=>a+v*s[i]*s[j],0),cost)
  }
 }
})
test('reject invalid edges and exclude failed columns',()=>{
 const columns={QB1:{passed:true},QB2:{passed:false}}
 assert.throws(()=>toIsing({columns,conflicts:[['QB1','QB3']]}))
 assert.equal(toIsing({health:{columns,conflicts:[['QB1','QB2']]}}).labels.length,1)
})
test('one workflow, unique events, no raw metadata or empty jobs',()=>{
 const rows=[1,2,3,4].map(id=>({id,workflow_id:id===2?2:1,run_started_at:'2026-01-0'+id,conclusion:id===3?'success':'failure',name:'privateName'}))
 const job=spikeJob([...rows,rows[3]])
 assert.equal(job.times.join(','),'5,25')
 assert.ok(!job.script.includes('privateName'))
 assert.throws(()=>spikeJob(rows.map(x=>({...x,conclusion:'success'}))))
})
