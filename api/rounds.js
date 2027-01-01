'use strict'
// Called by Vercel's weekly schedule (vercel.json), never by the page. Without CRON_SECRET it stays shut.
const {Cloud,DotStop}=require('../lib/dots')
const {everyone}=require('../lib/rounds')
const {exact}=require('../lib/free-inference')
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store')
 const key=process.env.CRON_SECRET
 if(req.method!=='GET')return res.status(405).json({error:'method_not_allowed'})
 if(!key||key.length<32||!exact(req.headers.authorization||'','Bearer '+key))return res.status(403).json({error:'forbidden'})
 try{
  const cloud=new Cloud(process.env.VERCEL?String(req.headers['x-vercel-oidc-token']||''):'')
  const done=await everyone({cloud,until:Date.now()+150000})
  // Counts only: what was read stays on the dot.
  const say=done.map(d=>({id:d.id,error:d.error,rows:d.rows?.map(r=>r.status)}))
  console.log('rounds:',JSON.stringify(say))
  return res.status(200).json({dots:say})
 }catch(e){
  if(!(e instanceof DotStop))console.error('rounds:',e.message)
  return res.status(e instanceof DotStop?e.status:500).json({error:e instanceof DotStop?e.message:'internal'})
 }
}
