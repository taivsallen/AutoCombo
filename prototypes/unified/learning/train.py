"""Local GPU trainer. Only the training_runs directory receives model artifacts."""
import argparse
import base64
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import msvcrt

ROOT = Path(__file__).resolve().parents[3]
os.chdir(ROOT)
sys.path.insert(0, str(ROOT))
SOURCE = Path("training_runs/unified_v2")
LEGACY = Path("training_runs/unified_v3")
V64 = os.environ.get("COMBO_ENGINE")=="v64"
V63 = V64 or os.environ.get("COMBO_ENGINE")=="v63"
V62 = V63 or os.environ.get("COMBO_ENGINE")=="v62"
V61 = V62 or os.environ.get("COMBO_ENGINE")=="v61"
V6 = V61 or os.environ.get("COMBO_ENGINE")=="v6"
BASE = Path("training_runs/v64") if V64 else Path("training_runs/v63") if V63 else Path("training_runs/v62") if V62 else Path("training_runs/v61") if V61 else Path("training_runs/v6") if V6 else LEGACY
ENGINE = "V6.4" if V64 else "V6.3" if V63 else "V6.2" if V62 else "V6.1" if V61 else "V6" if V6 else "V5.1"
CHAMPION = BASE/("champion.json" if V6 else "v51.json")
CANDIDATE = BASE/("candidate.json" if V6 else "candidate-v51.json")
SCRIPTS = Path("prototypes/unified/learning")
BASE.mkdir(exist_ok=True, parents=True)
parser = argparse.ArgumentParser()
parser.add_argument("--once", action="store_true", help="finish one round then stop")
parser.add_argument("--status", action="store_true", help="display last saved progress")
parser.add_argument("--nodes",type=int,default=5000,help="equal beam budget per trial (default 5000)")
args = parser.parse_args()
if not 1000<=args.nodes<=1000000:
    parser.error("--nodes must be in 1000..1000000")
os.environ["COMBO_NODES"]=str(args.nodes)
if args.status:
    if not (BASE/"progress.json").exists():
        print("No saved progress for",ENGINE)
    for file in ["progress.json","best.json"]:
        if (BASE/file).exists():
            snapshot=json.loads((BASE/file).read_text(encoding="utf8"))
            if V61 and snapshot.get("teacher"):
                snapshot["teacher"].pop("table",None)
            print(file, json.dumps(snapshot,indent=2))
    sys.exit(0)
lock = (BASE/"trainer.lock").open("a+b")
lock.seek(0)
try:
    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
except OSError:
    sys.exit("A trainer is already running. Use train.cmd --status.")
print("Loading PyTorch and checking CUDA ...")
import numpy as np
import torch
import torch.nn.functional as F
import onnx
import onnxruntime as ort
from paired import bundle, initial_value, fit_value
from train_policy_value_target import PolicyValueTargetNet

if not torch.cuda.is_available():
    sys.exit("CUDA is unavailable in Python 3.9. Training was not started.")
gpu = torch.cuda.get_device_name(0)
print(f"GPU: {gpu} | CUDA {torch.version.cuda} | PyTorch {torch.__version__}")
DIM = 882
LAST = BASE/"last.pt"
BEST = BASE/"best.pt"

def replace(tmp,path):
    # A Windows scanner or concurrent status read can briefly lock a file.
    for attempt in range(30):
        try:
            os.replace(tmp,path)
            return
        except PermissionError:
            if attempt==29:
                raise
            time.sleep(0.2)

def atomic(path, value):
    tmp = path.with_suffix(path.suffix + ".tmp")
    if path.suffix == ".pt":
        torch.save(value, tmp)
    else:
        tmp.write_text(json.dumps(value, indent=2),encoding="utf8")
    replace(tmp,path)

def load(path):
    return torch.load(path,map_location="cpu",weights_only=True)

def progress(label,n,total,msg=""):
    length = 22
    done = n*length//total
    print(f"\r{label} [{'#'*done}{'-'*(length-done)}] {n}/{total} {100*n/total:5.1f}% {msg}   ",
          end="\n" if n==total else "",flush=True)

