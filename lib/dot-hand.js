'use strict'
// Runs inside a dot's own cloud computer (a Vercel Sandbox), never on Relay itself.
// Relay sends this whole file with each command, so the computer holds no Relay code or keys.
// One JSON request comes in as the first argument; one JSON line goes out.
const fs=require('node:fs'), path=require('node:path'), os=require('node:os')
const {spawnSync}=require('node:child_process')
const PIN='agent-browser@0.45.1'
const home=process.cwd(), at=f=>path.join(home,f)
const tool=process.env.DOT_BROWSER||at('tools/node_modules/.bin/agent-browser')
const read=f=>{try{return fs.readFileSync(at(f),'utf8')}catch{return ''}}
const write=(f,s)=>{fs.writeFileSync(at(f+'.new'),s);fs.renameSync(at(f+'.new'),at(f))}
const env={...process.env,AGENT_BROWSER_SESSION:'dot',AGENT_BROWSER_PROFILE:at('profile'),AGENT_BROWSER_NO_VERSION_CHECK:'1',
 // The virtual machine is the wall here; Chrome's own one often cannot start inside it.
 AGENT_BROWSER_ARGS:process.env.AGENT_BROWSER_ARGS||'--no-sandbox'}

function batch(...commands){
 const r=spawnSync(tool,['--screenshot-format','jpeg','--screenshot-quality','50','batch','--json','--omit-command'],{input:JSON.stringify(commands),env,encoding:'utf8',timeout:60000,maxBuffer:2e7})
 try{return JSON.parse(r.stdout).map(x=>x.success?{ok:x.result||{}}:{error:String(x.error||'failed').slice(0,300)})}
 catch{throw Error('browser: '+String(r.stderr||r.error?.message||r.stdout).slice(-300))}
}

function setup(){
 if(read('ready')===PIN)return
 try{fs.mkdirSync(at('lock'))}catch{
  if(Date.now()-fs.statSync(at('lock')).mtimeMs<600000)return
  fs.utimesSync(at('lock'),new Date(),new Date())
 }
 fs.rmSync(at('failed'),{force:true})
 const run=(cmd,args)=>{const r=spawnSync(cmd,args,{env:process.env,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:480000,maxBuffer:5e7});if(r.status!==0)throw Error((r.stderr||r.stdout||r.error?.message||'').slice(-600))}
 try{
  run('npm',['install','--no-audit','--no-fund','--prefix',at('tools'),PIN])
  // Also brings Chrome's system libraries and the Japanese fonts.
  run(tool,['install','--with-deps'])
  write('ready',PIN)
 }catch(e){write('failed',e.message)}
 fs.rmSync(at('lock'),{recursive:true,force:true})
}

// After a rest the disk is back but nothing is running: clear Chrome's old lock and return to the last page.
function awake(){
 let boot='';try{boot=fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim()}catch{}
 if(read('boot')===boot)return
 for(const f of ['SingletonLock','SingletonCookie','SingletonSocket'])fs.rmSync(at('profile/'+f),{force:true})
 for(const f of ['dot.sock','dot.pid'])fs.rmSync(path.join(os.homedir(),'.agent-browser',f),{force:true})
 let last='';try{last=JSON.parse(read('state.json')).url}catch{}
 batch(['set','viewport','1280','800'],...(/^https?:/.test(last||'')?[['open',last]]:[]))
 write('boot',boot)
}

function act(m){
 const ref=m.ref&&'@'+m.ref
 const go=(...c)=>{const r=batch(...c), bad=r.find(x=>x.error);return {error:bad?.error,r}}
 if(m.act==='open')return go(['open',m.url])
 if(m.act==='back')return go(['back'])
 if(m.act==='wait')return go(['wait','3000'])
 if(m.act==='scroll')return go(['scroll',m.dir==='up'?'up':'down','600'])
 if(m.act==='press')return go(['press',m.key])
 if(m.act==='type')return go(['keyboard','type',m.text])
 if(m.act==='tap')return {...go(['mouse','move',String(m.x),String(m.y)],['mouse','down'],['mouse','up']),spot:[m.x,m.y]}
 if(m.act==='fill'){
  const [kind]=batch(['get','attr',ref,'type'])
  if(String(kind.ok?.value||'').toLowerCase()==='password')return {secret:true}
 }
 const [,box]=batch(['scrollintoview',ref],['get','box',ref]), b=box.ok
 const spot=b&&Number.isFinite(b.x)?[Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)]:undefined
 return {...go(m.act==='fill'?['fill',ref,m.text]:m.act==='select'?['select',ref,m.text]:['click',ref]),spot}
}

