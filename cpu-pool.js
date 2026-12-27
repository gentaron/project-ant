// Pass existing weight paths. No background downloads or paid fallback.
const {spawn}=require('node:child_process')
const fs=require('node:fs'),os=require('node:os')
const env=process.env, children=new Set()
const threads=String(Math.min(4,os.availableParallelism()))
function stop(){
 for(const p of children)p.kill()
}
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,stop)
function start(bin,args){
 const p=spawn(bin,args,{stdio:'inherit',env:{...env,HF_HUB_OFFLINE:'1',CUDA_VISIBLE_DEVICES:''}})
 children.add(p)
 p.once('error',e=>{console.error(e.code);process.exitCode=1;stop()})
 p.once('exit',code=>{children.delete(p);if(code)process.exitCode=1;stop()})
}
async function boot(){
 const jobs=[]
 for(const [name,port] of [['D1',8081],['NEUTRINO',8082],['GSQ',8083]]){
  const file=env['RELAY_'+name+'_FILE']
  if(!file)continue
  if(!fs.statSync(file).isFile())throw Error(name+' invalid weights')
  const addr='http://127.0.0.1:'+port
  const token=require('node:crypto').randomBytes(32).toString('hex')
  env['RELAY_'+name+'_TOKEN']=token
  env['RELAY_'+name+'_FREE_ONLY']='true'
  env['RELAY_'+name+'_URL']=addr
  const args=['--host','127.0.0.1','--port',String(port),'--api-key',token,'--threads',threads]
  if(name==='NEUTRINO'){
   start('fermion',['serve',file,'--backend','cpu','--no-spec','--ctx','2048','--effort','none',...args])
  }else{
   start('llama-server',['-m',file,'-ngl','0','-c','2048','-b','2048','-ub','2048','-np','1','--alias',name.toLowerCase(),...args])
  }
  jobs.push({name,addr,token})
 }
 if(!jobs.length)throw Error('Set RELAY_D1_FILE, RELAY_GSQ_FILE or RELAY_NEUTRINO_FILE')
 for(const {name,addr,token} of jobs){
  const deadline=Date.now()+180000
  while(true){
   if(!children.size||Date.now()>deadline)throw Error(name+' not ready')
   try{
    const r=await fetch(addr+(name==='NEUTRINO'?'/v1/models':'/health'),{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(2000)})
    await r.body?.cancel()
    if(r.ok)break
   }catch{}
   await new Promise(resolve=>setTimeout(resolve,1000))
  }
  console.log(name+' ready')
 }
 start(process.execPath,[__dirname+'/relay-chat.js'])
}
boot().catch(e=>{console.error(e.message);process.exitCode=1;stop()})
