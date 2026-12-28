'use strict'
const {chat,lanes,strongest,Health,ChatStop}=require('../lib/chat-router')
const {authorized}=require('../lib/session')
const health=new Health()
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store')
 if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'method_not_allowed'})
 if(!authorized(req))return res.status(403).json({error:'forbidden'})
 if(req.method==='GET')return res.status(200).json({lanes:strongest(lanes(process.env)).map(l=>({id:l.id,label:l.label,external:l.external,retry_in:Math.ceil(health.wait(l,Date.now())/1000)}))})
 if(!/^application\/json\b/i.test(req.headers['content-type']||''))return res.status(415).json({error:'json_required'})
 const gone=new AbortController()
 res.on('close',()=>gone.abort())
 const problem=e=>e instanceof ChatStop?{error:e.message,retry:e.retry}:{error:'internal'}
 const send=x=>res.write('data: '+JSON.stringify(x)+'\n\n')
 let beat
 try{
  const stream=chat(req.body,{health,signal:gone.signal})
  // Bad input still gets a plain HTTP error; streaming starts with the first event.
  let step=await stream.next()
  res.statusCode=200
  res.setHeader('Content-Type','text/event-stream; charset=utf-8')
  res.setHeader('X-Accel-Buffering','no')
  beat=setInterval(()=>res.write(': \n\n'),10000)
  for(;!step.done;step=await stream.next())send(step.value)
 }catch(e){
  if(!res.headersSent)return res.status(e instanceof ChatStop?e.status:500).json(problem(e))
  send({type:'error',...problem(e)})
 }finally{clearInterval(beat)}
 res.end()
}
