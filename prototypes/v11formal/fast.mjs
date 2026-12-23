import * as ort from "onnxruntime-web/wasm";
import {dirs} from "../unified/learning/features.mjs";
const templates=new WeakMap();
function writeCell(x,k,v){
  if(v>=0)x[k+v%10]=1;
  const mark=Math.floor(v/10)%10,lock=Math.floor(v/1000);
  if(mark===1||mark===2)x[k+5+mark]=1;
  if(lock===1||lock===2)x[k+7+lock]=1;
}
export function writeState(x,start,ctx,s,plan){
  const a=s.at,l=plan.limits,prev=s.depth?s.path.charCodeAt(s.depth-1):-1;
  if(!templates.has(ctx)){
    const initial=plan.board.flat(),base=new Float32Array(882);
    base.set(ctx);
    initial.forEach((v,i)=>writeCell(base,ctx.length+10*i,v));
    templates.set(ctx,{initial,base});
  }
  const {initial,base}=templates.get(ctx);
  x.set(base,start);
  let k=start+ctx.length;
  for(let i=0;i<36;i++){
    if(initial[i]!==s.cells[i]){x.fill(0,k,k+10);writeCell(x,k,s.cells[i]);}
    k+=10;
  }
  x[k+a]=1;k+=36;x[k+s.cells[a]%10]=1;k+=6;
  x[k++]=+s.top;x[k++]=s.depth/80;x[k++]=(l.maxSteps-s.depth)/80;
  x[k++]=s.diag/80;x[k++]=(s.depth*l.percent/100-s.diag)/80;
  for(const [dr,dc] of dirs){
    const r=Math.floor(a/6)+dr,c=a%6+dc,i=r*6+c;
    const ok=r>=0&&r<6&&c>=0&&c<6&&(r>0||(l.useRow0&&!s.top))&&(!dr||!dc||l.percent>0);
    const v=ok?s.cells[i]:-1;
    x[k++]=+ok;x[k++]=+(i===prev);x[k++]=+(i===l.ends[0]);
    x[k++]=+(v>=0&&v%10===s.cells[a]%10);
    x[k++]=+(Math.floor(v/10)%10===1);x[k++]=+(Math.floor(v/10)%10===2);
  }
  if(k!==start+882)throw Error("State dimension");
}
const buffers=new WeakMap();
export async function rescore(states,session,ctx,plan,stats,short){
  const size=states.length*882;
  if((buffers.get(ctx)?.length??0)<size)buffers.set(ctx,new Float32Array(size));
  const x=buffers.get(ctx).subarray(0,size);
  states.forEach((s,i)=>writeState(x,i*882,ctx,s,plan));
  const before=performance.now();
  const out=await session.run({state_features:new ort.Tensor("float32",x,[states.length,882])});
  stats.inferenceMs+=performance.now()-before;
  stats.batches++;stats.states+=states.length;
  const values=out.value_vector.data,logits=out.policy_logits.data;
  states.forEach((s,i)=>{
    const [combo,,success,remaining]=values.subarray(i*4,i*4+4);
    s.policy=logits.subarray(i*8,i*8+8);
    s.score+=Math.max(-40,Math.min(40,combo*90+success*24-remaining*(short?55:18)));
    if(!Number.isFinite(s.score))throw Error("Invalid inference");
  });
}


