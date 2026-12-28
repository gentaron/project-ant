'use strict'
// Ising model {h,J} -> one-layer QAOA circuit as OpenQASM 3 text. Spin +1 is |0>.
const finite=x=>typeof x==='number'&&Number.isFinite(x)
function angle(x){
 const text=x.toFixed(12)
 if(!finite(x)||text.includes('e'))throw Error('angle is out of range')
 return text
}
function qaoa({h,J},{gamma,beta}){
 if(!Array.isArray(h)||h.length<1||h.length>40||!h.every(finite))throw Error('h must hold 1 to 40 numbers')
 if(!Array.isArray(J)||!finite(gamma)||!finite(beta))throw Error('J, gamma and beta are required')
 const n=h.length, seen=new Set(), each=f=>h.map((_,i)=>f(i))
 for(const edge of J){
  const [i,j,w]=Array.isArray(edge)&&edge.length===3?edge:[]
  if(!Number.isInteger(i)||!Number.isInteger(j)||i<0||i>=j||j>=n||!finite(w)||seen.has(i+','+j))throw Error('bad pair in J')
  seen.add(i+','+j)
 }
 return ['OPENQASM 3.0;','include "stdgates.inc";',`qubit[${n}] q;`,`bit[${n}] c;`,
  ...each(i=>`h q[${i}];`),
  ...h.flatMap((x,i)=>x?[`rz(${angle(2*gamma*x)}) q[${i}];`]:[]),
  ...J.flatMap(([i,j,w])=>w?[`cx q[${i}],q[${j}];`,`rz(${angle(2*gamma*w)}) q[${j}];`,`cx q[${i}],q[${j}];`]:[]),
  ...each(i=>`rx(${angle(2*beta)}) q[${i}];`),'c = measure q;',''].join('\n')
}
module.exports={qaoa}
