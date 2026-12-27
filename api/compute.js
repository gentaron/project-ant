'use strict'
const {plan,start,status,stop,SIZES}=require('../lib/compute')
const {Health,ChatStop}=require('../lib/chat-router')
const {authorized}=require('../lib/session')
const health=new Health()
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store')
 if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'method_not_allowed'})
 if(!authorized(req))return res.status(403).json({error:'forbidden'})
 try{
  if(req.method==='GET'){
   const request=new URL(req.url,'http://relay').searchParams.get('request')
   return res.status(200).json(request===null?{fabric:!!process.env.RELAY_GITHUB_TOKEN,sizes:SIZES}:await status(request))
  }
  if(!/^application\/json\b/i.test(req.headers['content-type']||''))return res.status(415).json({error:'json_required'})
  const {action,...input}=req.body||{}
  if(action==='plan'){
   const gone=new AbortController()
   res.on('close',()=>gone.abort())
   return res.status(200).json({card:await plan(input,{health,signal:gone.signal,deadline:45000}),fabric:!!process.env.RELAY_GITHUB_TOKEN})
  }
  if(action==='start')return res.status(200).json(await start(input))
  if(action==='stop')return res.status(200).json(await stop(input.request))
  return res.status(400).json({error:'invalid_input'})
 }catch(e){
  const known=e instanceof ChatStop
  return res.status(known?e.status:500).json(known?{error:e.message,retry:e.retry}:{error:'internal'})
 }
}
