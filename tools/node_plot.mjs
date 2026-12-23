import {order} from "../src/solver/unifiedSearch.js";

const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const fmt=(x,n=1)=>x==null?"—":x.toFixed(n);
const label=x=>x>=1000?x/1000+"k":String(x);
function compare(a,b){
  if(!a.legal||!b.legal)return +b.legal-+a.legal;
  return order({priority:a.mode,initTargetCombo:a.target},a,b);
}
// Only complete matched blocks enter the comparison, even during resume.
export function summarize(rows,cfg,axis){
  const grid=axis==="n"?cfg.nodes:cfg.times;
  const groups=new Map();
  for(const row of rows){
    if(axis==="n"?row.ms!==cfg.fixedMs:row.n!==cfg.fixedNodes)continue;
    const id=row.i+"-"+row.rep;
    if(!groups.has(id))groups.set(id,new Map());
    groups.get(id).set(row[axis],row);
  }
  const blocks=[...groups.values()].filter(g=>grid.every(x=>g.has(x)));
  if(!blocks.length)return [];
  return grid.map((x,k)=>{
    const list=blocks.map(g=>g.get(x)),ok=list.filter(a=>a.success);
    let wins=0,loss=0,score=0;
    const shorter=[],combo=[];
    for(const [i,g] of blocks.entries()){
      const a=list[i],b=g.get(grid[k-1]);
      for(const v of grid)if(v!==x)score+=1-Math.sign(compare(a,g.get(v)));
      if(!b)continue;
      const d=compare(a,b);
      if(d<0)wins++;if(d>0)loss++;
      if(a.success&&b.success){
        combo.push(a.combos-b.combos);
        if(a.combos===b.combos)shorter.push(b.steps-a.steps);
      }
    }
    const ms=list.map(a=>a.elapsed).sort((a,b)=>a-b),count=list.length;
    return {x,count,score:50*score/count/(grid.length-1),success:100*ok.length/count,
      conditions:100*list.filter(a=>a.conditions).length/count,legal:100*list.filter(a=>a.legal).length/count,
      combos:mean(ok.map(a=>a.combos)),steps:mean(ok.map(a=>a.steps)),
      p50:ms[Math.ceil(count*.5)-1],p95:ms[Math.ceil(count*.95)-1],
      passes:mean(list.map(a=>a.passes)),wins,loss,draw:count-wins-loss,
      delta:mean(combo),saved:mean(shorter),same:shorter.length,both:combo.length};
  });
}
function recommend(data,gap){
  const best=key=>Math.max(...data.map(d=>d[key]));
  // Guard hard conditions and full hits separately from paired solution quality.
  return data.find(d=>d.legal===best("legal")&&d.legal>0&&
    ["conditions","success","score"].every(key=>d[key]>=best(key)-gap));
}

