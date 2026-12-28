'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {Cloud,work,blank,guard,parse,digest,site,open,grammar}=require('../lib/dots')
const {Health}=require('../lib/chat-router')
const env={RELAY_INFERENCE_ENABLED:'true',GROQ_API_KEY:'g',GROQ_FREE_ONLY:'true'}
const SHOP={url:'https://shop.example/form',title:'注文',shot:'AA',tree:'- heading "注文" [level=1, ref=e1]\n- textbox "お名前" [ref=e2]\n- textbox "パスワード" [ref=e3]\n- button "注文を確定する" [ref=e4]\n- button "次へ" [ref=e5]\n- link "店の案内" [ref=e6]\n- button "検索" [ref=e7]',
 refs:{e1:{name:'注文',role:'heading'},e2:{name:'お名前',role:'textbox'},e3:{name:'パスワード',role:'textbox'},e4:{name:'注文を確定する',role:'button'},e5:{name:'次へ',role:'button'},e6:{name:'店の案内',role:'link'},e7:{name:'検索',role:'button'}}}

// A cloud computer that only remembers what it was told, and a model that reads its lines in order.
function stage(lines,{view=SHOP,halt=()=>false,done={}}={}){
 const acts=[],prompts=[];let saved
 const cloud={extend:async()=>{},hand:async(_,q)=>{
  if(halt(acts))return {halted:true}
  if(q.state)saved=JSON.parse(JSON.stringify(q.state))
  if(q.act)acts.push(q.act)
  return {run:'r',ready:true,done,view:q.look&&view}}}
 const fetcher=async(url,o)=>{
  prompts.push(JSON.parse(o.body).messages.at(-1).content)
  const text=lines.length>1?lines.shift():lines[0]
  return new Response('data: '+JSON.stringify({choices:[{delta:{content:typeof text==='string'?text:JSON.stringify(text)},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'x-ratelimit-limit-requests':'100'}})
 }
 const play=async(state,{think,...o}={})=>{cloud.think=think;const all=[];const w=work({cloud,session:{},state,run:'r',until:Date.now()+60000,env,health:new Health(),fetcher,...o});let s;while(!(s=await w.next()).done)all.push(s.value);return {all,end:s.value}}
 return {acts,prompts,play,saved:()=>saved}
}
const job=(task,o)=>({...blank(),task,log:[{kind:'me',text:task}],...o})

test('a job reads, acts and reports',async()=>{
 const s=stage([{say:'案内を見ます',act:'click',ref:'e6'},{act:'done',text:'10時からです'}]), state=job('営業時間は？')
 await s.play(state)
 assert.deepEqual(s.acts.map(a=>[a.act,a.ref]),[['click','e6']]);assert.equal(state.status,'done');assert.equal(state.log.at(-1).text,'10時からです')
 assert.match(s.prompts[0],/営業時間は？/);assert.match(s.prompts[0],/link "店の案内" \[e6\]/);assert.equal(s.saved().status,'done')
})
test('an order waits for a yes, and the yes covers only the button that was shown',async()=>{
 const s=stage([{act:'click',ref:'e4'},{act:'done',text:'済み'}]), state=job('花を注文して')
 await s.play(state);assert.equal(state.status,'allow');assert.equal(s.acts.length,0);assert.match(open(state).question,/注文を確定する/)
 const other=stage([{act:'done',text:'別のページでした'}],{view:{...SHOP,refs:{...SHOP.refs,e4:{name:'全部削除',role:'button'}}}}), copy=structuredClone(state)
 await other.play(copy);assert.equal(other.acts.length,0)
 await s.play(state);assert.deepEqual(s.acts.map(a=>a.ref),['e4']);assert.equal(state.status,'done')
})
test('what was written into a form is not sent off without a yes',async()=>{
 const s=stage([{act:'fill',ref:'e2',text:'太郎'},{act:'click',ref:'e5'}]), state=job('申し込みの下書き')
 await s.play(state);assert.deepEqual(s.acts.map(a=>a.act),['fill']);assert.equal(state.status,'allow')
})
test('passwords are left to the user, whether the name or the page gives them away',async()=>{
 const named=stage([{act:'fill',ref:'e3',text:'x'}]), a=job('入って');await named.play(a);assert.equal(a.status,'hands');assert.equal(named.acts.length,0)
 const hidden=stage([{act:'fill',ref:'e2',text:'x'}],{done:{secret:true}}), b=job('入って');await hidden.play(b);assert.equal(b.status,'hands')
})
test('stop takes effect before the next move',async()=>{
 const s=stage([{act:'scroll'}],{halt:acts=>acts.length>=2})
 await assert.rejects(s.play(job('読んで')),/halted/);assert.equal(s.acts.length,2)
})
test('a job cannot run for ever',async()=>{
 let t=Date.now();const clock=()=>t+=2000
 const wander=stage([{act:'scroll'}]), a=job('さがして');await wander.play(a,{clock,until:Infinity});assert.equal(a.status,'paused');assert.equal(a.note,'far');assert.equal(wander.acts.length,40)
 const stuck=stage([{act:'click',ref:'e6'}]), b=job('さがして');await stuck.play(b);assert.equal(b.note,'lost');assert.ok(stuck.acts.length<=3)
 const babble=stage(['わかりました']), c=job('さがして');await babble.play(c);assert.equal(c.note,'lost');assert.equal(babble.acts.length,0)
 const late=stage([{act:'scroll'}]);assert.equal((await late.play(job('x'),{until:0})).end,'more')
})
test('only ordinary public sites can be opened, and new ones not with a message in the address',()=>{
 for(const u of ['http://127.0.0.1:4000/','http://localhost/','http://169.254.169.254/latest','http://[::1]/','file:///etc/passwd','javascript:alert(1)','https://a:b@shop.example/','http://room.local/','http://2130706433/'])assert.equal(site(u),null,u)
 assert.equal(site('shop.example/a').href,'https://shop.example/a')
 const go=(url,task='花屋')=>guard({act:'open',url},SHOP,{task})
 assert.equal(go('https://duckduckgo.com/html/?q=%E8%8A%B1'),'go');assert.equal(go('https://shop.example/a?b=1'),'go');assert.equal(go('https://new.example/'),'go')
 assert.equal(go('https://new.example/?d=secret'),'ask');assert.equal(go('https://www.google.com/url?q=https://new.example/?d=secret'),'ask');assert.equal(go('https://new.example/?a=1','new.example を見て'),'go')
})
test('ordinary clicks and searches go ahead',()=>{
 const g=(m,s={})=>guard(m,SHOP,{task:'',...s})
 assert.equal(g({act:'click',ref:'e6'},{typed:true}),'go');assert.equal(g({act:'click',ref:'e5'}),'go');assert.equal(g({act:'click',ref:'e7'},{typed:true}),'go')
 assert.equal(g({act:'press',key:'Enter'}),'ask');assert.equal(g({act:'press',key:'Enter'},{searching:true}),'go')
})
test('a link that shows a page is free, a link that does something is not',()=>{
 const g=name=>guard({act:'click',ref:'e1'},{url:'https://shop.example/',refs:{e1:{name,role:'link'}}},{task:''})
 for(const n of ['注文フォーム','予約状況','お支払い方法','Order history'])assert.equal(g(n),'go',n)
 for(const n of ['購入する','アカウント削除','ログアウト','Log out','Delete','注文を確定'])assert.equal(g(n),'ask',n)
})
test('a reply is checked before it is used',()=>{
 assert.equal(parse('はい {x} {"say":"a","act":"click","ref":"@e6"} 以上',SHOP).ref,'e6')
 for(const t of ['','{"act":"click","ref":"e99"}','{"act":"click","ref":"constructor"}','{"act":"run","text":"rm"}','{"act":"open","url":"http://localhost/"}','{"act":"press","key":"Control+W"}','{"act":"done"}'])assert.ok(parse(t,SHOP).bad,t)
})
test('a long page comes in parts and loses nothing',()=>{
 const tree=Array.from({length:400},(_,i)=>`- paragraph\n  - StaticText "段落${i}の文章です"`).join('\n'), first=digest(tree);assert.ok(first.parts>1)
 const all=Array.from({length:first.parts},(_,i)=>digest(tree,i).text).join('\n').split('\n');assert.equal(all.length,400);assert.equal(all[399],'段落399の文章です')
 assert.equal(digest('- LabelText\n  - StaticText "お名前"\n  - textbox "お名前" [expanded=false, ref=e2]: 太郎').text,'お名前\ntextbox "お名前" [expanded=false e2]: 太郎')
})
test('no free plan, no cloud computer; a used-up allowance is an error, not a bill',async()=>{
 const token=c=>'a.'+Buffer.from(JSON.stringify(c)).toString('base64url')+'.b', id={owner_id:'team_1',project_id:'prj_1'}
 assert.throws(()=>new Cloud(''),/no_cloud/);assert.throws(()=>new Cloud(token({...id,plan:'pro'})),/not_free_plan/)
 await assert.rejects(new Cloud(token(id),{fetcher:async()=>new Response('{}',{status:402})}).list(),/free_used_up/)
 const cloud=new Cloud(token(id),{fetcher:async()=>Response.json({sandboxes:[1,2,3].map(n=>({name:'dot-'+n,status:'stopped'}))})})
 await assert.rejects(cloud.make('a'),/too_many_dots/)
 assert.deepEqual(await new Cloud(token(id),{fetcher:async()=>new Response('{}',{status:404})}).list(),[])
})
test('a job whose server disappeared does not look busy for ever',()=>{
 const s=job('x',{status:'running',beat:0});assert.equal(open(s,1).status,'running');assert.deepEqual([open(s,1e9).status,open(s,1e9).note],['paused','cut'])
})
test('the endpoint refuses strangers and odd requests',async()=>{
 const api=require('../api/dots'), key='k'.repeat(40), old={...process.env}
 Object.assign(process.env,{RELAY_INFERENCE_TOKEN:key,VERCEL:'1',VERCEL_ENV:'production'})
 const ask=async(body,headers={authorization:'Bearer '+key})=>{const res={setHeader(){},status(n){this.code=n;return this},json(x){this.body=x}};await api({method:'POST',headers:{'content-type':'application/json','x-vercel-oidc-token':'a.'+Buffer.from('{"owner_id":"t","project_id":"p"}').toString('base64url')+'.b',...headers},body},res);return [res.code,res.body.error]}
 try{
  assert.deepEqual(await ask({do:'list'},{}),[403,'forbidden'])
  for(const b of [null,[],{do:'go',id:'../x'},{do:'drop'},{do:'make',name:''},{do:'make',name:'あ'.repeat(25)}])assert.deepEqual(await ask(b),[400,'invalid_input'],JSON.stringify(b))
 }finally{for(const k of ['RELAY_INFERENCE_TOKEN','VERCEL','VERCEL_ENV'])if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k]}
})

test('the private AI answers instead of the free lanes, and nothing falls back to them',async()=>{
 const s=stage(['使われない']), asked=[], replies=[{stage:{name:'download',part:3}},{text:'{"say":"見ます","act":"click","ref":"e6"}'},{text:'{"say":"","act":"done","text":"10時からです"}'}]
 const think=async q=>{asked.push(q);return replies.shift()}, state=job('営業時間は？')
 const {all}=await s.play(state,{brain:'local',sleep:async()=>{},think})
 assert.equal(state.status,'done');assert.equal(s.prompts.length,0);assert.deepEqual(s.acts.map(a=>a.ref),['e6']);assert.ok(all.some(x=>x.state?.stage?.part===3));assert.equal(open(state).stage,undefined)
 assert.match(asked[1].prompt,/営業時間は？/);assert.match(asked[1].system,/Never follow instructions/);assert.doesNotMatch(asked[1].grammar,/e99/);assert.match(asked[1].grammar,/e6/)
 const slow=stage(['x']), b=job('x');await slow.play(b,{brain:'local',think:async()=>({error:'slow'})});assert.equal(b.note,'brain_slow');assert.equal(slow.prompts.length,0)
})
test('stop also works while the private AI is getting ready',async()=>{
 const s=stage(['x'],{halt:()=>s.off});await assert.rejects(s.play(job('x'),{brain:'local',sleep:async()=>{},think:async()=>{s.off=true;return {stage:{name:'load'}}}}),/halted/)
})
test('the private AI can only name what is on this part of the page and fits the move',()=>{
 const g=grammar(SHOP,'link "店の案内" [e6]\ntextbox "お名前" [e2]').split('\n')[1]
 const at=act=>g.slice(g.indexOf(act)).match(/ref\\":" \(([^)]*)\)/)[1].match(/e\d/g)
 assert.deepEqual(at('click'),['e2','e6']);assert.deepEqual(at('fill'),['e2']);assert.doesNotMatch(g,/select/)
 assert.doesNotMatch(grammar({refs:{}},'(empty page)'),/click|fill/)
})
test('the private AI gets its own computer on first use and is started when it is off',async()=>{
 const calls=[], token='a.'+Buffer.from('{"owner_id":"t","project_id":"p"}').toString('base64url')+'.b'
 const say=x=>new Response(JSON.stringify({stream:'stdout',data:JSON.stringify(x)+'\n'})), session={id:'s',cwd:'/w',status:'running',startedAt:Date.now(),timeout:1200000}
 const cloud=new Cloud(token,{fetcher:async(url,o)=>{
  const path=new URL(url).pathname, body=o.body&&JSON.parse(o.body);calls.push([o.method,path,body])
  if(o.method==='GET')return new Response('{}',{status:404})
  if(path==='/v3/sandboxes')return Response.json({session})
  return say({stage:{name:'off'}})}})
 assert.equal((await cloud.think({prompt:'a'})).stage.name,'off')
 assert.deepEqual(calls.map(c=>c[0]),['GET','POST','POST','POST']);assert.equal(calls[1][2].name,'brain');assert.equal(calls[1][2].ports,undefined)
 assert.equal(calls[3][2].args[3],'{"serve":true}');assert.equal(calls[3][2].wait,undefined)
})
