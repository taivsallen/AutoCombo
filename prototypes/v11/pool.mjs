import {parentPort} from "node:worker_threads";
import {context} from "./core.mjs";
import {beam} from "./beam.mjs";
parentPort.once("message",boards=>parentPort.postMessage(boards.map(o=>{
  const {expanded,best,ms}=beam(context(o),{nodes:30000});
  return {id:o.id,expanded,best,ms};
})));
parentPort.postMessage("ready");
