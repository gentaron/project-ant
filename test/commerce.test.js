'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {existsSync,readFileSync}=require('node:fs'),{join}=require('node:path')
const root=join(__dirname,'..'),book=JSON.parse(readFileSync(join(root,'commerce.json'),'utf8'))
const day=x=>/^\d{4}-\d{2}-\d{2}$/.test(x??'')?Date.parse(x):NaN
const cleared=(c,now)=>c.status==='cleared'&&!!c.reviewer?.trim()&&c.evidence.some(x=>x.trim())&&day(c.reviewedAt)<=now&&day(c.expiresAt)+864e5>now
// Why this product may not be sold. An empty list is the only thing that allows it.
function blockers(p,excluded,now){
 const out=Object.entries(p.checks).filter(([,c])=>!cleared(c,now)).map(([k])=>k)
 if(!Object.keys(p.checks).length)out.push('no_checks')
 if(!p.executor||/github|actions|fabric\.yml/i.test(p.executor))out.push('executor')
 if(excluded.some(x=>x.job===p.job))out.push('excluded_job')
 return out
}
const now=Date.parse('2026-12-29'),ok={status:'cleared',reviewer:'owner',reviewedAt:'2026-12-01',expiresAt:'2027-06-01',evidence:['c-1'],note:''}
const good={id:'x',job:'fabric/jobs/optimize.py',executor:'dedicated-worker',status:'released',checks:{a:ok}}

test('a product is sellable only with complete, current evidence and its own worker',()=>{
 assert.deepEqual(blockers(good,book.excluded,now),[])
 for(const patch of [{status:'unverified'},{reviewer:null},{evidence:[]},{expiresAt:null},{expiresAt:'2026-12-28'},{reviewedAt:'2027-01-01'}])
  assert.deepEqual(blockers({...good,checks:{a:{...ok,...patch}}},book.excluded,now),['a'])
 assert.deepEqual(blockers({...good,checks:{}},book.excluded,now),['no_checks'])
})
test('GitHub Actions can never be the machine behind a sale',()=>{
 for(const executor of [null,'github-actions','.github/workflows/fabric.yml'])assert.deepEqual(blockers({...good,executor},book.excluded,now),['executor'])
})
test('money projections are never for sale',()=>{
 assert.deepEqual(blockers({...good,job:'fabric/jobs/simulate.py'},book.excluded,now),['excluded_job'])
})
test('nothing in the book is released while anything is missing',()=>{
 for(const p of book.products){
  assert.ok(existsSync(join(root,p.job)),p.job)
  if(p.status!=='blocked')assert.deepEqual(blockers(p,book.excluded,Date.now()),[],p.id)
 }
})
