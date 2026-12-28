'use strict'
// Runs inside the brain: one cloud computer (a Vercel Sandbox) that holds an open model and thinks on its CPU.
// Relay sends this whole file with each command. "serve" stays running; "ask" talks to it on the inside only, so no port is open.
const fs=require('node:fs'), path=require('node:path'), http=require('node:http'), {spawnSync}=require('node:child_process'), {createHash}=require('node:crypto')
const MODEL=JSON.parse(process.argv[2]||'{}'), PORT=8099, ENGINE='node-llama-cpp@3.22.5'
const at=f=>path.join(process.cwd(),f), file=()=>at(MODEL.file)
const exists=f=>{try{return fs.statSync(f).size}catch{return -1}}

async function serve(){
 let stage={name:'install'}, think
 // Taking the port first also keeps a second copy from starting.
 const server=http.createServer((q,r)=>{
  let body='';q.setEncoding('utf8').on('data',d=>body+=d).on('end',async()=>{
   let out;try{out=think?await think(JSON.parse(body)):{stage}}catch(e){out={error:e.message}}
   r.end(JSON.stringify(out))})
 })
 if(!await new Promise(ok=>server.once('error',()=>ok(false)).listen(PORT,'127.0.0.1',()=>ok(true))))return
 try{
  const lib=at('tools/node_modules/node-llama-cpp')
  if(exists(at('engine'))<0){
   // The graphics-card builds are large and of no use here.
   const {spawn}=require('node:child_process')
   await new Promise((ok,no)=>spawn('npm',['install','--no-audit','--no-fund','--ignore-scripts','--prefix',at('tools'),ENGINE],{stdio:'ignore'}).on('error',no).on('close',c=>c?no(Error('install '+c)):ok()))
   for(const d of fs.readdirSync(at('tools/node_modules/@node-llama-cpp')))if(/cuda|vulkan/.test(d))fs.rmSync(at('tools/node_modules/@node-llama-cpp/'+d),{recursive:true,force:true})
   fs.writeFileSync(at('engine'),ENGINE)
  }
  if(exists(file())!==MODEL.size){
   const r=await fetch(MODEL.url);if(!r.ok)throw Error('download '+r.status)
   const out=fs.createWriteStream(file()+'.part'), sum=createHash('sha256');let got=0
   for await(const c of r.body){
    sum.update(c);got+=c.length;stage={name:'download',part:Math.round(got/MODEL.size*100)}
    if(!out.write(c))await new Promise(ok=>out.once('drain',ok))
   }
   await new Promise((ok,no)=>out.end(e=>e?no(e):ok()))
   if(sum.digest('hex')!==MODEL.sha256){fs.rmSync(file()+'.part');throw Error('download damaged')}
   fs.renameSync(file()+'.part',file())
  }
  stage={name:'load'}
  const {getLlama,LlamaChatSession}=await import(require('node:url').pathToFileURL(lib+'/dist/index.js').href)
  const llama=await getLlama({gpu:false,build:'never'}), model=await llama.loadModel({modelPath:file()})
  const context=await model.createContext({contextSize:8192}), seat=context.getSequence()
  let turn=Promise.resolve()
  // One question at a time. A question starting with the same words as the last one skips reading them again.
  think=q=>turn=turn.catch(()=>{}).then(async()=>{
   const begin=Date.now(), stop=AbortSignal.timeout(100000)
   const session=new LlamaChatSession({contextSequence:seat,systemPrompt:q.system})
   try{
    const text=await session.prompt(q.prompt,{temperature:0,maxTokens:700,signal:stop,stopOnAbortSignal:false,budgets:{thoughtTokens:0},grammar:await llama.createGrammar({grammar:q.grammar})})
    return {text,ms:Date.now()-begin}
   }catch(e){return {error:stop.aborted?'slow':e.message}}
   finally{session.dispose({disposeSequence:false})}
  })
 }catch(e){stage={name:'failed',why:e.message};setTimeout(()=>process.exit(1),30000)}
}
function ask(q){
 return new Promise(ok=>{
  const r=http.request({host:'127.0.0.1',port:PORT,method:'POST'},a=>{let s='';a.setEncoding('utf8').on('data',d=>s+=d).on('end',()=>ok(s))})
  r.on('error',()=>ok('{"stage":{"name":"off"}}'));r.end(JSON.stringify(q))
 })
}
const q=JSON.parse(process.argv[1])
if(q.serve)serve();else ask(q).then(s=>process.stdout.write(s+'\n'))