def node(mode,number,model,*other,network=None):
    cmd = ["node",str(SCRIPTS/"cycle.mjs"),mode,str(number),str(model),*map(str,other)]
    if mode=="gate":
        cmd = ["node","prototypes/v51/duel.mjs","gate",str(model),*map(str,other)]
        if V6:
            cmd.append(str(BASE/"baseline.json"))
    with subprocess.Popen(cmd,stdout=subprocess.PIPE,stdin=subprocess.PIPE,text=True,encoding="utf8") as p:
        result = None
        batches=0
        try:
            for line in p.stdout:
                if line.startswith("GPU "):
                    x=np.frombuffer(base64.b64decode(line[4:]),dtype="<f4").reshape(-1,DIM).copy()
                    with torch.inference_mode():
                        policy,value,*_=network(torch.from_numpy(x).cuda())
                        output=torch.cat([policy,value],dim=1).cpu().numpy()
                    p.stdin.write(base64.b64encode(output.tobytes()).decode()+"\n")
                    p.stdin.flush()
                    batches+=1
                    if batches%8==0:
                        progress("GPU MCTS",batches,64)
                elif line.startswith("PROBE "):
                    print("\nAllocation",line[6:].strip(),"| 3 seconds",flush=True)
                elif line.startswith("STEP "):
                    _,i,n=line.split()
                    progress(mode,int(i),int(n))
                    if mode=="gate" or int(i)%10==0 or i==n:
                        atomic(BASE/"progress.json",dict(round=number,phase=mode,done=int(i),count=int(n),gpu=gpu))
                else:
                    result=json.loads(line)
        except BaseException:
            p.terminate()
            raise
        if p.wait()!=0 or not result:
            raise RuntimeError("Teacher or validation failed")
        if mode=="teach":
            print("Boards {total} | solved {solved} | hard {hard} | breakthroughs {breakthrough} | pairs {pairs}".format(**result))
            print("Curriculum {level} -> {nextLevel} | GPU batches".format(**result),batches)
            if V6:
                if V62:
                    print("Spatial training pairs",result["spatialPairs"])
                if V64:
                    print("Verified continuation labels",result["labels"])
                print("Tree branches",result["branches"],"| extra boards",result["focus"],"| allocation trials",result["probes"])
        else:
            for cap,bucket in result.items():
                for key in (["v51","champion"] if V6 else ["pure","champion"]):
                    print(f"{cap} steps vs {key} | "+"W {wins} D {ties} L {losses} | solved {candidate} vs {baseline} | combo delta {comboDelta} | saved {saved} moves".format(**bucket[key]))
                print("Avg combo {meanCombo:.2f} | steps {meanSteps:.2f}".format(**bucket))
        return result

def data(name,folder=BASE):
    matrix=np.fromfile(folder/name,dtype="<f4").reshape(-1,DIM+65)
    assert len(matrix) and np.isfinite(matrix).all()
    return torch.from_numpy(matrix).cuda()

def loss_of(model,batch,measure=False):
    action,value,board,clear=model(batch[:,:DIM])
    labels=batch[:,DIM:]
    direction=labels[:,0].long()
    target=labels[:,5:35].long()
    imitation=F.cross_entropy(action,direction,reduction="none")
    weight=0.25+0.75*labels[:,3]
    loss=(imitation*weight).sum()/weight.sum()
    loss+=F.smooth_l1_loss(value[:,:2],labels[:,1:3])
    loss+=F.mse_loss(value[:,2],labels[:,3])+F.smooth_l1_loss(value[:,3],labels[:,4])
    loss+=1.5*F.cross_entropy(board.transpose(1,2),target)+0.2*F.binary_cross_entropy_with_logits(clear,labels[:,35:])
    if not measure:
        return loss
    top3=(action.topk(3).indices==direction[:,None]).any(1).float().mean().item()
    goal=(board.argmax(2)==target).float().mean().item()
    return dict(loss=loss.item(),top1=(action.argmax(1)==direction).float().mean().item(),
                top3=top3,goal=goal,value_mae=(value-labels[:,1:5]).abs().mean().item(),
                score=top3+0.25*goal)

