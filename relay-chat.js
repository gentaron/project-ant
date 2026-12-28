// Single-user loopback console. Never bind the browser interface to the public network.
const http=require('node:http'),fs=require('node:fs'),crypto=require('node:crypto')
const key=crypto.randomBytes(32).toString('hex')
process.env.RELAY_INFERENCE_TOKEN=key
// Vercel runs api/quick.py itself; here one Python process answers one request.
function quick(req,res){
 return new Promise(done=>{
  const p=require('node:child_process').spawn('python3',[__dirname+'/api/quick.py'],{stdio:['pipe','pipe','ignore']})
  let out=''
  p.stdout.on('data',d=>out+=d)
  p.on('error',()=>{})
  p.stdin.on('error',()=>{})
  p.on('close',()=>{
   try{const [status,body]=JSON.parse(out);res.status(status).json(body)}catch{res.status(500).json({error:'internal'})}
   done()
  })
  p.stdin.end(JSON.stringify({headers:{authorization:req.headers.authorization},body:JSON.stringify(req.body||{})}))
 })
}
const handlers={'/api/cpu':require('./api/cpu'),'/api/inference':require('./api/inference'),
 '/api/health':require('./api/health'),'/api/activity':require('./api/activity'),
 '/api/chat':require('./api/chat'),'/api/session':require('./api/session'),
 '/api/compute':require('./api/compute'),'/api/quick':quick,'/api/dots':require('./api/dots')}
const pages={'/':'index.html','/inference.html':'inference.html','/chat.html':'chat.html','/map.html':'map.html','/dots.html':'dots.html'}
http.createServer(async(req,res)=>{
 try{
  const address='127.0.0.1:8787'
  if(req.headers.host!==address||req.headers.origin&&req.headers.origin!=='http://'+address)return res.writeHead(403).end()
  for(const h of require('./vercel.json').headers[0].headers)res.setHeader(h.key,h.value)
  if(Object.hasOwn(pages,req.url))return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(fs.readFileSync(__dirname+'/public/'+pages[req.url]))
  const path=req.url.split('?')[0]
  if(!Object.hasOwn(handlers,path))return res.writeHead(404).end()
  res.status=n=>{res.statusCode=n;return res}
  res.json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data))}
  let raw=''
  req.setEncoding('utf8')
  for await(const chunk of req){raw+=chunk;if(raw.length>400000)return res.writeHead(413).end()}
  if(raw)req.body=JSON.parse(raw)
  if(['/api/cpu','/api/chat','/api/session','/api/compute','/api/quick','/api/dots'].includes(path)&&req.headers.authorization==='Bearer local')req.headers.authorization='Bearer '+key
  await handlers[path](req,res)
 }catch{res.writeHead(400).end()}
}).listen(8787,'127.0.0.1')
