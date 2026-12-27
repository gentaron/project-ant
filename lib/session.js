'use strict'
// Sign in once, then an HttpOnly cookie. The access token never stays in the page.
const {createHmac,randomBytes}=require('node:crypto')
const {exact}=require('./free-inference')
const NAME='__Host-relay', TTL=30*86400
const secret=env=>{
 const key=env.RELAY_INFERENCE_TOKEN
 return key&&key.length>=32&&!(env.VERCEL&&env.VERCEL_ENV!=='production')?key:null
}
// Rotating RELAY_INFERENCE_TOKEN signs every device out.
const sign=(body,key)=>createHmac('sha256',key).update('relay-session-v1.'+body).digest('base64url')
function issue(env,now=Date.now()){
 const body=Math.floor(now/1000+TTL)+'.'+randomBytes(16).toString('base64url')
 return NAME+'='+body+'.'+sign(body,secret(env))+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+TTL
}
const clear=()=>NAME+'=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0'
function cookieValid(header,key,now){
 const value=(header||'').split(/;\s*/).find(x=>x.startsWith(NAME+'='))?.slice(NAME.length+1)
 const m=/^(\d{10,11}\.[\w-]{22})\.([\w-]{43})$/.exec(value||'')
 return !!m&&exact(m[2],sign(m[1],key))&&Number(m[1].split('.')[0])*1000>now
}
function sameOrigin(headers){
 const site=headers['sec-fetch-site'], origin=headers.origin
 if(site&&site!=='same-origin')return false
 if(origin){try{return new URL(origin).host===headers.host}catch{return false}}
 return !!site
}
function authorized(req,env=process.env,now=Date.now()){
 const key=secret(env)
 if(!key)return false
 if(req.headers.authorization)return exact(req.headers.authorization,'Bearer '+key)
 return cookieValid(req.headers.cookie,key,now)&&(req.method==='GET'||sameOrigin(req.headers))
}
module.exports={secret,issue,clear,authorized,sameOrigin}
