import {summarize} from "./node_plot.mjs";
import {order} from "../src/solver/unifiedSearch.js";
import {widths,times} from "./beam_plan.mjs";

function against350(rows){
  const p={win:0,tie:0,loss:0,neitherLegal:0,both:0,gained:0,lost:0,neither:0,
    comboDelta:0,stepsSaved:0,sameCombo:0,sameComboSaved:0,sameSteps:0,sameStepsDelta:0};
  for(const [a,b] of rows){
    const cmp=a.legal&&b.legal?order({priority:a.mode,initTargetCombo:a.target},a,b):+b.legal-+a.legal;
    p[cmp<0?"win":cmp>0?"loss":"tie"]++;
    if(!a.legal&&!b.legal)p.neitherLegal++;
    if(a.success&&b.success){
      p.both++;
      const dc=a.combos-b.combos,ds=b.steps-a.steps;
      p.comboDelta+=dc;p.stepsSaved+=ds;
      if(!dc){p.sameCombo++;p.sameComboSaved+=ds;}
      if(!ds){p.sameSteps++;p.sameStepsDelta+=dc;}
    }else p[a.success?"gained":b.success?"lost":"neither"]++;
  }
  return p;
}
export function curves(blocks){
  const complete=blocks.filter(b=>b.length===widths.length);
  const groups=[];
  for(const filter of ["all","constrained","free"])for(const mode of ["steps","combo"])
    for(const cap of [30,80])for(const ms of times){
      const selected=complete.filter(([a])=>a.mode===mode&&a.cap===cap&&a.ms===ms&&
        (filter==="all"||a.constrained===(filter==="constrained")));
      if(!selected.length)continue;
      // Reuse the node plot's exact comparison axis. Never change saved maxNodes.
      const rows=selected.flat().map(a=>({...a,n:a.beamWidth}));
      const data=summarize(rows,{nodes:widths,fixedMs:ms},"n");
      for(const point of data){
        const pairs=selected.map(block=>[block.find(a=>a.beamWidth===point.x),block.find(a=>a.beamWidth===350)]);
        point.base=against350(pairs);
        point.expanded=pairs.reduce((sum,[a])=>sum+a.expanded,0)/pairs.length;
      }
      groups.push({filter,mode,cap,ms,data});
    }
  return groups;
}

