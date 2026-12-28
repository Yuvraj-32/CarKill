"""Teaches the Berserker spotter from training/runs/spot_data.json. Writes training/runs/spot.json (tried with SPOTNET=1)."""
import json, os, numpy as np, torch, torch.nn as nn
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'runs'); torch.manual_seed(1); torch.set_num_threads(4)
D = np.array(json.load(open(os.path.join(R, 'spot_data.json'))), np.float32); g, y, t, X = D[:, 0].astype(int), D[:, 1], D[:, 2], D[:, 3:]
part = g % 10; tr, va, te = part > 2, part == 1, (part == 0) | (part == 2)          # whole fights are kept apart
mean, std = X[tr].mean(0), X[tr].std(0); std[std < 1e-3] = 1; Z = torch.tensor((X - mean) / std); Y = torch.tensor(y).long()
net = nn.Sequential(nn.Linear(X.shape[1], 24), nn.Tanh(), nn.Dropout(0.15), nn.Linear(24, 2)); opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=0.02); best = (9, None)
w = torch.tensor([1 / (1 - y[tr].mean()), 1 / y[tr].mean()], dtype=torch.float32); idx = torch.tensor(np.nonzero(tr)[0])
for e in range(60):
    net.train()
    for j in idx[torch.randperm(len(idx))].split(256): loss = nn.functional.cross_entropy(net(Z[j]), Y[j], w); opt.zero_grad(); loss.backward(); opt.step()
    net.eval()
    with torch.no_grad(): l = float(nn.functional.cross_entropy(net(Z[va]), Y[va], w))
    if l < best[0]: best = (l, {k: v.clone() for k, v in net.state_dict().items()})
net.load_state_dict(best[1]); net.eval()
with torch.no_grad(): p = torch.softmax(net(Z), -1)[:, 1].numpy()
s = X[:, -1] * 10                                                                    # seconds seen, up to 10
print(f"{tr.sum()} moments to learn from, {te.sum()} to test on ({len(set(g[te]))} fights)")
for lim in (0.5, 0.6, 0.7):
    print(f"limit {lim}: " + "  ".join(f"{a}-{b} s seen: spots {np.mean(p[m & (y == 1)] >= lim):.0%}, false alarm {np.mean(p[m & (y == 0)] >= lim):.0%}" for a, b in ((2, 4), (4, 7), (7, 9.9), (9.9, 99)) for m in [te & (s >= a) & (s < b)]))
W = lambda m: m.detach().numpy().round(4).tolist()
json.dump(dict(mean=mean.round(4).tolist(), std=std.round(4).tolist(), w1=W(net[0].weight), b1=W(net[0].bias), w2=W(net[3].weight), b2=W(net[3].bias)), open(os.path.join(R, 'spot.json'), 'w'))
