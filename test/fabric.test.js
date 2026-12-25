const test=require('node:test'),assert=require('node:assert/strict')
const {createHash}=require('node:crypto'),{spawnSync}=require('node:child_process')
const {readFileSync,readdirSync,writeFileSync,rmSync,mkdtempSync}=require('node:fs'),{join}=require('node:path'),{tmpdir}=require('node:os')
const root=join(__dirname,'..'),job=join(root,'fabric/jobs/polygon.py')
const ready=['python3','cc'].every(x=>spawnSync(x,['--version']).status===0)
const skip=ready?false:'python3 and cc required'
const fabric=(...a)=>spawnSync('python3',['-I',join(root,'fabric/engine.py'),...a],{encoding:'utf8'})
const args=(action,out,...more)=>[action,job,'--size','10','--shards','3','--out',out,...more]
function shards(t){
 const out=mkdtempSync(join(tmpdir(),'relay-'));t.after(()=>rmSync(out,{recursive:true,force:true}))
 for(const i of [0,1,2]){const r=fabric(...args('run',out,'--shard',String(i)));assert.equal(r.status,0,r.stderr)}
 return out
}
const change=(out,i,edit)=>{const f=join(out,`shard-${i}.json`),d=JSON.parse(readFileSync(f));edit(d);writeFileSync(f,JSON.stringify(d))}

test('three machines give the known answer',{skip},t=>{
 const r=fabric(...args('merge',shards(t)));assert.equal(r.status,0,r.stderr)
 const d=JSON.parse(r.stdout)
 assert.equal(d.ok,true);assert.equal(d.answer.dissections,20792);assert.equal(d.shards,3);assert.equal(d.audited,8)
})
test('a missing, foreign, damaged or incomplete shard is refused',{skip},t=>{
 const out=shards(t),file=join(out,'shard-1.json'),good=readFileSync(file)
 const refused=why=>{const r=fabric(...args('merge',out));assert.notEqual(r.status,0);assert.match(r.stderr,why);writeFileSync(file,good)}
 rmSync(file);refused(/missing shards: \[1\]/)
 change(out,1,d=>{d.digest='0'.repeat(64)});refused(/different plan/)
 change(out,1,d=>{Object.values(d.results)[0]['0']=9});refused(/damaged/)
 change(out,1,d=>{d.shard=0});refused(/repeated|wrong units/)
})
test('a wrong value with a valid hash still fails the known answer',{skip},t=>{
 const out=shards(t)
 // Rewrites the hash too, in Python so that both sides use one JSON encoding.
 const r=spawnSync('python3',['-c',`
import sys,json,hashlib
f=sys.argv[1];d=json.load(open(f));u=next(iter(d["results"]));k=next(iter(d["results"][u]));d["results"][u][k]+=1
c=lambda v:json.dumps(v,sort_keys=True,separators=(",",":")).encode()
d["results_sha256"]=hashlib.sha256(c(d["results"])).hexdigest();open(f,"wb").write(c(d))`,join(out,'shard-1.json')])
 assert.equal(r.status,0);assert.notEqual(fabric(...args('merge',out)).status,0)
})
test('shard count is bounded',{skip},()=>{for(const n of ['0','21'])assert.notEqual(fabric('plan',job,'--size','10','--shards',n).status,0)})

test('CSP allows exactly the scripts that ship',()=>{
 const csp=JSON.parse(readFileSync(join(root,'vercel.json'))).headers[0].headers.find(x=>x.key==='Content-Security-Policy').value
 const allowed=csp.match(/script-src ([^;]*)/)[1].split(' ').sort()
 const shipped=readdirSync(join(root,'public')).filter(f=>f.endsWith('.html')).flatMap(f=>{
  const html=readFileSync(join(root,'public',f),'utf8')
  assert.equal(/<[^>]+\son[a-z]+\s*=/i.test(html.replace(/<script>[\s\S]*?<\/script>/g,'')),false,'inline handler in '+f)
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>"'sha256-"+createHash('sha256').update(m[1]).digest('base64')+"'")
 })
 assert.deepEqual(allowed,[...new Set(shipped)].sort(),'after editing a page script, put the new hash in vercel.json')
})
test('every action is pinned to a full commit',()=>{
 const dir=join(root,'.github/workflows')
 for(const f of readdirSync(dir))for(const [,ref] of readFileSync(join(dir,f),'utf8').matchAll(/^\s*(?:- )?uses:\s*(\S+)/gm))assert.match(ref,/@[a-f0-9]{40}$/,f+': '+ref)
})
test('a killed worker process is an error, not an endless wait',{skip},t=>{
 const dir=mkdtempSync(join(tmpdir(),'relay-'));t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const bad=join(dir,'bad.py')
 writeFileSync(bad,'import os\ndef units(n): return [{"id":str(i),"cost":1} for i in range(n)]\ndef run(u,n,w): os.kill(os.getpid(),9)\ndef merge(r,n): return {"ok":True}\n')
 const r=spawnSync('python3',['-I',join(root,'fabric/engine.py'),'run',bad,'--size','4','--shards','1','--shard','0','--out',join(dir,'out')],{encoding:'utf8',timeout:30000})
 assert.equal(r.error,undefined);assert.equal(r.signal,null);assert.notEqual(r.status,0)
})
