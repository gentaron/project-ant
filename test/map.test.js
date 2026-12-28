'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {readFileSync,existsSync}=require('node:fs'),{join}=require('node:path')
const root=join(__dirname,'..'), html=readFileSync(join(root,'public/map.html'),'utf8')
const {ALL,INSIDE}=require('node:vm').runInNewContext(html.split('<script>')[1].split('// End map data')[0]+'\n;({ALL,INSIDE})')
const ids=m=>[...m.floors].flatMap(f=>[...f[2]].map(n=>n[0]))
test('every line on the map joins two things that are on it',()=>{
 for(const m of [ALL,INSIDE]){
  const list=ids(m);assert.equal(new Set(list).size,list.length)
  for(const [a,b,kind,what] of m.links){assert.ok(list.includes(a),a);assert.ok(list.includes(b),b);assert.ok(['run','plan','past'].includes(kind));assert.ok(what)}
 }
 for(const x of ALL.hub[1])assert.ok(ids(ALL).includes(x),x)
})
test('the map names only repositories already public in the inventory',()=>{
 const page=readFileSync(join(root,'public/index.html'),'utf8')
 const open=JSON.parse(/const inventory=(\[.*?\])/.exec(page)[1]).filter(r=>r.visibility==='public').map(r=>r.repo.split('/')[1])
 assert.deepEqual(ids(ALL).filter(x=>!open.includes(x)),[])
})
test('the inside view points at files that exist, and misses no page, endpoint or library',()=>{
 const files=ids(INSIDE).filter(x=>x.includes('/'))
 for(const f of files)assert.ok(existsSync(join(root,f)),f)
 for(const d of ['public','api','lib'])for(const f of require('node:fs').readdirSync(join(root,d)))if(/\.(js|py|html)$/.test(f))assert.ok(files.includes(d+'/'+f),d+'/'+f)
})
