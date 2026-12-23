import { runV11 } from "./v11.js";

self.onmessage = async ({data}) => {
  try {
    const progress = value => self.postMessage({type:"progress", progress:value});
    const result = await runV11(data,progress);
    self.postMessage({type:"done", result});
  } catch (error) {
    self.postMessage({type:"error", message:error.message});
  }
};
