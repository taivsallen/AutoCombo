"""V10 persistent listwise learner. Only the promotion gate updates champion."""
import argparse
import json
import base64
import random
from pathlib import Path
import subprocess

ROOT = Path("training_runs/v10")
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
    with subprocess.Popen(["node", f"prototypes/v10/{stage}.mjs", *map(str,args)],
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
    return dict(engine="V10", base=BASE, round=rnd, trust=trust,
                weights=[p.detach().cpu().tolist() for p in net.parameters()])


def fit(torch, net, opt, data, device):
    # A board may recur via the archive. Never split its prefixes across folds.
    held = {r["board"] for r in data if r["valid"]}
    train = [r for r in data if r["board"] not in held]
    val = [r for r in data if r["board"] in held]
    if not train:
        raise ValueError("No training lists")

    def batch(rows):
        xs = [torch.frombuffer(bytearray(base64.b64decode(r["data"])),dtype=torch.int8)
              .view(r["n"],32) for r in rows]
        x = torch.nn.utils.rnn.pad_sequence(xs,batch_first=True).to(device).float()/32
        n,k,y = [torch.tensor([r[key] for r in rows],device=device) for key in ("n","k","at")]
        index = torch.arange(x.shape[1],device=device)[None,:]
        z = net(x).squeeze(-1).masked_fill(index>=n[:,None],float("-inf"))
        return z,n,k,y,index

    rng = random.Random(torch.initial_seed())
    net.train()
    for i in range(48):
        z,n,k,y,_ = batch(rng.sample(train,min(48,len(train))))
        positive = z.gather(1,y[:,None]).flatten()
        neg = z.scatter(1,y[:,None],float("-inf"))
        threshold = neg.topk(int(k.max()),dim=1).values.gather(1,k[:,None]-1).flatten()
        loss = torch.nn.functional.cross_entropy(z,y)+.5*torch.nn.functional.softplus(threshold-positive).mean()
        opt.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(),2.)
        opt.step()
        progress("GPU",i+1,48)
    ranks = []
    net.eval()
    with torch.no_grad():
        for i in range(0,len(val),64):
            z,n,k,y,index = batch(val[i:i+64])
            pos = z.gather(1,y[:,None])
            ranks.extend((1+((z>pos)|((z==pos)&(index<y[:,None]))).sum(1)).tolist())
    def recall(limit):
        return sum(j <= (limit or r["k"]) for j,r in zip(ranks,val))/max(1,len(val))
    actual = recall(None)
    chance = sum(r["k"]/r["n"] for r in val)/max(1,len(val))
    # Compare with taking the first k in the original rejected list as well.
    naive = sum(r["at"]<r["k"] for r in val)/max(1,len(val))
    gain = actual-max(chance,naive)
    trust = max(0.,min(1.,gain*5)) if len(held)>=4 and len(val)>=16 else 0.
    return trust,dict(train=len(train),valid=len(val),boards=len(held),loss=loss.item(),
                      recall={str(k):recall(k) for k in (5,10,18)},actual=actual,random=chance,firstK=naive)


def run(args):
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable. Check py -3.9 and PyTorch CUDA.")
    device = "cuda"
    print(torch.cuda.get_device_name(0))
    torch.manual_seed(132)
    net = torch.nn.Sequential(torch.nn.Linear(32,12),torch.nn.ReLU(),torch.nn.Linear(12,1)).to(device)
    opt = torch.optim.AdamW(net.parameters(),lr=.001)
    checkpoint = ROOT / "last.pt"
    state = {"round":0,"trust":0.}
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
        print(f"V10 R{rnd} | frozen R132 | champion R{read('champion.json')['round']}")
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
            del batches,data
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
        print(read(f"history/{n}.json","No completed V10 round."))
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
