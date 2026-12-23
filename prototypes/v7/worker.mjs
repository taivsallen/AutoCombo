import {readFileSync} from "node:fs";
import {join} from "node:path";
import {workerData,parentPort} from "node:worker_threads";
import * as ort from "onnxruntime-web/wasm";
import {decodePair} from "../../src/solver/modelPair.js";
import {hash} from "../unified/routes/fixtures.mjs";
import {openSpatial} from "../v62/spatial.mjs";
import {validate} from "./models.mjs";
import {trial,names} from "./suite.mjs";

const {dir,models,ms,warm}=workerData;
ort.env.wasm.numThreads=1;
ort.env.logLevel="error";
const players={};
for(const [key,m] of Object.entries(models)){
  const raw=readFileSync(join(dir,key+".json"));
  const b=JSON.parse(raw);
  if(key==="v7"){
    if(hash(raw)!==m.digest)throw Error("Snapshot mismatch");
    players.v7=validate(b);continue;
  }
  const {bytes}=decodePair(b);
  if(hash(raw)!==m.digest||hash(bytes)!==b.sha256)throw Error("Snapshot mismatch "+key);
  const p=players[key]={...b,session:await ort.InferenceSession.create(bytes,{executionProviders:["wasm"]})};
  if(key==="r32"&&b.trust>0)p.cnn=await openSpatial(b.spatial);
}
if(warm)for(const name of names)await trial(players,{...warm,name},Math.min(350,ms));
parentPort.on("message",async job=>{
  try{parentPort.postMessage(await trial(players,job,ms));}
  catch(err){parentPort.postMessage({error:err.stack});}
});
parentPort.postMessage("ready");
