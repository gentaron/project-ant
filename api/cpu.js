'use strict'
const {exact}=require('../lib/free-inference')
const targets=['d1','gsq','neutrino']
function workers(env){
 const out={}
 for(const name of targets){
  const prefix='RELAY_'+name.toUpperCase()
  const url=env[prefix+'_URL'], token=env[prefix+'_TOKEN']
  if(!url||env[prefix+'_FREE_ONLY']!=='true')continue
  const u=new URL(url)
  // origin check removed to allow URLs with path
  if(u.protocol==='https:'&&token?.length>=32 || !env.VERCEL&&/^http:\/\/127\.0\.0\.1:\d+$/.test(url))
   out[name]={url,token,model:env[prefix+'_MODEL']||({gsq:'gsq',neutrino:'neutrino-2'})[name]}
 }
 return out
}
async function execute({provider,prompt},pool,signal){
 const start=Date.now()
 async function call(name,path,body){
  const {url,token}=pool[name]
  const headers={'Content-Type':'application/json'}
  if(token)headers.Authorization='Bearer '+token
  const r=await fetch(url+path,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',signal})
  if(!r.ok)throw Error('worker_failed')
  return r.json()
 }
 let name=provider
 if(name==='d1'||name==='cpu'&&pool.d1&&pool.gsq&&pool.neutrino){
  const d=await call('d1','/v1/systemone',{state:prompt,questions:{route:{type:'choice',
   instructions:'Does the request require complex reasoning or multi-step planning?',
   criteria:{neutrino:'Complex reasoning or planning',gsq:'Simple conversation, translation or summary'}}}})
  const result=d.answers?.route
  if(!['gsq','neutrino'].includes(result?.choice))throw Error('invalid_route')
  if(name==='d1')return {provider:name,model:d.model,text:JSON.stringify(result,null,2),elapsed_ms:Date.now()-start}
  name=result.choice
 }
 if(name==='cpu')name=pool.gsq?'gsq':'neutrino'
 if(!Object.hasOwn(pool,name))throw Error('no_worker')
 const d=await call(name,'/v1/chat/completions',{model:pool[name].model,
  messages:[{role:'user',content:prompt}],max_tokens:512,stream:false})
 const text=d.choices?.[0]?.message?.content
 if(typeof text!=='string'||!text.trim())throw Error('empty')
 return {provider:name,model:d.model||pool[name].model,text,elapsed_ms:Date.now()-start}
}
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store')
 const env=process.env,key=env.RELAY_INFERENCE_TOKEN
 if(!key||key.length<32||!exact(req.headers.authorization,'Bearer '+key)||env.VERCEL&&env.VERCEL_ENV!=='production')
  return res.status(403).json({error:'forbidden'})
 try{
  const pool=workers(env)
  if(req.method==='GET')return res.status(200).json({configured:Object.keys(pool)})
  if(req.method!=='POST'||!/^application\/json\b/i.test(req.headers['content-type']||''))return res.status(405).json({error:'json_post_only'})
  const {provider,prompt,mode}=req.body||{}
  if(!['cpu',...targets].includes(provider)||typeof prompt!=='string'||!prompt.trim()||Buffer.byteLength(prompt)>1600||mode!=='chat')
   return res.status(400).json({error:'invalid_input'})
  if(provider==='cpu'?!pool.gsq&&!pool.neutrino:!pool[provider])return res.status(503).json({error:'CPUワーカーが未設定です'})
  const abort=new AbortController()
  res.on('close',()=>abort.abort())
  const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(110000)])
  return res.status(200).json(await execute({provider,prompt},pool,signal))
 }catch{
  return res.status(503).json({error:'CPU応答なし・形式不一致・時間切れ。外部転送は停止しました'})
 }
}
module.exports.workers=workers
