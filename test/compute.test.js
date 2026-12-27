'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process'),{readFileSync}=require('node:fs'),{join}=require('node:path'),{deflateRawSync}=require('node:zlib')
const {build,plan,check,start,status,stop,SIZES}=require('../lib/compute')
const {Health}=require('../lib/chat-router')
const {issue}=require('../lib/session')
const root=join(__dirname,'..'),env={RELAY_GITHUB_TOKEN:'tok'}
const python=(file,args,input,e={})=>spawnSync('python3',[join(root,file),...args],{encoding:'utf8',input,env:{PATH:process.env.PATH,...e}})
const skip=python('fabric/engine.py',['--help']).status===0?false:'python3 required'
const quick=(headers,body,e)=>JSON.parse(python('api/quick.py',[],JSON.stringify({headers,body:JSON.stringify(body)}),e).stdout)

const items=[{name:'広告',cost:1.5,value:3},{name:'動画',cost:2,value:4}]
test('a request becomes whole numbers; names stay out of what is sent',()=>{
 const c=build({job:'select',items,budget:3,cost_unit:'万円',value_unit:'点',conflicts:[['広告','動画']]})
 assert.deepEqual(c.params,{mode:'select',cost:[15,20],value:[3,4],budget:30,conflicts:[[0,1]]})
 assert.equal(c.view.cost_scale,10)
 assert.ok(!check('optimize',c.params).includes('広告'))
})
test('missing numbers are asked for or shown as assumed, never invented by the model',()=>{
 assert.equal(build({job:'none'}),null)
 assert.ok(build({job:'select',items}).ask);assert.ok(build({job:'assign',items}).ask);assert.ok(build({job:'simulate',years:10}).ask)
 const c=build({job:'simulate',monthly:30000,years:null,mean:null,vol:null,start:null,target:null})
 assert.deepEqual(c.view.assumed,['years','mean','vol']);assert.equal(c.params.mean,5)
})
test('odd model output is refused',()=>{
 for(const x of [null,[],{},{job:'rm'},{job:'select',items:[{name:'a',cost:-1,value:1}],budget:1},{job:'select',items:[{name:'a',cost:'5',value:1}],budget:1},
  {job:'assign',items:Array(61).fill({name:'a',cost:1}),people:2},{job:'assign',items,people:2,conflicts:[['広告','なし']]},{job:'simulate',monthly:1,mean:900}])
  assert.throws(()=>build(x),e=>e.status===400)
})
test('only registered jobs with plain numbers may run',()=>{
 for(const [j,p] of [['polygon',{}],['../x',{}],['__proto__',{}],['optimize',{mode:'x'}],['simulate',{years:'$(id)'}],['simulate',{'a b':1}],['simulate',[]],['simulate',{years:1e-9}]])
  assert.throws(()=>check(j,p),e=>e.status===400)
})
test('the plan is read through the free lanes, fenced JSON included',async()=>{
 let sent
 const fetcher=async(u,o)=>{sent=JSON.parse(o.body);return new Response('data: '+JSON.stringify({choices:[{delta:{content:'```json\n{"job":"simulate","monthly":50000,"years":10}\n```'},finish_reason:'stop'}]})+'\n\n')}
 const cpu={RELAY_GSQ_URL:'http://127.0.0.1:8083',RELAY_GSQ_TOKEN:'x'.repeat(32),RELAY_GSQ_FREE_ONLY:'true'}
 const c=await plan({text:'月5万なら？',route:'cpu',previous:'{"job":"simulate","monthly":30000}'},{env:cpu,fetcher,health:new Health()})
 assert.equal(c.params.monthly,50000);assert.match(sent.messages.at(-1).content,/30000/)
})