function look(shot){
 let all
 // A page caught in the middle of changing gives nothing; ask once more.
 for(let n=0;n<2&&!all?.[0].ok;n++){if(n)batch(['wait','800']);all=batch(['snapshot','-c'],['get','title'],['get','url'],...(shot?[['screenshot',at('shot.jpg')]]:[]))}
 const [tree,title,url,pic]=all
 return {tree:String(tree.ok?.snapshot||'').slice(0,200000),refs:tree.ok?.refs||{},title:String(title.ok?.title||'').slice(0,200),url:String(url.ok?.url||''),
  shot:pic?.ok?fs.readFileSync(at('shot.jpg')).toString('base64'):undefined}
}

// Weekly rounds: open each listed page, read it, and keep the words on this disk. Nothing is pressed or written, and no AI sees it.
const KEEP=104
const json=(f,d)=>{try{return JSON.parse(read(f))}catch{return d}}
const logs=()=>{try{return fs.readdirSync(at('rounds')).filter(f=>/^[\dT-]{16}\.json$/.test(f)).sort()}catch{return []}}
const lines=t=>t.split('\n').map(x=>x.trim()).filter(Boolean)
function visit({at:when,url}){
 const [went]=batch(['open',url],['wait','3500']), v=look(false), [body]=batch(['get','text','body'])
 const text=lines(String(body.ok?.text||'')).join('\n').slice(0,20000), names=Object.values(v.refs)
 let to={};try{to=new URL(v.url)}catch{}
 const login=names.some(x=>x.role==='textbox'&&/パスワード|password/i.test(x.name||''))||/(^|\/)(log-?in|sign-?in|sessions?\/new)(\/|$)/i.test(to.pathname||'')||/^(accounts?|login)\./.test(to.hostname||'')
 const robot=text.length<1500&&/verify(ing)? you are (a )?human|not a robot|just a moment|人間であること|ロボットではありません/i.test(text+v.title)
 const row={url,to:v.url,title:v.title,status:robot?'robot':login?'login':went.error||!text?'failed':'ok',text}
 // Compared with the last time this page could really be read.
 const file='rounds/'+when+'.json'
 for(const f of logs().reverse()){
  if('rounds/'+f===file)continue
  const old=json('rounds/'+f,{rows:[]}).rows.find(x=>x.url===url&&x.status==='ok')
  if(old){const had=new Set(lines(old.text));row.fresh=row.status==='ok'?lines(text).filter(x=>!had.has(x)).slice(0,200):[];break}
 }
 fs.mkdirSync(at('rounds'),{recursive:true})
 const log=json(file,{at:when,rows:[]});log.rows=log.rows.filter(x=>x.url!==url);log.rows.push(row);write(file,JSON.stringify(log))
 for(const f of logs().slice(0,-KEEP))fs.rmSync(at('rounds/'+f),{force:true})
 return {url,title:row.title,status:row.status}
}

function main(q){
 if(q.setup){setup();return {}}
 // "run" names the job in charge. Stop, or a newer job, takes the name away and the old one can touch nothing.
 if(q.begin!==undefined)write('run',q.begin)
 const run=read('run')
 if(q.run!==undefined&&q.run!==run)return {halted:true}
 if(q.state)write('state.json',JSON.stringify(q.state))
 const ready=read('ready')===PIN||!!process.env.DOT_BROWSER
 const out={run,ready,failed:read('failed')||undefined}
 try{out.state=JSON.parse(read('state.json'))}catch{}
 if(q.plan)write('rounds.json',JSON.stringify(q.plan))
 if(q.rounds){
  out.plan=json('rounds.json',{on:false,places:[]})
  out.logs=logs().reverse().map(f=>{const l=json('rounds/'+f,{rows:[]});return {at:f.slice(0,16),rows:l.rows.map(({url,title,status,fresh})=>({url,title,status,fresh:fresh?.length}))}})
 }
 if(q.log)out.log=json('rounds/'+q.log+'.json',null)
 if(!ready)return out
 if(q.visit){awake();out.row=visit(q.visit);return out}
 if(q.act||q.look){
  awake()
  if(q.act){
   Object.assign(out,{done:act(q.act)});delete out.done.r
   batch(['wait','700'])
  }
  out.view=look(q.shot!==false)
 }
 return out
}
try{process.stdout.write(JSON.stringify(main(JSON.parse(process.argv[1])))+'\n')}
catch(e){process.stdout.write(JSON.stringify({error:e.message})+'\n')}
