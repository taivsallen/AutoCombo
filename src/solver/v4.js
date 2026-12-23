import * as ort from "onnxruntime-web/wasm";
import wasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import {predict} from "../../prototypes/unified/learning/predict.mjs";
import {createBudget,timedSearch} from "../../prototypes/v4/timed.mjs";
import {finishV4} from "../../prototypes/v4/finish.mjs";
import {decodePair} from "./modelPair.js";

async function loadWeights(paired){
  const fetchAsset=name=>fetch(import.meta.env.BASE_URL+"models/"+name,{cache:"no-store"});
  if(paired){
    const response=await fetchAsset("v51.json");
    if(response.ok)return decodePair(await response.json());
    // Older installations have only an ONNX champion and bundled value weights.
    if(response.status!==404)throw Error("Paired model HTTP "+response.status);
  }
  const response=await fetchAsset("v3.onnx");
  if(!response.ok)throw Error("Model HTTP "+response.status);
  return {bytes:new Uint8Array(await response.arrayBuffer())};
}

export async function runV4(request,progress) {
  const {options,board,budgetMs}=request;
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths={wasm:new URL(wasm,self.location.href).href};
  const {bytes,valueModel,round}=await loadWeights(request.v51);
  const session=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
  if(request.prove)request.proofTargets=[];
  if(request.v51){
    try {
      const {searchV51}=await import("../../prototypes/v51/search.mjs");
      const result=await searchV51(request,session,{ms:budgetMs,progress,valueModel});
      progress({current:budgetMs,max:budgetMs,proving:request.prove});
      return {...finishV4(request,result,result.control),modelRound:round};
    } finally {
      await session.release();
    }
  }
  const control=createBudget(performance.now(),budgetMs,undefined,progress);
  let hint;
  try {
    hint=await predict({...options,board},(x,n)=>session.run({
      state_features:new ort.Tensor("float32",x,[n,882]),
    }));
  } finally {
    await session.release();
  }
  const result=timedSearch(request,"v4",hint,control);
  progress({current:budgetMs,max:budgetMs,proving:request.prove});
  return finishV4(request,result,control);
}
