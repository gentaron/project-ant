// Single-user loopback console. Never bind the browser interface to the public network.
const http=require('node:http'),fs=require('node:fs'),crypto=require('node:crypto')
const key=crypto.randomBytes(32).toString('hex')
process.env.RELAY_INFERENCE_TOKEN=key
const handlers={'/api/cpu':require('./api/cpu'),'/api/inference':require('./api/inference'),
 '/api/health':require('./api/health'),'/api/activity':require('./api/activity'),
 '/api/chat':require('./api/chat'),'/api/session':require('./api/session')}
const pages={'/':'index.html','/inference.html':'inference.html','/chat.html':'chat.html'}
http.createServer(async(req,res)=>{
 try{
  const address='127.0.0.1:8787'
  if(req.headers.host!==address||req.headers.origin&&req.headers.origin!=='http://'+address)return res.writeHead(403).end()
  for(const h of require('./vercel.json').headers[0].headers)res.setHeader(h.key,h.value)
  if(Object.hasOwn(pages,req.url))return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(fs.readFileSync(__dirname+'/public/'+pages[req.url]))
  if(!Object.hasOwn(handlers,req.url))return res.writeHead(404).end()
  res.status=n=>{res.statusCode=n;return res}
  res.json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data))}
  let raw=''
  req.setEncoding('utf8')
  for await(const chunk of req){raw+=chunk;if(raw.length>400000)return res.writeHead(413).end()}
  if(raw)req.body=JSON.parse(raw)
  if(['/api/cpu','/api/chat','/api/session'].includes(req.url)&&req.headers.authorization==='Bearer local')req.headers.authorization='Bearer '+key
  await handlers[req.url](req,res)
 }catch{res.writeHead(400).end()}
}).listen(8787,'127.0.0.1')