const fmt=n=>n==null?"—":n.toFixed(2);
function chart(groups){
  if(!groups.length)return "<p>等待首組完整的 12 檔配對。</p>";
  const X=x=>68+880*Math.log(x/50)/Math.log(60);
  const scores=groups.flatMap(g=>g.data.map(d=>d.score));
  const lo=Math.max(0,Math.floor((Math.min(...scores,50)-1)/2)*2);
  const hi=Math.min(100,Math.ceil((Math.max(...scores,50)+1)/2)*2);
  const Y=y=>295-240*(y-lo)/(hi-lo);
  const colors=["#106bb5","#09806c","#c45715"];
  let svg='<svg viewBox="0 0 1000 350" role="img" aria-label="各時間的寬度與配對得分">';
  for(let i=0;i<=4;i++){
    const v=lo+i*(hi-lo)/4;
    svg+='<path stroke="#dae3eb" d="M60 '+Y(v)+'H960"/><text x="33" y="'+(Y(v)+5)+'">'+v+'</text>';
  }
  svg+='<path stroke="#8194a6" stroke-dasharray="4 4" d="M60 '+Y(50)+'H960"/>';
  for(const w of widths)svg+='<text x="'+X(w)+'" y="320">'+w+'</text>';
  for(const {ms,data} of groups){
    const color=colors[times.indexOf(ms)];
    svg+='<g fill="'+color+'"><text x="'+(120+times.indexOf(ms)*160)+'" y="24">'+ms/1000+' 秒</text>'+
      '<polyline stroke="'+color+'" stroke-width="2.5" fill="none" points="'+data.map(d=>X(d.x)+','+Y(d.score)).join(' ')+'"/>';
    for(const d of data)svg+='<circle cx="'+X(d.x)+'" cy="'+Y(d.score)+'" r="4"><title>'+ms/1000+' 秒 · '+d.x+' · '+fmt(d.score)+' 分</title></circle>';
    svg+='</g>';
  }
  return svg+'<text x="500" y="346">Beam Width 上限（對數刻度）</text></svg>';
}
function table({ms,data}){
  const best=Math.max(...data.map(d=>d.score));
  const rows=data.map(d=>{
    const p=d.base;
    const cells=[d.x,fmt(d.score),fmt(d.legal),fmt(d.conditions),fmt(d.success),
      [p.win,p.tie,p.loss].join("/"),[p.both,p.gained,p.lost,p.neither].join("/"),
      p.comboDelta,p.stepsSaved,p.sameComboSaved+"/"+p.sameCombo,p.sameStepsDelta+"/"+p.sameSteps,
      fmt(d.passes),Math.round(d.expanded),Math.round(d.p50)+"/"+Math.round(d.p95)];
    return '<tr class="'+(d.score===best?'best':'')+'"><td>'+cells.join('</td><td>')+'</td></tr>';
  });
  return '<h3>'+ms/1000+' 秒 · 每檔 '+data[0].count+' 筆</h3><div><table><thead><tr><th>'+
    ['寬度','得分','合法 %','符石盾 %','達標 %','勝/平/負','達標四格','ΔC','省步','同 C 省步/筆','同步 ΔC/筆','反推輪','正向嘗試','P50/95 ms'].join('</th><th>')+
    '</th></tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
}
export function html({groups,count,total}){
  const panels=[];
  for(const [filter,label] of [['all','全部'],['constrained','有指定要求'],['free','無指定要求']]){
    const subset=groups.filter(g=>g.filter===filter);
    const avg=times.flatMap(ms=>{
      const four=subset.filter(g=>g.ms===ms);
      return four.length===4?[{ms,data:widths.map((x,i)=>({x,score:four.reduce((s,g)=>s+g.data[i].score,0)/4}))}]:[];
    });
    panels.push([label+' · 四組平均',chart(avg)+avg.map(g=>'<p>'+g.ms/1000+' 秒　'+g.data.map(d=>d.x+' → '+fmt(d.score)).join('　')+'</p>').join('')]);
    for(const mode of ['steps','combo'])for(const cap of [30,80]){
      const a=subset.filter(g=>g.mode===mode&&g.cap===cap);
      panels.push([label+' · '+(mode==='steps'?'步數':'消除')+' '+cap+' 步',chart(a)+a.map(table).join('')]);
    }
  }
  return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>V11 Beam Width 邊際效應</title><style>
body{font:15px/1.65 system-ui;color:#17334b;max-width:1220px;margin:3% auto;padding:0 3%;background:#f3f7fa}
svg,table,select{background:white;border-radius:10px}svg{width:100%;text-anchor:middle;font-size:14px}
select{font:inherit;padding:8px;margin:12px 0}div{overflow:auto}table{border-collapse:collapse;white-space:nowrap;width:100%;text-align:right;font-size:13px}
td,th{padding:7px;border-bottom:1px solid #e2eaf0}th{background:#17334b;color:white}.best{background:#d3f6eb}tr:hover{background:#fff3cd}</style>
<h1>Beam Width 與第一名解品質</h1><b>V11 Dynamic · R132 · 50,000 Nodes · ${count} / ${total} · ${count===total?'完成':'中途資料，僅供觀察'}</b>
<p>每條線在同時間內比較 12 檔反推寬度上限。勝 1、平 0.5、負 0，換算百分制。50 分表示平均打平。各時間獨立計分，不能以線條高低判斷加時的效益。正向搜尋保留動態策略。</p>
<details><summary>讀圖與比較分母</summary>只計同盤同種子同模式同步限的完整區塊，四組等權。中途各組進度可能不同。無合法見證輸給合法解，雙方無見證算平。符石盾不含首消，完整達標含首消目標。表格勝平負與達標四格均對同時間 350，四格依序皆達標、只本檔、只 350、皆未。ΔC 和省步為共同達標的累計，正值為改善。等 C 與等步另列分母。綠底為樣本最高分，需同看達標損失。耗時為預熱後搜尋，不含回放與繪圖。</details>
<select aria-label="盤群與模式" onchange="document.querySelectorAll('section').forEach((s,i)=>s.hidden=i!==this.selectedIndex)">${panels.map(([name])=>'<option>'+name+'</option>').join('')}</select>
${panels.map(([,body],i)=>'<section '+(i?'hidden':'')+'>'+body+'</section>').join('')}</html>`;
}
