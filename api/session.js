'use strict'
const {exact}=require('../lib/free-inference')
const {secret,issue,clear,authorized,sameOrigin}=require('../lib/session')
let failures=[]
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store')
 if(req.method==='GET')return res.status(200).json({signed_in:authorized(req),configured:!!secret(process.env)})
 if(!['POST','DELETE'].includes(req.method))return res.status(405).json({error:'method_not_allowed'})
 if(!sameOrigin(req.headers))return res.status(403).json({error:'forbidden'})
 if(req.method==='DELETE'){res.setHeader('Set-Cookie',clear());return res.status(200).json({signed_in:false})}
 const key=secret(process.env), now=Date.now()
 if(!key)return res.status(503).json({error:'not_configured'})
 failures=failures.filter(t=>now-t<600000)
 if(failures.length>=10)return res.status(429).json({error:'too_many_attempts'})
 if(!/^application\/json\b/i.test(req.headers['content-type']||'')||!exact(req.body?.token,key)){
  failures.push(now)
  await new Promise(done=>setTimeout(done,400))
  return res.status(403).json({error:'forbidden'})
 }
 res.setHeader('Set-Cookie',issue(process.env,now))
 return res.status(200).json({signed_in:true})
}
