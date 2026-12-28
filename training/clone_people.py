"""Learns to drive like the recorded people: python training/clone_people.py <folder>. Writes training/runs/Human.mjs."""
import base64, glob, os, sys, numpy as np, torch, torch.nn as nn
torch.manual_seed(1); torch.set_num_threads(4); IN, HEADS = 57, [5, 3, 2]
HERE = os.path.dirname(os.path.abspath(__file__)); files = sorted(glob.glob(os.path.join(sys.argv[1], 'drive-*.bin')))
R, group = [], []
for f in files:
    raw = np.fromfile(f, np.int8); raw = raw[:len(raw) // 60 * 60].reshape(-1, 60).astype(np.float32) / 127
    for i in range(0, len(raw), 600): R.append(raw[i:i + 600]); group += [len(R)] * len(R[-1])          # whole minutes are kept apart for the test
R, group = np.concatenate(R), np.array(group); te = group % 5 == 0; X = torch.tensor(R[:, :IN])
near = lambda v, l: np.abs(v[:, None] - np.array(l)[None]).argmin(1)
Y = torch.tensor(np.stack([near(R[:, 57], [-1, -.5, 0, .5, 1]), near(R[:, 58], [-1, 0, 1]), (R[:, 59] > .5).astype(int)], 1)).long()
# People hold a key for many moments. Learning mostly "same as before" is useless, so moments in which something changed count more.
same = (near(R[:, 54], [-1, -.5, 0, .5, 1]) == Y[:, 0].numpy()) & (near(R[:, 55], [-1, 0, 1]) == Y[:, 1].numpy()); W = torch.tensor(np.where(same, 1.0, 3.0), dtype=torch.float32)
X[:, 54:57] = 0                                                                 # and it does not get to see its last pedals at all
net = nn.Sequential(nn.Linear(IN, 128), nn.Tanh(), nn.Linear(128, 96), nn.Tanh(), nn.Linear(96, 10)); opt = torch.optim.AdamW(net.parameters(), 1e-3, weight_decay=0.01)
loss = lambda j: sum((nn.functional.cross_entropy(l, Y[j, i], reduction='none') * W[j]).mean() for i, l in enumerate(net(X[j]).split(HEADS, -1)))
tr, ts = torch.tensor(np.nonzero(~te)[0]), torch.tensor(np.nonzero(te)[0]); best = (1e9, None)
for e in range(25):
    for j in tr[torch.randperm(len(tr))].split(512): l = loss(j); opt.zero_grad(); l.backward(); opt.step()
    with torch.no_grad(): v = float(loss(ts))
    if v < best[0]: best = (v, {k: t.clone() for k, t in net.state_dict().items()})
net.load_state_dict(best[1])
with torch.no_grad(): out = net(X[ts]).split(HEADS, -1)
for i, name in enumerate(('steering', 'pedal', 'handbrake')):
    y = Y[ts, i]; print(f"{name}: right in {float((out[i].argmax(-1) == y).float().mean()):.0%} of new moments (always guessing the usual: {float((y == torch.mode(Y[tr, i])[0]).float().mean()):.0%})")
raw = b''.join(t.detach().numpy().astype(np.float32).tobytes() for m in net[::2] for t in (m.weight, m.bias))
open(os.path.join(HERE, 'runs', 'Human.mjs'), 'w', newline='\n').write(f"// Written by training/clone_people.py. Do not edit.\nexport default {{ sizes: {[IN, 128, 96, 10]}, data: '{base64.b64encode(raw).decode()}' }};\n")
