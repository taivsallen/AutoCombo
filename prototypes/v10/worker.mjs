import {readFileSync} from "node:fs";
import {join} from "node:path";
import {workerData,parentPort} from "node:worker_threads";
import * as ort from "onnxruntime-web/wasm";
import {decodePair} from "../../src/solver/modelPair.js";
import {hash} from "../unified/routes/fixtures.mjs";
import {validate as residual} from "../v7/models.mjs";
import {validate} from "./models.mjs";
import {validate as previous} from "../v8/models.mjs";
import {validate as v9} from "../v9/models.mjs";
import {trial} from "./suite.mjs";

const {dir,models,ms,warm,names}=workerData;
ort.env.wasm.numThreads=1;
ort.env.logLevel="error";
const players={};
for(const [key,m] of Object.entries(models)){
  const raw=readFileSync(join(dir,key+".json"));
  const b=JSON.parse(raw);
  if(key!=="v51"){
    if(hash(raw)!==m.digest)throw Error("Snapshot mismatch");
    players[key]=key==="v10"?validate(b):key==="v9"?v9(b):key==="r20"?previous(b):residual(b);continue;
  }
  const {bytes}=decodePair(b);
  if(hash(raw)!==m.digest||hash(bytes)!==b.sha256)throw Error("Snapshot mismatch "+key);
  const p=players[key]={...b,session:await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]})};
}
if(warm)for(const name of names)await trial(players,{...warm,name},Math.min(350,ms));
parentPort.on("message",async job=>{
  try{parentPort.postMessage(await trial(players,job,ms));}
  catch(err){parentPort.postMessage({error:err.stack});}
});
parentPort.postMessage("ready");
