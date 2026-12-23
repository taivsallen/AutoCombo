import * as ort from "onnxruntime-web";
import {readFileSync} from "node:fs";
import {predict} from "./predict.mjs";
ort.env.wasm.numThreads=1;
ort.env.logLevel="error";
export const loadModel=path=>ort.InferenceSession.create(readFileSync(path),{executionProviders:["wasm"]});

export const guidance=(o,session)=>predict(o,session&&((x,n)=>
  session.run({state_features:new ort.Tensor("float32",x,[n,882])})));
