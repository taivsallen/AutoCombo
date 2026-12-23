"""V7 persistent residual learner. Only the promotion gate updates champion."""
import argparse
import json
import os
from pathlib import Path
import subprocess

ROOT = Path("training_runs/v7")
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
    with subprocess.Popen(["node", f"prototypes/v7/{stage}.mjs", *map(str,args)],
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


def export(net, rnd, trust):
    return dict(engine="V7", base=BASE, round=rnd, trust=trust,
                weights=[p.detach().cpu().tolist() for p in net.parameters()])


def fit(torch, net, opt, data, device):
    x = torch.tensor(data, device=device, dtype=torch.float32)
    train, val = x[x[:,0]==0], x[x[:,0]==1]
    if not len(train) or not torch.isfinite(x).all():
        raise ValueError("No usable training pairs")

    def forward(batch):
        return net(batch[:,1:31])-net(batch[:,31:61]), batch[:,61:]

    # Equal task weight even when same-Combo comparisons are rare.
    for i in range(24):
        batch = train[torch.randint(len(train), (min(1024,len(train)),), device=device)]
        pred, sign = forward(batch)
        mask = sign.abs()
        loss = (torch.nn.functional.softplus(-pred*sign)*mask).sum(0)/mask.sum(0).clamp_min(1)
        opt.zero_grad()
        (loss.sum()+0.001*pred.square().mean()).backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(), 2.)
        opt.step()
        progress("GPU",i+1,24)

    trust, metrics = {}, {}
    with torch.no_grad():
        for short, mode in enumerate(("combo","steps")):
            pred, sign = forward(val[val[:,27]==short])
            n = sign.abs().sum(0)
            acc = ((pred*sign)>0).sum(0)/n.clamp_min(1)
            trust[mode] = ((n>=16)*((acc-.52)*3).clamp(0,1)).tolist()
            metrics[mode] = dict(count=n.tolist(), accuracy=acc.tolist())
    return trust, dict(train=len(train),valid=len(val),heads=metrics,loss=loss.tolist())


def run(args):
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable. Check py -3.9 and PyTorch CUDA.")
    device = "cuda"
    print(torch.cuda.get_device_name(0))
    torch.manual_seed(132)
    net = torch.nn.Sequential(torch.nn.Linear(30,16),torch.nn.ReLU(),torch.nn.Linear(16,4)).to(device)
    opt = torch.optim.AdamW(net.parameters(),lr=.003)
    checkpoint = ROOT / "last.pt"
    state = {"round":0,"trust":{"combo":[0]*4,"steps":[0]*4}}
    if checkpoint.exists():
        state = torch.load(checkpoint,weights_only=True,map_location="cpu")
        if state["base"] != BASE:
            raise ValueError("R132 mismatch")
        net.load_state_dict(state["net"])
        opt.load_state_dict(state["opt"])
    elif read("tested.json"):
        raise RuntimeError("Missing learner checkpoint")
    if not (ROOT/"champion.json").exists():
        if state["round"] > 0:
            raise RuntimeError("Missing champion")
        save("champion.json",export(net,0,state["trust"]))
    while True:
        rnd = read("tested.json",{"round":0})["round"]+1
        print(f"V7 R{rnd} | frozen R132 | champion R{read('champion.json')['round']}")
        if state["round"] == rnd-1:
            save("learner.json",export(net,rnd-1,state["trust"]))
            file = f"batch-{rnd%6}.json"
            if read(file,{}).get("round") != rnd:
                node("teach",rnd,args.nodes)
            batches = [read(f"batch-{i}.json",{}) for i in range(6)]
            data = [r for b in batches if rnd-6 < b.get("round",-10) <= rnd for r in b["rows"]]
            torch.manual_seed(132+rnd)
            trust, stats = fit(torch,net,opt,data,device)
            stats["sources"] = read(file)["counts"]
            state = dict(round=rnd,base=BASE,net=net.state_dict(),opt=opt.state_dict(),trust=trust,stats=stats)
            tmp = ROOT/"last.pt.tmp"
            torch.save(state,tmp)
            tmp.replace(checkpoint)
        if state["round"] != rnd:
            raise RuntimeError("Checkpoint round mismatch")
        model = export(net,rnd,state["trust"])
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
        save(f"history/{rnd}.json",dict(**info,stats=state["stats"],trust=state["trust"]))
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
        print(read(f"history/{n}.json","No completed V7 round."))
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