def export(state,path,valid):
    net=PolicyValueTargetNet(DIM)
    net.load_state_dict(state)
    net.eval()
    tmp=path.with_suffix(".tmp.onnx")
    names=["policy_logits","value_vector","target_board_logits","target_clear_logits"]
    torch.onnx.export(net,torch.zeros((1,DIM)),str(tmp),opset_version=17,
                      input_names=["state_features"],output_names=names,
                      dynamic_axes={k:{0:"batch"} for k in ["state_features",*names]})
    onnx.checker.check_model(str(tmp))
    x=valid[:32,:DIM].cpu().contiguous()
    outputs=ort.InferenceSession(str(tmp),providers=["CPUExecutionProvider"]).run(None,{"state_features":x.numpy()})
    with torch.no_grad():
        for a,b in zip(outputs,net(x)):
            np.testing.assert_allclose(a,b.numpy(),atol=1e-4,rtol=1e-4)
    replace(tmp,path)

def main():
    if not all((SOURCE/f"part{i}.json").exists() for i in range(3)):
        print("Generating initial 2000 boards ...")
        subprocess.run(["node",str(SCRIPTS/"generate.mjs")],check=True)
    if not all((SOURCE/name).exists() for name in ["data.json","train.bin","valid.bin","test.bin"]):
        subprocess.run(["node",str(SCRIPTS/"prepare.mjs")],check=True)
    base,valid=data("train.bin",SOURCE),data("valid.bin",SOURCE)
    torch.manual_seed(20261217)
    net=PolicyValueTargetNet(DIM).cuda()
    opt=torch.optim.AdamW(net.parameters(),lr=0.001,weight_decay=0.0001)
    state=load(LAST) if LAST.exists() else {"round":1,"epoch":0,"total":0,"best":None}
    if "weights" in state:
        net.load_state_dict(state["weights"])
        opt.load_state_dict(state["optimizer"])
        print("Resumed",state["round"],"epoch",state["epoch"],"total",state["total"])
    best=load(BEST) if BEST.exists() else None
    if V6 and not best:
        seed=json.loads((LEGACY/"v51.json").read_text())
        best=load(LEGACY/"best.pt")
        if V64 and (seed["round"] != 132 or seed != json.loads(Path("training_runs/v63/baseline.json").read_text())):
            raise RuntimeError("V6.4 requires the original V5.1 R132 seed")
        if seed["round"]!=best["round"]:
            raise RuntimeError("V5.1 is changing champions. Retry after promotion completes.")
        atomic(BASE/"baseline.json",seed)
        memory=json.loads((LEGACY/"memory.json").read_text()) if (LEGACY/"memory.json").exists() else {"entries":[]}
        atomic(BASE/"seed-memory.json",memory)
        best.update(round=0,source_round=seed["round"],value=seed["value"])
        atomic(BEST,best)
        print(ENGINE,"initialized from frozen V5.1 round",seed["round"])
    if not best and (SOURCE/"best.pt").exists() and not LAST.exists():
        best=load(SOURCE/"best.pt")
        print("Seeding from v2 champion round",best["round"])
        best["source_round"]=best["round"]
        best["round"]=0
        atomic(BEST,best)
    if best and not LAST.exists():
        net.load_state_dict(best["weights"])
    def publish(best):
        export(best["weights"],BASE/"best.onnx",valid)
        atomic(BASE/"best.json",{k:v for k,v in best.items() if k not in ("weights","value","horizon","table","spatial","spatial_weights","student","legacy","legacy_weights")})
        atomic(CHAMPION,bundle(BASE/"best.onnx",best))
    if best:
        if "value" not in best:
            best["value"]=initial_value()
        publish(best)
    while True:
        r=state["round"]
        epochs=20 if not best else 3 if V63 else 5
        print(f"Round {r} | previous epochs {state['total']} | Ctrl+C to stop")
        if not state.get("ready"):
            state["nodes"]=args.nodes
            os.environ["COMBO_NODES"]=str(args.nodes)
            if best:
                teacher=PolicyValueTargetNet(DIM).cuda()
                teacher.load_state_dict(best["weights"])
                state["teachers"]=node("teach",r,BASE/"best.onnx",network=teacher.eval())
                del teacher
            state["ready"]=True
            atomic(LAST,state)
        os.environ["COMBO_NODES"]=str(state["nodes"])
        pairs=data("pairs.bin").reshape(-1,2,DIM+65) if state.get("teachers",{}).get("pairs") else None
        policies=None
        if state.get("teachers",{}).get("policies"):
            rows=np.fromfile(BASE/"policies.bin",dtype="<f4").reshape(-1,DIM+8)
            assert np.isfinite(rows).all() and np.allclose(rows[:,DIM:].sum(1),1)
            policies=torch.from_numpy(rows).cuda()
            print("MCTS visit targets",len(policies))
        replay=[data(p.name) for p in sorted(BASE.glob("replay-*.bin"))]
        dataset=torch.cat([base,*replay])
        print(f"{len(dataset)} training states | {len(valid)} validation states")
        for e in range(state["epoch"]+1,epochs+1):
            net.train()
            torch.manual_seed(20261217+state["total"])
            for g in opt.param_groups:
                g["lr"]=0.001 if not best else 0.00015
            batches=torch.randperm(len(dataset),device="cuda").split(256)
            total=0
            for i,ids in enumerate(batches,1):
                opt.zero_grad(set_to_none=True)
                loss=loss_of(net,dataset[ids])
                if pairs is not None and i%4==0:
                    duel=pairs[torch.randint(len(pairs),(16,),device="cuda")].flatten(0,1)
                    logits=net(duel[:,:DIM])[0].log_softmax(1)
                    scores=logits.gather(1,duel[:,DIM:DIM+1].long()).reshape(-1,2)
                    loss+=0.15*F.softplus(scores[:,1]-scores[:,0]).mean()
                if policies is not None and i%2==0:
                    visits=policies[torch.randint(len(policies),(32,),device="cuda")]
                    loss+=0.1*F.cross_entropy(net(visits[:,:DIM])[0],visits[:,DIM:])
                loss.backward()
                torch.nn.utils.clip_grad_norm_(net.parameters(),1.0,error_if_nonfinite=True)
                opt.step()
                total+=loss.item()
                if i%10==0 or i==len(batches):
                    progress(f"R{r} E{e}/{epochs}",i,len(batches),f"loss {total/i:.4f}")
            net.eval()
            with torch.no_grad():
                metrics=loss_of(net,valid,True)
            print("  valid top3 {top3:.2%} | board {goal:.2%} | score {score:.4f}".format(**metrics))
            if e==epochs:
                state["best"]=dict(weights=copy.deepcopy(net.state_dict()),metrics=metrics,epoch=e,round=r)
            state.update(epoch=e,total=state["total"]+1,weights=net.state_dict(),optimizer=opt.state_dict())
            atomic(LAST,state)
            atomic(BASE/"progress.json",dict(round=r,epoch=e,total=state["total"],gpu=gpu,validation=metrics))
        candidate=state["best"]
        if V6 and not V64:
            candidate["table"]=state["teachers"]["table"]
        if not state.get("value_ready"):
            fit_value(BASE,state,best,progress)
            atomic(LAST,state)
        if V61 and not V64:
            candidate["horizon"]=state["horizon"]
        if V62:
            candidate.update(spatial=state["spatial"],spatial_weights=state["spatial_weights"])
        if V64:
            candidate.update(engine=ENGINE,trust=state["trust"])
        elif V63:
            candidate.update(engine=ENGINE,**{k:state[k] for k in ("legacy","legacy_weights","student","trust")})
        candidate["value"]=state["value"]
        candidate["value_metrics"]=state["value_metrics"]
        export(candidate["weights"],BASE/"candidate.onnx",valid)
        atomic(CANDIDATE,bundle(BASE/"candidate.onnx",candidate))
        from selection import qualifies_timed
        if best and best["round"]!=r:
            if V63:
                from selection import screen_pass
                print("Screen | 550 ms | 4 regression + 4 rotating boards x 2 caps")
                gate=node("gate",r,CHAMPION,CANDIDATE,BASE/f"screen-{r}.json")
                state["gate_phase"]="screen"
                promote=False
                if screen_pass(gate) or r%4==0:
                    print("Timed gate | 3000 ms | 2 regression + 2 rotating boards x 2 caps")
                    gate=node("gate",r,CHAMPION,CANDIDATE,BASE/f"timed-{r}.json")
                    state["gate_phase"]="timed"
                    if qualifies_timed(gate):
                        print("Confirmation | 3000 ms | disjoint boards and alternate seed" if V64 else "Confirmation | 3000 ms | alternate seed and order")
                        gate=node("gate",r,CHAMPION,CANDIDATE,BASE/f"repeat-{r}.json")
                        state["gate_phase"]="repeat"
                        promote=qualifies_timed(gate)
            else:
                print("Timed gate | 3000 ms per solver | 8 held-out boards x 2 caps")
                gate=node("gate",r,CHAMPION,CANDIDATE,BASE/f"timed-{r}.json")
                promote=qualifies_timed(gate)
            state["gate"]=gate
            atomic(LAST,state)
        else:
            gate=state.get("gate",{})
            promote=True
        if promote:
            best=candidate
            atomic(BEST,best)
            publish(best)
        print("Champion selected" if promote else "Champion retained", "round",best["round"])
        if V6:
            candidate_pair=bundle(BASE/"candidate.onnx",candidate)
            candidate_pair.update(gate_phase=state.get("gate_phase","timed"),promoted=promote,champion=best["round"])
            if V63 and promote:
                atomic(BASE/f"champion-{r}.json",candidate_pair)
            atomic(BASE/"tested.json",candidate_pair)
        phase=state.get("gate_phase","timed")
        event=dict(engine=ENGINE,value=state["value_metrics"],gate_phase=phase,budget_ms=550 if phase=="screen" else 3000,round=r,total=state["total"],gpu=gpu,nodes=state["nodes"],peak_bytes=torch.cuda.max_memory_allocated(),
                   validation=candidate["metrics"],gate=gate,promoted=promote,teacher=state.get("teachers"))
        history=BASE/"history.jsonl"
        if not history.exists() or not any(json.loads(line)["round"]==r for line in history.read_text(encoding="utf8").splitlines()[-1:]):
            with history.open("a",encoding="utf8") as f:
                f.write(json.dumps(event)+"\n")
        # Keep optimizer continuity, periodically branch from the champion after stagnation.
        if not promote and (r-best["round"])%4==0:
            net.load_state_dict(best["weights"])
            opt.state.clear()
            state["value"]=best["value"]
            state["value_optimizer"]=None
            state["horizon"]=best.get("horizon")
            state["legacy_weights"]=best.get("legacy_weights")
            state["spatial_weights"]=best.get("spatial_weights")
        state=dict(round=r+1,epoch=0,total=state["total"],weights=net.state_dict(),optimizer=opt.state_dict(),best=None,
                   value=state["value"],value_optimizer=state["value_optimizer"],horizon=state.get("horizon"),spatial_weights=state.get("spatial_weights"),legacy_weights=state.get("legacy_weights"))
        atomic(LAST,state)
        atomic(BASE/"progress.json",dict(completed=r,next_round=r+1,total=state["total"],
               engine=ENGINE,value=event["value"],gate_phase=phase,budget_ms=event["budget_ms"],gpu=gpu,champion=best["round"],promoted=promote,gate=gate,teacher=event["teacher"]))
        if args.once:
            return
        time.sleep(1)

try:
    main()
except KeyboardInterrupt:
    print("\nStopped. Restart train.cmd to resume the last completed epoch.")
