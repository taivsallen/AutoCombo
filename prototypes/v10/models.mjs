import {baseDigest} from "../v9/models.mjs";
export {base,open,read,pinned,r20} from "../v9/models.mjs";
export function validate(m){
  const vec=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
  const [w,b,v,c]=m.weights??[];
  if(m.engine!=="V10"||m.base!==baseDigest||!Number.isInteger(m.round)||m.round<0||
     !Number.isFinite(m.trust)||m.trust<0||m.trust>1||w?.length!==12||!w.every(r=>vec(r,32))||
     !vec(b,12)||v?.length!==1||!vec(v[0],12)||!vec(c,1))throw Error("Invalid V10 model");
  return m;
}
export function score(m,x){
  const [w,b,v,c]=m.weights;
  let z=c[0];
  for(let i=0;i<12;i++){
    let h=b[i];
    for(let j=0;j<32;j++)h+=w[i][j]*x[j]/32;
    z+=Math.max(0,h)*v[0][i];
  }
  return z;
}
