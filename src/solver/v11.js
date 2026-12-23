import * as ort from "onnxruntime-web/wasm";
import wasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import modelUrl from "./v64-r132.json?url";
import {searchV11} from "../../prototypes/v11formal/search.mjs";
import {finishV4} from "../../prototypes/v4/finish.mjs";
import {decodePair} from "./modelPair.js";

// Formal F (Dynamic) with fixed R132 weights and no learned reranker.
export async function runV11(request,progress) {
  const response=await fetch(modelUrl);
  if(!response.ok)throw Error("R132 model HTTP "+response.status);
  const {bytes,valueModel,round}=decodePair(await response.json());
  if(round!==132)throw Error("Expected R132 weights");
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths={wasm:new URL(wasm,self.location.href).href};
  const session=await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
  try {
    if(request.prove)request.proofTargets=[];
    const ms=request.budgetMs;
    let last=performance.now();
    const start=last;
    const now=()=>{
      const t=performance.now();
      if(t-last>=80){
        last=t;
        progress({current:Math.min(ms,Math.floor(t-start)),max:ms});
      }
      return t;
    };
    const raw=await searchV11(request,session,{ms,now,valueModel,
      fast:true,structure:true,dynamic:true,shrink:true,l5:true});
    progress({current:ms,max:ms,proving:request.prove});
    return {...finishV4(request,raw,raw.control),modelRound:round};
  } finally {
    await session.release();
  }
}
