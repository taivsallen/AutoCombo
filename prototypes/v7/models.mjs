import {readFileSync} from "node:fs";
import * as ort from "onnxruntime-web/wasm";
import {hash} from "../unified/routes/fixtures.mjs";
import {decodePair} from "../../src/solver/modelPair.js";
ort.env.wasm.numThreads=1;
ort.env.logLevel="error";
export const read=f=>JSON.parse(readFileSync(f));
export const digest=b=>hash(JSON.stringify(b));
export const baseDigest="7d7318f443e20b36c096af9a296580a816cb77630a866d9bdab7f971f177d8f4";
export const r32Digest="5285cbec377f3620b8be8ec67ae6a16e5bd2b953a375d688b837d3fe6a3376e2";
export function base(){
  const b=read("training_runs/v64/baseline.json");
  if(digest(b)!==baseDigest)throw Error("R132 baseline mismatch");
  return b;
}
export function validate(b){
  const vec=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
  const mat=(a,n,m)=>Array.isArray(a)&&a.length===n&&a.every(r=>vec(r,m));
  const [w,h,v,c]=b.weights??[];
  if(b.engine!=="V7"||b.base!==baseDigest||!Number.isInteger(b.round)||
    !mat(w,16,30)||!vec(h,16)||!mat(v,4,16)||!vec(c,4)||
    !["steps","combo"].every(k=>vec(b.trust?.[k],4)&&b.trust[k].every(x=>x>=0&&x<=1)))
    throw Error("Invalid V7 residual");
  return b;
}
export async function open(b){
  const {bytes}=decodePair(b);
  if(hash(bytes)!==b.sha256)throw Error("Invalid ONNX digest");
  return {...b,session:await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]})};
}
