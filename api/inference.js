'use strict'
const {run,validate,config,validLedger,ledgerStore,Stop,exact}=require('../lib/free-inference')
module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'method_not_allowed'})
 const secret=process.env.RELAY_INFERENCE_TOKEN
 if(!secret||secret.length<32||!exact(req.headers.authorization,'Bearer '+secret))return res.status(403).json({error:'forbidden'})
 try{
  if(req.method==='GET'){
   const now=Date.now(),enabled=config(process.env,now)
   const {state}=await ledgerStore(process.env,fetch).get()
   validLedger(state,now)
   return res.status(200).json({enabled,halted:state.halted||state.inflight,reserved_requests_last_24h:state.events.filter(e=>now-e.time<86400000).length})
  }
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return res.status(415).json({error:'json_required'})
  return res.status(200).json(await run(validate(req.body)))
 }catch(e){return res.status(e instanceof Stop?e.status:503).json({error:e instanceof Stop?e.message:'safety_stop'})}
}
