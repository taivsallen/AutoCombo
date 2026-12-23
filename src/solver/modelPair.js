// A single response prevents a promotion between fetching the two networks.
export function decodePair(pair){
  const vector=(x,n)=>Array.isArray(x)&&x.length===n&&x.every(Number.isFinite);
  const matrix=(x,n,m)=>Array.isArray(x)&&x.length===n&&x.every(row=>vector(row,m));
  const [hidden,bias,out,base]=pair?.value??[];
  if(pair?.version!==1||!Number.isSafeInteger(pair.round)||pair.round<0||
      !matrix(hidden,24,20)||!vector(bias,24)||!matrix(out,3,24)||!vector(base,3)||
      typeof pair.onnx!=="string"||!pair.onnx)throw Error("Invalid V5.1 champion");
  return {round:pair.round,valueModel:pair.value,bytes:Uint8Array.from(atob(pair.onnx),c=>c.charCodeAt(0))};
}
