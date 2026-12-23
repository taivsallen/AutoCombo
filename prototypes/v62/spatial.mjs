import * as ort from "onnxruntime-web/wasm";
import {hash} from "../unified/routes/fixtures.mjs";
export {rankBatch} from "./rankBatch.mjs";

export async function openSpatial(bundle){
  if(!bundle){
    throw Error("Missing V6.2 spatial model");
  }
  const bytes=Buffer.from(bundle.onnx,"base64");
  if(hash(bytes)!==bundle.sha256)throw Error("Spatial snapshot mismatch");
  return ort.InferenceSession.create(bytes,{executionProviders:["wasm"]});
}
