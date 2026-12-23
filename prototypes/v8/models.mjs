import {read,digest,baseDigest,validate as residual} from "../v7/models.mjs";
export function base(){
  const b=read("prototypes/v8/frozen/r132.json");
  if(digest(b)!==baseDigest)throw Error("R132 snapshot changed");
  return b;
}
export {open,read,baseDigest} from "../v7/models.mjs";
const hashes={52:"b79541513e1d1252e5fab2bbe1601a46666debd4cf016919c78f8e11cca36804",
  159:"97f890f5cf0d83d54dca5a9c246ddb3ccbeeab6a206852aa735a3fc7b8f6945a"};
export function pinned(n){
  const b=residual(read("prototypes/v8/frozen/r"+n+".json"));
  if(b.round!==n||digest(b)!==hashes[n])throw Error("V7 snapshot changed");
  return b;
}
export function validate(m){
  const vec=(x,n)=>Array.isArray(x)&&x.length===n&&x.every(Number.isFinite);
  const mat=(x,n,k)=>Array.isArray(x)&&x.length===n&&x.every(a=>vec(a,k));
  const [w,b,v,c]=m.weights??[];
  if(m.base!==baseDigest||m.engine!=="V8"||!Number.isInteger(m.round)||
    !mat(w,24,40)||!vec(b,24)||!mat(v,9,24)||!vec(c,9)||
    !vec(m.trust,5)||m.trust.some(t=>t<0||t>1))throw Error("Invalid V8 snapshot");
  return m;
}
