import {features} from "../v51/features.mjs";
import {writeState} from "./fast.mjs";
import {pop,component} from "../v4/bits.mjs";
export const size=912;
export function input(ctx,plan,t,ev,affinity,layout,x=new Float32Array(size)){
  writeState(x,0,ctx,t,plan);x.set(features(plan,t,ev,affinity),882);
  let n=0,max=0,near=0,far=0;
  for(const b of t.bits){
    for(let m=b;m;){
      const g=component(m);max=Math.max(max,pop(g));n++;m^=g;
    }
  }
  for(let i=6;i<36;i++)if(t.cells[i]%10===t.cells[t.at]%10){
    const d=Math.abs(i%6-t.at%6)+Math.abs(Math.floor(i/6)-Math.floor(t.at/6));
    if(d<=2)near++;else far+=d;
  }
  x.set([n/30,max/30,near/12,far/180,t.depth<=5?1:0,t.depth/80,
    layout.gap/32,layout.ready/6,layout.near/12,(ev.combos-ev.first)/10],902);
  for(let i=0;i<size;i++)x[i]=Math.max(-127,Math.min(127,Math.round(x[i]*32)))/32;
  return x;
}
// Transpose once so that zero entries of the sparse feature vector cost no dot products.
const networks=new WeakMap();
export function forward(model,x){
  const [w,b,v,c]=model.weights;
  if(!networks.has(model))networks.set(model,Array.from({length:size},(_,i)=>Float32Array.from(w,r=>r[i])));
  const cols=networks.get(model),h=b.slice(),out=c.slice();
  for(let i=0;i<size;i++)if(x[i]){
    const col=cols[i];for(let j=0;j<32;j++)h[j]+=col[j]*x[i];
  }
  for(let j=0;j<32;j++)if(h[j]>0)for(let k=0;k<4;k++)out[k]+=h[j]*v[k][j];
  return out;
}
