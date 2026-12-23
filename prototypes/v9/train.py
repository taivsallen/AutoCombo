"""V9 persistent reachability learner. Only the promotion gate updates champion."""
import argparse
import json
import math
from pathlib import Path
import subprocess

ROOT = Path("training_runs/v9")
BASE = "7d7318f443e20b36c096af9a296580a816cb77630a866d9bdab7f971f177d8f4"


def read(name, default=None):
    f = ROOT / name
    return json.loads(f.read_text(encoding="utf8")) if f.exists() else default


def save(name, data):
    tmp = ROOT / (name + ".tmp")
    tmp.write_text(json.dumps(data, allow_nan=False, separators=(",", ":")), encoding="utf8")
    tmp.replace(ROOT / name)


def progress(stage, i, n):
    k = 24*i//n
    print(f"\r{stage:12} [{'#'*k}{'-'*(24-k)}] {i}/{n}    ", end="\n" if i == n else "", flush=True)


def node(stage, *args):
    with subprocess.Popen(["node", f"prototypes/v9/{stage}.mjs", *map(str,args)],
                          stdout=subprocess.PIPE, text=True, encoding="utf8") as proc:
        try:
            for line in proc.stdout:
                if line.startswith("STEP "):
                    _, i, n, *tag = line.split()
                    progress(tag[0] if tag else stage, int(i), int(n))
                else:
                    print(line, end="")
        except BaseException:
            proc.terminate()
            raise
        if proc.wait():
            raise RuntimeError(stage + " failed")


def export(net, rnd, trust, keep, confidence):
    return dict(engine="V9", base=BASE, round=rnd, trust=trust,
                keep=[p.detach().cpu().tolist() for p in keep.parameters()],keepTrust=confidence,
                weights=[p.detach().cpu().tolist() for p in net.parameters()])


def predict(torch, net, batch):
    z = net(batch[:,1:41])
    k,c = batch[:,41],batch[:,42]
    reach = z[:,1]+z[:,2].abs()*k/20-z[:,3].abs()*c/5
    combo = z[:,4]+z[:,5].abs()*k/80
    dist = z[:,6]+z[:,7].abs()*c/10
    return torch.stack([z[:,0].sigmoid(),reach.sigmoid(),combo,dist,z[:,8].sigmoid()],1)


def errors(torch, net, batch):
    pred = predict(torch,net,batch)
    y = batch[:,43:48]
    mask = (y>=0).float()
    # Both training and validation estimate witnessed success. UNKNOWN
    # has no observed witness but is never used as a logical exclusion.
    mask[:,2] *= (y[:,2]>0)
    return ((pred-y).square()*mask).sum(0)/mask.sum(0).clamp_min(1)


def fit(torch, net, opt, data, device):
    x = torch.tensor(data, device=device, dtype=torch.float32)
    train, val = x[x[:,0]==0], x[x[:,0]==1]
    if not len(train) or not len(val) or not torch.isfinite(x).all():
        raise ValueError("Missing or invalid V9 examples")
    for i in range(48):
        batch = train[torch.randint(len(train),(min(2048,len(train)),),device=device)]
        loss = errors(torch,net,batch)
        opt.zero_grad()
        loss.sum().backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(),2.)
        opt.step()
        progress("GPU",i+1,48)
    with torch.no_grad():
        pred = predict(torch,net,val)
        metrics,trust = [],[]
        for i in range(5):
            y = val[:,43+i]
            ok = y>0 if i==2 else y>=0
            a,b = pred[ok,i],y[ok]
            mse = (a-b).square().mean().item() if len(a) else 0
            variance = b.var(unbiased=False).item() if len(a) else 0
            skill = 1-mse/max(variance,1e-7)
            metrics.append(dict(count=len(b),mse=mse,skill=skill))
            trust.append(max(0,min(1,skill*2)) if len(b)>=32 else 0)
    status = val[:,48]
    evidence = {k:int((status==i).sum()) for i,k in [(-1,"unsat"),(0,"unknown"),(1,"sat")]}
    return trust,dict(evidence=evidence,train=len(train),valid=len(val),heads=metrics,loss=loss.tolist())


def fit_keep(torch, keep, optimizer, pairs, device):
    if not pairs:
        return 0.,dict(train=0,valid=0)
    x = torch.tensor(pairs,device=device,dtype=torch.float32)
    if x.shape[1]!=81 or not torch.isfinite(x).all():
        raise ValueError("Invalid first-drop pairs")
    train,val = x[x[:,0]==0],x[x[:,0]==1]
    def margin(t):
        return keep(t[:,1:41])-keep(t[:,41:81])
    if len(train):
        for _ in range(24):
            batch = train[torch.randint(len(train),(min(512,len(train)),),device=device)]
            loss = torch.nn.functional.softplus(-margin(batch)).mean()
            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(keep.parameters(),2.)
            optimizer.step()
    with torch.no_grad():
        accuracy = (margin(val)>0).float().mean().item() if len(val) else 0.
        boards = len(torch.unique(val[:,1:41],dim=0)) if len(val) else 0
        confidence = min(1.,max(0.,(accuracy-.5)*4)) if boards>=4 and len(train) else 0.
    return confidence,dict(train=len(train),valid=len(val),prefixes=boards,accuracy=accuracy)


