import {baseDigest} from "../v9/models.mjs";
import {size} from "./spatial.mjs";
export {size,input,forward} from "./spatial.mjs";
export {base,open,read} from "../v10/models.mjs";
export function validate(m){
  const vec=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
  const mat=(a,n,k)=>Array.isArray(a)&&a.length===n&&a.every(r=>vec(r,k));
  const [w,b,v,c]=m.weights??[];
  if(m.engine!=="V11"||m.base!==baseDigest||!Number.isInteger(m.round)||m.round<0||
    !Number.isFinite(m.trust)||m.trust<0||m.trust>1||!mat(w,32,size)||!vec(b,32)||
    !mat(v,4,32)||!vec(c,4))throw Error("Invalid V11 model");
  return m;
}