function zip(name,text){
 const body=deflateRawSync(Buffer.from(text)),n=Buffer.from(name),local=Buffer.alloc(30),dir=Buffer.alloc(46),end=Buffer.alloc(22)
 local.writeUInt32LE(0x04034b50);local.writeUInt16LE(n.length,26)
 dir.writeUInt32LE(0x02014b50);dir.writeUInt16LE(8,10);dir.writeUInt32LE(body.length,20);dir.writeUInt16LE(n.length,28)
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,10);end.writeUInt32LE(30+n.length+body.length,16)
 return Buffer.concat([local,n,body,dir,n,end])
}
const ID='0123456789abcdef'
function hub({run={},jobs=[],report={ok:true},refuse}={}){
 const calls=[]
 return {calls,fetcher:async(url,o)=>{
  calls.push({url,...o})
  if(refuse)return new Response('secret detail',{status:refuse})
  if(url.includes('/runs?'))return Response.json({workflow_runs:run?[{id:7,display_title:'RELAY '+ID,head_branch:'master',status:'completed',conclusion:'success',html_url:'https://github.com/x',...run}]:[]})
  if(url.includes('/jobs'))return Response.json({jobs})
  if(url.includes('/artifacts?'))return Response.json({artifacts:[{id:9,name:'report',expired:false,size_in_bytes:100}]})
  if(url.endsWith('/zip'))return new Response(zip('report.json',JSON.stringify(report)))
  return new Response(null,{status:204})
 }}
}
test('a run is sent once, with fixed size and place',async()=>{
 const h=hub(), {request}=await start({job:'simulate',params:{monthly:1}},{env,...h})
 const sent=JSON.parse(h.calls.at(-1).body)
 assert.match(request,/^[a-f0-9]{16}$/)
 assert.equal(h.calls.at(-1).headers['Content-Type'],'application/json')
 assert.deepEqual(sent,{ref:'master',inputs:{job:'fabric/jobs/simulate.py',size:String(SIZES.simulate.wide),shards:'18',minutes:'30',params:'{"monthly":1}',request}})
 await assert.rejects(start({job:'simulate',params:{}},{env,...hub({run:{status:'in_progress'}})}),/busy/)
 await assert.rejects(start({job:'simulate',params:{}},{env:{},...hub()}),/no_fabric/)
 await assert.rejects(start({job:'simulate',params:{}},{env,...hub({refuse:403})}),e=>e.message==='github_refused'&&!/secret/.test(e.stack))
})
test('progress, results and failures are told apart',async()=>{
 const at=o=>status(ID,{env,...hub(o)})
 assert.deepEqual(await at({run:null}),{state:'starting'})
 const shard=(status,conclusion)=>({name:'shard (0)',status,conclusion})
 const r=await at({run:{status:'in_progress'},jobs:[shard('completed','success'),shard('in_progress')]})
 assert.deepEqual([r.state,r.step,r.done,r.total],['running','computing',1,2])
 assert.equal((await at({report:{ok:true,size:3}})).report.size,3)
 assert.equal((await at({report:{ok:false}})).why,'check')
 assert.equal((await at({run:{conclusion:'failure'},jobs:[{name:'merge',conclusion:'failure'}]})).why,'check')
 assert.equal((await at({run:{conclusion:'cancelled'}})).state,'stopped')
 assert.equal((await at({run:{head_branch:'other'}})).state,'starting')
 await assert.rejects(status('../x',{env,...hub()}),/invalid_input/)
 const h=hub({run:{status:'in_progress'}});await stop(ID,{env,...h});assert.match(h.calls.at(-1).url,/runs\/7\/cancel$/)
})
test('the quick lane follows the same sign-in rules',{skip},()=>{
 const key='k'.repeat(40),e={RELAY_INFERENCE_TOKEN:key},body={job:'simulate',params:{monthly:30000,years:1}}
 const h={cookie:issue(e).split(';')[0],host:'relay.test',origin:'https://relay.test','sec-fetch-site':'same-origin'}
 const code=(x,v=e,b=body)=>quick(x,b,v)[0]
 assert.equal(code(h),200)
 assert.equal(code({authorization:'Bearer '+key}),200)
 for(const x of [{},{...h,'sec-fetch-site':'cross-site'},{...h,origin:'https://evil.test'},{...h,cookie:h.cookie.slice(0,-3)+'AAA'},{...h,cookie:issue(e,Date.now()-31*864e5).split(';')[0]},{authorization:'Bearer x'}])assert.equal(code(x),403)
 assert.equal(code(h,{...e,VERCEL:'1',VERCEL_ENV:'preview'}),403)
 assert.equal(code(h,{}),403)
 for(const b of [{job:'../../engine',params:{}},{job:'polygon',params:{}},{job:'simulate',params:{years:'x'}},{job:'simulate',params:[]},{}])assert.equal(code(h,e,b),400)
})

const html=readFileSync(join(root,'public/chat.html'),'utf8')
const {cardText,resultText}=require('node:vm').runInNewContext(html.split('// Compute text.')[1].split('\n').slice(1).join('\n').split('// End compute text')[0]+'\n;({cardText,resultText})')
test('from request to words, through the real job',{skip},()=>{
 const key='k'.repeat(40),ask=c=>quick({authorization:'Bearer '+key},{job:c.job,params:c.params},{RELAY_INFERENCE_TOKEN:key})[1].report
 let c=build({job:'select',items,budget:3,cost_unit:'万円',value_unit:'点'})
 assert.match(cardText(c),/広告：1.5万円/)
 let text=resultText(c,ask(c))
 assert.match(text,/価値の合計 4点/);assert.match(text,/- 動画/);assert.match(text,/ないことを確認/);assert.doesNotMatch(text,/- 広告/)
 c=build({job:'assign',items,people:1,conflicts:[['広告','動画']]})
 assert.match(resultText(c,ask(c)),/全部守れる分け方はありません/)
 c=build({job:'assign',items,people:2,cost_unit:'時間'})
 assert.match(resultText(c,ask(c)),/一番多い人で 2時間/)
 c=build({job:'simulate',monthly:30000,years:10,target:4e6})
 assert.match(cardText(c),/年利：5%（仮の値）/)
 assert.match(resultText(c,ask(c)),/払い込む額は 360万円[\s\S]*届く確率[\s\S]*10,000通り/)
})
