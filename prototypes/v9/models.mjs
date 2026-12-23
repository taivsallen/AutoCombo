import {read,validate as v8} from "../v8/models.mjs";
import {digest} from "../v7/models.mjs";
export {base,baseDigest,pinned,open,read} from "../v8/models.mjs";

export function validate(m){
  if(m.engine!=="V9")throw Error("Expected V9");
  v8({...m,engine:"V8"});
  const [w,b,v,c]=m.keep??[];
  const vec=(x,n)=>Array.isArray(x)&&x.length===n&&x.every(Number.isFinite);
  if(!Array.isArray(w)||w.length!==16||!w.every(x=>vec(x,40))||!vec(b,16)||
      v?.length!==1||!vec(v[0],16)||!vec(c,1)||!Number.isFinite(m.keepTrust)||
      m.keepTrust<0||m.keepTrust>1)throw Error("Invalid retention head");
  return m;
}
export function retention(m,x){
  const [w,b,v,c]=m.keep;
  let score=c[0];
  for(let i=0;i<16;i++){
    let h=b[i];
    for(let j=0;j<40;j++)h+=x[j]*w[i][j];
    if(h>0)score+=h*v[0][i];
  }
  return score;
}
export function r20(){
  const m=v8(read("prototypes/v9/frozen/r20.json"));
  if(digest(m)!=="bccb01bf2db7263615c0e33a4df09640f26d02aa98c9393ae65fab37b91a93de")throw Error("R20 snapshot mismatch");
  return m;
}
// V8 trained unobserved outcomes with weight .15. Undo the odds shift
// exactly once in logit space. Both active controls use the same trust.
export function active(m,correct=true,weight=.38){
  if(m.engine!=="V8"||m.round!==20||m.trust[1]!==0)throw Error("Expected original R20");
  const b=structuredClone(m);
  b.trust[1]=weight;
  if(correct)b.weights[3][1]+=Math.log(.15);
  return b;
}
