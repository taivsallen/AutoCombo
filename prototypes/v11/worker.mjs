import {parentPort,workerData} from "node:worker_threads";
import {join} from "node:path";
import {open,read,validate} from "../v10/models.mjs";
import {execute} from "./tasks.mjs";
import {context} from "./core.mjs";
import {beam} from "./beam.mjs";
const {dir,boards}=workerData;
const m=validate(read(join(dir,"r15.json"))),p=await open(read(join(dir,"r132.json")));
const warm=context(boards[0].o);
beam(warm,{value:p.value,nodes:128});
if(workerData.warmup){
  for(const arm of ["r132","v10"])await execute({stage:1,index:0,id:boards[0].o.id,
    cap:30,seed:4099,ms:350,arm},boards,p,m);
}
parentPort.on("message",async({job,reference,branchFile})=>{
  try{
    const result=await execute(job,boards,p,m,reference,()=>read(branchFile).result);
    parentPort.postMessage({result});
  }catch(err){parentPort.postMessage({error:err.stack});}
});
parentPort.postMessage({ready:true});