def initialize(torch, device):
    raw = json.loads(Path("prototypes/v9/frozen/r20.json").read_text(encoding="utf8"))
    if raw["base"]!=BASE or raw["round"]!=20:
        raise ValueError("Invalid initial snapshot")
    net = torch.nn.Sequential(torch.nn.Linear(40,24),torch.nn.ReLU(),torch.nn.Linear(24,9)).to(device)
    with torch.no_grad():
        for p,w in zip(net.parameters(),raw["weights"]):
            p.copy_(torch.tensor(w,device=device))
        net[2].bias[1] += math.log(.15)
    keep = torch.nn.Sequential(torch.nn.Linear(40,16),torch.nn.ReLU(),torch.nn.Linear(16,1)).to(device)
    trust = raw["trust"]
    trust[1] = .38
    return net,keep,trust


def run(args):
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable. Check py -3.9 and PyTorch CUDA.")
    device = "cuda"
    print(torch.cuda.get_device_name(0))
    torch.manual_seed(132)
    net,keep,initial = initialize(torch,device)
    keep_opt = torch.optim.AdamW(keep.parameters(),lr=.003)
    opt = torch.optim.AdamW(net.parameters(),lr=.001)
    checkpoint = ROOT / "last.pt"
    state = {"round":0,"trust":initial,"confidence":0.}
    if checkpoint.exists():
        state = torch.load(checkpoint,weights_only=True,map_location="cpu")
        if state["base"] != BASE:
            raise ValueError("R132 mismatch")
        keep.load_state_dict(state["keep"])
        keep_opt.load_state_dict(state["keep_opt"])
        net.load_state_dict(state["net"])
        opt.load_state_dict(state["opt"])
    elif read("tested.json"):
        raise RuntimeError("Missing learner checkpoint")
    if not (ROOT/"champion.json").exists():
        if state["round"] > 0:
            raise RuntimeError("Missing champion")
        save("champion.json",export(net,0,state["trust"],keep,state["confidence"]))
    while True:
        rnd = read("tested.json",{"round":0})["round"]+1
        print(f"V9 R{rnd} | frozen R132 | champion R{read('champion.json')['round']}")
        if state["round"] == rnd-1:
            save("learner.json",export(net,rnd-1,state["trust"],keep,state["confidence"]))
            file = f"batch-{rnd%6}.json"
            if read(file,{}).get("round") != rnd:
                node("teach",rnd,args.nodes)
            batches = [read(f"batch-{i}.json",{}) for i in range(6)]
            data = [r for b in batches if rnd-6 < b.get("round",-10) <= rnd for r in b["rows"]]
            torch.manual_seed(132+rnd)
            trust, stats = fit(torch,net,opt,data,device)
            pairs = [p for b in batches if rnd-6 < b.get("round",-10) <= rnd for p in b["pairs"]]
            confidence,stats["retention"] = fit_keep(torch,keep,keep_opt,pairs,device)
            stats["retention"]["trust"] = confidence
            stats["sources"] = read(file)["counts"]
            del batches,data,pairs
            state = dict(round=rnd,base=BASE,net=net.state_dict(),keep=keep.state_dict(),
                         keep_opt=keep_opt.state_dict(),confidence=confidence,opt=opt.state_dict(),trust=trust,stats=stats)
            tmp = ROOT/"last.pt.tmp"
            torch.save(state,tmp)
            tmp.replace(checkpoint)
        if state["round"] != rnd:
            raise RuntimeError("Checkpoint round mismatch")
        model = export(net,rnd,state["trust"],keep,state["confidence"])
        save("learner.json",model)
        print("Validation",state["stats"],"trust",state["trust"])
        decision = f"gates/{rnd}.json"
        if not (ROOT/decision).exists():
            node("gate")
            (ROOT/"gate.json").replace(ROOT/decision)
        gate = read(decision)
        if gate["round"] != rnd:
            raise RuntimeError("Gate round mismatch")
        info = dict(round=rnd,promoted=gate["promoted"],gate_phase=gate["gate_phase"],
                    champion=rnd if gate["promoted"] else gate["previous"])
        if gate["promoted"]:
            save("champion.json",model)
        save(f"history/{rnd}.json",dict(**info,stats=state["stats"],trust=state["trust"],keepTrust=state["confidence"]))
        save("tested.json",{**model,**info})
        print(info)
        if args.once:
            return


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--status",action="store_true")
    parser.add_argument("--once",action="store_true")
    parser.add_argument("--nodes",type=int,default=5000)
    args = parser.parse_args()
    if args.status:
        n = read("tested.json",{}).get("round",0)
        print(read(f"history/{n}.json","No completed V9 round."))
        return
    if args.nodes < 500:
        parser.error("--nodes must be at least 500")
    import msvcrt
    for folder in ("history","gates"):
        (ROOT/folder).mkdir(parents=True,exist_ok=True)
    with (ROOT/"trainer.lock").open("a+b") as lock:
        lock.seek(0)
        msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        run(args)


if __name__=="__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped. Restart to continue from last checkpoint.")