function chart(data,title,axis){
  const w=1000,h=354,x=i=>65+i*860/(data.length-1),y=v=>268-2.02*v;
  const lines=[["score","配對得分","#0d766b"],["success","完整達標率","#c05a18"],["conditions","符石與盾達成率","#4355ad"]];
  const fast=recommend(data,5),high=recommend(data,1);
  const tag=d=>d?label(d.x)+(axis==="n"?" nodes":" ms"):"無符合點";
  const svg=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 354" width="'+w+'" height="'+h+'" font-family="Microsoft JhengHei,system-ui,sans-serif" font-size="14" fill="#22334a">',
    '<rect width="100%" height="100%" fill="white" rx="16"/>',
    '<text x="28" y="32" font-size="18" font-weight="700">'+title+'</text>'];
  for(let v=0;v<=100;v+=20)svg.push('<path stroke="#e4e8ef" d="M56 '+y(v)+'h886"/><text x="43" text-anchor="end" y="'+(y(v)+5)+'">'+v+'</text>');
  data.forEach((d,i)=>{
    svg.push('<text text-anchor="middle" x="'+x(i)+'" y="290">'+label(d.x)+'</text>');
    if(d===fast||d===high)svg.push('<path stroke="#53627b" stroke-dasharray="4 5" d="M'+x(i)+' 53V268"/>');
  });
  lines.forEach(([key,text,color],j)=>{
    svg.push('<text x="'+(550+135*j)+'" y="32" fill="'+color+'" font-weight="700">● '+text+'</text>',
      '<polyline fill="none" stroke="'+color+'" stroke-width="2.8" points="'+data.map((d,i)=>x(i)+","+y(d[key])).join(" ")+'"/>');
    data.forEach((d,i)=>svg.push('<circle fill="'+color+'" cx="'+x(i)+'" cy="'+y(d[key])+'" r="4"><title>'+text+' '+fmt(d[key])+'% · '+d.x+'</title></circle>'));
  });
  svg.push('<text x="55" y="330">快速候選　'+tag(fast)+'　　　高品質候選　'+tag(high)+'</text><text x="940" text-anchor="end" y="330">'+data[0].count+' 組配對 · '+(axis==="n"?"單輪 maxNodes":"限時 ms")+'</text></svg>');
  return svg.join("");
}
function table(data){
  return '<div class="scroll"><table><thead><tr>'+["設定","合法 %","符石盾 %","達標 %","得分","P50 ms","P95 ms","反推輪","Combo","步數","較前檔 勝／和／負","Δ Combo (盤)","同 C 省步 (盤)"].map(t=>"<th>"+t+"</th>").join("")+'</tr></thead><tbody>'+
  data.map((d,i)=>"<tr>"+[d.x,...[d.legal,d.conditions,d.success,d.score,d.p50,d.p95,d.passes].map(v=>fmt(v)),fmt(d.combos,2),fmt(d.steps,2),
    i?[d.wins,d.draw,d.loss].join(" / "):"—",fmt(d.delta,2)+" ("+d.both+")",fmt(d.saved,2)+" ("+d.same+")"].map(v=>"<td>"+v+"</td>").join("")+"</tr>").join("")+"</tbody></table></div>";
}
export function report(rows,cfg,save){
  const sections=[],stats=[];
  const total=cfg.indices.length*cfg.reps*4*(cfg.nodes.length+cfg.times.length-1);
  const warning=cfg.kind==="pilot"?"小樣本試跑，僅供驗證流程":cfg.kind==="quick"?"初篩，請用完整測試確認":"完整規格";
  for(const mode of ["steps","combo"])for(const cap of [30,80])for(const filter of ["all","constrained","free"]){
    const list=rows.filter(r=>r.mode===mode&&r.cap===cap&&(filter==="all"||r.constrained===(filter==="constrained")));
    const title=(mode==="steps"?"步數":"消除")+" · "+cap+" 步 · "+({all:"全部",constrained:"有指定需求",free:"無指定需求"})[filter];
    let body="";
    for(const axis of ["n","ms"]){
      const data=summarize(list,cfg,axis);
      if(!data.length)continue;
      const caption=axis==="n"?"固定 "+cfg.fixedMs+" ms":"固定 "+label(cfg.fixedNodes)+" nodes";
      const svg=chart(data,title+" · "+caption,axis);
      save([mode,cap,filter,axis].join("-")+".svg",svg);
      stats.push({mode,cap,filter,axis,fast:recommend(data,5)?.x??null,high:recommend(data,1)?.x??null,data});
      body+=svg+table(data);
    }
    if(body)sections.push({title,body});
  }
  save("summary.json",JSON.stringify(stats,null,2));
  save("plot.html",`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>V11 搜尋邊際效應</title><style>body{font:15px/1.65 system-ui,sans-serif;color:#203147;background:#f3f6fa;margin:24px auto;padding:0 16px;max-width:1220px}svg{display:block;width:100%;height:auto;margin:22px 0 8px}select{padding:9px;font-size:16px;border-radius:8px}.scroll{overflow:auto}table{border-collapse:collapse;font-size:13px;background:white;width:100%;white-space:nowrap;text-align:right}th,td{padding:6px;border-bottom:1px solid #e4e8ef}th{background:#203147;color:white}tr:hover{background:#dcf7ef}summary{cursor:pointer}b{color:#0d766b}</style>
  <h1>V11 搜尋邊際效應</h1><b>${warning} · ${rows.length} / ${total} · R132 · 寬度 ${cfg.beamWidth}</b>
  <p>快速與高品質候選分別容許落後 5、1 個百分點。每條曲線獨立比較，兩個建議值不能直接拼成已驗證的組合。</p>
  <details><summary>如何讀圖與判斷收益</summary>
  <p>每盤只比第一名。相同盤面、種子、模式及步限互相比賽，沿用 Web 排序，勝 1 分、平 0.5 分、敗 0 分後換算成百分制。得分 50 表示平均打平。完整達標包含首消目標，符石盾達成率不含首消目標。無解計零，僅完整配對納入圖表。</p>
  <p>候選取合法率最高、符石盾達成率、完整達標率及配對得分均落在各自最佳值容差內的最小設定。無符合點時顯示空缺。這是樣本內門檻，不能證明全域最優或統計等效。觀察後續各檔的勝負及收益是否持續接近零。</p>
  <p>時間是預熱後單次搜尋，不含載入、回放驗證及繪圖。反推輪為完成輪次，maxNodes 為基準配額，部分輪次會加倍。Combo 和步數只平均完整達標解。較前檔的 Δ Combo 比雙方完整達標的盤，同 C 省步再限制相同總 Combo，正值為改善。括號為配對數。k 代表千。</p></details>
  <select aria-label="模式與步數" onchange="document.querySelectorAll('section').forEach((s,i)=>s.hidden=i!==this.selectedIndex)">${sections.map(s=>"<option>"+s.title+"</option>").join("")}</select>
  ${sections.map((s,i)=>"<section "+(i?"hidden":"")+">"+s.body+"</section>").join("")||"等待完成第一組配對"}</html>`);
}
