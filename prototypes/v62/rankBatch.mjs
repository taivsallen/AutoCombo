import * as ort from "onnxruntime-web/wasm";
import {spatialInput} from "./objective.mjs";

const sigmoid=x=>1/(1+Math.exp(-x));
export async function rankBatch(session,ctx,plan,states,best,upper,short,trust=1){
  const x=new Float32Array(states.length*886);
  states.forEach((s,i)=>x.set(spatialInput(ctx,plan,s,best,upper),886*i));
  const out=await session.run({features:new ort.Tensor("float32",x,[states.length,886])});
  const y=out.scores.data;
  if(y.length!==states.length*14||!y.every(Number.isFinite))throw Error("Invalid spatial prediction");
  let potential=0;
  states.forEach((s,i)=>{
    const j=i*14,gain=sigmoid(y[j+1]);
    potential+=gain;
    s.score+=trust*(12*Math.tanh(y[j]/3)+12*sigmoid(y[j+2])+9*sigmoid(y[j+3])
      +(short?-10*Math.max(0,Math.min(1,y[j+5])):18*gain));
    s.policy=y.slice(j+6,j+14).map((v,k)=>trust*v+(1-trust)*(s.policy?.[k]??0));
  });
  return trust*potential/states.length+(1-trust)*.6;
}
