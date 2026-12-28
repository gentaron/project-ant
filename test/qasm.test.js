'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {qaoa}=require('../lib/qasm')

// Runs the printed circuit itself, so the text is what gets checked. Bit i of the index is qubit i.
function run(text){
 const n=+text.match(/qubit\[(\d+)\]/)[1]
 let re=new Float64Array(1<<n),im=new Float64Array(1<<n);re[0]=1
 const pair=(q,f)=>{for(let a=0;a<1<<n;a++)if(!(a>>q&1)){const b=a|1<<q,r=f(re[a],im[a],re[b],im[b]);[re[a],im[a],re[b],im[b]]=r}}
 for(const line of text.split('\n')){
  let m
  if(m=line.match(/^h q\[(\d+)\];$/))pair(+m[1],(a,b,c,d)=>[a+c,b+d,a-c,b-d].map(x=>x*Math.SQRT1_2))
  else if(m=line.match(/^rz\((.+)\) q\[(\d+)\];$/)){const c=Math.cos(m[1]/2),s=Math.sin(m[1]/2);pair(+m[2],(a,b,x,y)=>[a*c+b*s,b*c-a*s,x*c-y*s,y*c+x*s])}
  else if(m=line.match(/^rx\((.+)\) q\[(\d+)\];$/)){const c=Math.cos(m[1]/2),s=Math.sin(m[1]/2);pair(+m[2],(a,b,x,y)=>[a*c+y*s,b*c-x*s,x*c+b*s,y*c-a*s])}
  else if(m=line.match(/^cx q\[(\d+)\],q\[(\d+)\];$/)){for(let a=0;a<1<<n;a++)if(a>>m[1]&1&&!(a>>m[2]&1)){const b=a|1<<m[2];[re[a],re[b]]=[re[b],re[a]];[im[a],im[b]]=[im[b],im[a]]}}
  else assert.match(line,/^(OPENQASM 3\.0;|include "stdgates\.inc";|qubit\[\d+\] q;|bit\[\d+\] c;|c = measure q;|)$/)
 }
 return Array.from(re,(x,i)=>x*x+im[i]*im[i])
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+' vs '+b)

test('the whole circuit, zero terms left out',()=>{
 assert.equal(qaoa({h:[1,0],J:[[0,1,0.5]]},{gamma:.3,beta:.2}),`OPENQASM 3.0;
include "stdgates.inc";
qubit[2] q;
bit[2] c;
h q[0];
h q[1];
rz(0.600000000000) q[0];
cx q[0],q[1];
rz(0.300000000000) q[1];
cx q[0],q[1];
rx(0.400000000000) q[0];
rx(0.400000000000) q[1];
c = measure q;
`)
 assert.doesNotMatch(qaoa({h:[0,0],J:[[0,1,0]]},{gamma:1,beta:1}),/rz|cx/)
})
test('no cost layer leaves every outcome equally likely',()=>{
 for(const p of run(qaoa({h:[1,-2,3],J:[[0,2,1]]},{gamma:0,beta:.7})))near(p,1/8)
})
test('the low-energy side is favoured, for fields and for couplings',()=>{
 near(run(qaoa({h:[1],J:[]},{gamma:Math.PI/4,beta:-Math.PI/4}))[1],1)
 near(run(qaoa({h:[-1],J:[]},{gamma:Math.PI/4,beta:-Math.PI/4}))[0],1)
 const p=run(qaoa({h:[0,0],J:[[0,1,1]]},{gamma:Math.PI/4,beta:-Math.PI/8}))
 near(p[1]+p[2],1)
})
test('bad input is refused',()=>{
 const ok={gamma:.1,beta:.1}
 for(const [m,a] of [[{h:[],J:[]},ok],[{h:Array(41).fill(1),J:[]},ok],[{h:[NaN],J:[]},ok],[{h:['1'],J:[]},ok],[{h:[1,1],J:[[1,0,1]]},ok],[{h:[1,1],J:[[0,0,1]]},ok],
  [{h:[1,1],J:[[0,2,1]]},ok],[{h:[1,1],J:[[0,1,Infinity]]},ok],[{h:[1,1],J:[[0,1,1],[0,1,2]]},ok],[{h:[1],J:[]},{gamma:NaN,beta:1}],[{h:[1],J:[]},{gamma:1}],[{h:[1e30],J:[]},ok]])
  assert.throws(()=>qaoa(m,a),Error)
})
