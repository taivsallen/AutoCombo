"""V11 persistent listwise learner. Only the promotion gate updates champion."""
import argparse
import json
import base64
import random
from pathlib import Path
import subprocess

ROOT = Path("training_runs/v11formal")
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
    with subprocess.Popen(["node", f"prototypes/v11formal/{stage}.mjs", *map(str,args)],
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
    return dict(engine="V11", base=BASE, round=rnd, trust=trust,
                weights=[p.detach().cpu().tolist() for p in net.parameters()])


def batch(torch, data, device):
    # Each row is one decision. The highest verified rank can have multiple ties.
    chunks, targets, lengths = [], [], []
    for r in data:
        lengths.append(len(r["candidates"]))
        for t in r["candidates"]:
            chunks.append(base64.b64decode(t["x"]))
            targets.append(t["target"])
    raw = torch.frombuffer(bytearray(b"".join(chunks)),dtype=torch.int8).view(-1,912)
    y = torch.tensor(targets,dtype=torch.float32)
    x = torch.nn.utils.rnn.pad_sequence(raw.split(lengths),batch_first=True).to(device).float()/32
    y = torch.nn.utils.rnn.pad_sequence(y.split(lengths),batch_first=True).to(device)
    mask = torch.arange(x.shape[1],device=device)[None,:]<torch.tensor(lengths,device=device)[:,None]
    return x,y,mask


def fit(torch, net, opt, data, device):
    from collections import Counter
    train = [r for r in data if not r["valid"]]
    val = [r for r in data if r["valid"]]
    freq = Counter(r["board"] for r in train)
    if not train or not val or any(r["board"] in freq for r in val):
        raise ValueError("Invalid board split")
    rng = random.Random(torch.initial_seed())
    weights = [dict(root=1.5,loss=3,early=2,late=1)[r["kind"]]/freq[r["board"]] for r in train]
    net.train()
    for i in range(96):
        x,y,mask = batch(torch,rng.choices(train,weights,k=64),device)
        z = net(x)
        logits = z[:,:,0].masked_fill(~mask,-1e6)
        top = y[:,:,0]
        rank = -(top*logits.log_softmax(1)).sum(1)/top.sum(1)
        aux = torch.nn.functional.binary_cross_entropy_with_logits(z[:,:,1],y[:,:,1],reduction="none")
        aux += (z[:,:,2:]-y[:,:,2:]).square().sum(2)
        loss = (rank+.3*(aux*mask).sum(1)/mask.sum(1)).mean()
        opt.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(),2.)
        opt.step()
        progress("GPU",i+1,96)
    net.eval()
    metrics = {}
    with torch.no_grad():
        for i in range(0,len(val),64):
            rows = val[i:i+64]
            x,y,mask = batch(torch,rows,device)
            z = net(x)
            score = (4*z[:,:,0]+2*z[:,:,1]+3*z[:,:,2]-z[:,:,3]).masked_fill(~mask,-1e6)
            # Fractional credit for ties avoids dependence on sorted label order.
            picked = (score==score.max(1,keepdim=True).values).float()
            hit = (picked*y[:,:,0]).sum(1)/picked.sum(1)
            chance = y[:,:,0].sum(1)/mask.sum(1)
            for row,h,p in zip(rows,hit.tolist(),chance.tolist()):
                m = metrics.setdefault(row["kind"],dict(n=0,hits=0.,chance=0.))
                m["n"] += 1
                m["hits"] += h
                m["chance"] += p
    use = [m for k,m in metrics.items() if k in ("loss","early")]
    gain = sum(m["hits"]-m["chance"] for m in use)/max(1,sum(m["n"] for m in use))
    return max(0.,min(1.,gain*6)),dict(train=len(train),valid=len(val),loss=loss.item(),metrics=metrics)


def run(args):
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable. Check py -3.9 and PyTorch CUDA.")
    device = "cuda"
    print(torch.cuda.get_device_name(0))
    torch.manual_seed(132)
    net = torch.nn.Sequential(torch.nn.Linear(912,32),torch.nn.ReLU(),torch.nn.Linear(32,4)).to(device)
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
        print(f"V11 R{rnd} | frozen R132 | champion R{read('champion.json')['round']}")
        if state["round"] == rnd-1:
            save("learner.json",export(net,rnd-1,state["trust"]))
            file = f"batch-{rnd%6}.json"
            if read(file,{}).get("round") != rnd:
                node("teach",rnd,args.nodes)
            batches = [read(f"batch-{i}.json",{}) for i in range(6)]
            data = read("research.json") + [r for b in batches if rnd-6 < b.get("round",-10) <= rnd for r in b["rows"]]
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
        save(f"history/weights-{rnd}.json",model)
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
        print(read(f"history/{n}.json","No completed V11 round."))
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
