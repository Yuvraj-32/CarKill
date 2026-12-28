"""PPO for the four personalities and the Manager.

    python training/ppo.py Matador [minutes=25] [again]

Starts by imitating the rule-based driver, then learns from rewards (training/rewards.mjs).
Saves to training/runs/<style>.pt every minute and can be continued with "again".
Writes the best version so far to training/runs/<style>.mjs; training/accept.mjs decides whether the game gets it.
"""
import base64, os, subprocess, sys, time
import numpy as np, torch, torch.nn as nn

STYLE = sys.argv[1]; MINUTES = float(sys.argv[2]) if len(sys.argv) > 2 else 25; AGAIN = 'again' in sys.argv
HERE = os.path.dirname(os.path.abspath(__file__)); RUN = os.path.join(HERE, 'runs', STYLE)
MANAGER = STYLE == 'Manager'; INPUTS, HEADS = (64, [4]) if MANAGER else (57, [5, 3, 2])
WORKERS, EACH, STEPS = 4, 24, 128; N = WORKERS * EACH; GAMMA, LAM, CLIP = (0.97 if MANAGER else 0.99), 0.95, 0.2
torch.set_num_threads(4); torch.manual_seed(0)

class Net(nn.Module):
    def __init__(self):
        super().__init__(); a, b = (64, 64) if MANAGER else (128, 96)
        def stack(out, last):
            l = [nn.Linear(INPUTS, a), nn.Tanh(), nn.Linear(a, b), nn.Tanh(), nn.Linear(b, out)]
            for m, g in zip(l[::2], (1.4, 1.4, last)): nn.init.orthogonal_(m.weight, g); nn.init.zeros_(m.bias)
            return nn.Sequential(*l)
        self.pi, self.v = stack(sum(HEADS), 0.01), stack(1, 1.0)
    def logp(self, x): return [torch.log_softmax(l, -1) for l in self.pi(x).split(HEADS, -1)]

def of(lp, a): return sum(l.gather(-1, a[..., i:i+1]).squeeze(-1) for i, l in enumerate(lp))

class Fights:
    """All workers together: step(actions) -> inputs, rewards, ended, outcome, teacher's choice."""
    def __init__(self, teach=False, seed=1):
        self.p = [subprocess.Popen(['node', os.path.join(HERE, 'worker.mjs'), STYLE, str(EACH), str(seed + 1000 * i)] + (['teach'] if teach else []), stdin=subprocess.PIPE, stdout=subprocess.PIPE) for i in range(WORKERS)]
    def read(self):
        row, parts = INPUTS + 6, []
        for p in self.p:
            raw = p.stdout.read(EACH * row * 4)
            if len(raw) != EACH * row * 4: raise RuntimeError('a worker stopped')
            parts.append(np.frombuffer(raw, np.float32).reshape(EACH, row))
        d = np.concatenate(parts); return torch.from_numpy(d[:, :INPUTS].copy()), torch.from_numpy(d[:, INPUTS].copy()), torch.from_numpy(d[:, INPUTS+1].copy()), d[:, INPUTS+2].copy(), torch.from_numpy(d[:, INPUTS+3:].copy()).long()
    def step(self, a):
        a = a.numpy().astype(np.uint8)
        for i, p in enumerate(self.p): p.stdin.write(a[i*EACH:(i+1)*EACH].tobytes()); p.stdin.flush()
        return self.read()
    def close(self):
        for p in self.p: p.stdin.close(); p.wait()

def export(net):
    raw = b''.join(t.detach().numpy().astype(np.float32).tobytes() for m in net.pi[::2] for t in (m.weight, m.bias))
    sizes = [INPUTS] + [m.out_features for m in net.pi[::2]]
    with open(RUN + '.mjs', 'w', newline='\n') as f: f.write(f"// Written by training/ppo.py. Do not edit.\nexport default {{ sizes: {sizes}, data: '{base64.b64encode(raw).decode()}' }};\n")

net = Net(); begun = 0
if AGAIN: s = torch.load(RUN + '.pt'); net.load_state_dict(s['net']); begun = s['steps']
elif not MANAGER:                                          # imitate the rule-based driver, seeing also the situations we get into ourselves
    f = Fights(True); x, _, _, _, y = f.read(); opt = torch.optim.Adam(net.pi.parameters(), 1e-3); X, Y = [], []; t0 = time.time()
    while time.time() - t0 < 75:
        share = max(0.2, 1 - (time.time() - t0) / 45)
        for _ in range(24):
            X.append(x); Y.append(y)
            with torch.no_grad(): own = torch.stack([torch.distributions.Categorical(logits=l).sample() for l in net.logp(x)], -1)
            x, _, _, _, y = f.step(torch.where(torch.rand(N, 1) < share, y, own))
        X, Y = X[-1500:], Y[-1500:]; bx, by = torch.cat(X), torch.cat(Y)
        for _ in range(24):
            j = torch.randint(len(bx), (1024,)); lp = net.logp(bx[j]); loss = -of(lp, by[j]).mean() - 0.02 * sum(-(l.exp() * l).sum(-1).mean() for l in lp); opt.zero_grad(); loss.backward(); opt.step()
    print(f'imitating: {len(bx)} moments kept, same steering as the rules {(net.logp(bx)[0].argmax(-1) == by[:, 0]).float().mean():.0%}', flush=True); f.close(); del X, Y, bx, by

f = Fights(seed=77 + begun); x = f.read()[0]; opt = torch.optim.Adam(net.parameters(), 3e-4, eps=1e-5); t0 = saved = said = time.time(); steps = 0; ends = []; total = np.zeros(N); top = -1e9; scores = []; round_ = 0
while (used := (time.time() - t0) / 60) < MINUTES:
    B = [[] for _ in range(6)]; left = max(0.1, 1 - used / MINUTES); round_ += 1; warm = not AGAIN and not MANAGER and round_ <= 8           # first let the judge catch up
    with torch.no_grad():
        for _ in range(STEPS):
            lp = net.logp(x); a = torch.stack([torch.distributions.Categorical(logits=l).sample() for l in lp], -1); v = net.v(x).squeeze(-1)
            x2, r, d, o, _ = f.step(a)
            for b, q in zip(B, (x, a, of(lp, a), v, r, d)): b.append(q)
            x = x2; total += r.numpy() * 25
            for j in np.nonzero(d.numpy())[0]: ends.append(int(o[j])); scores.append(total[j]); total[j] = 0
        X, A, L, V, R, D = map(torch.stack, B); nxt = net.v(x).squeeze(-1); adv = torch.zeros_like(R); g = torch.zeros(N)
        for t in reversed(range(STEPS)): g = R[t] + GAMMA * nxt * (1 - D[t]) - V[t] + GAMMA * LAM * (1 - D[t]) * g; adv[t] = g; nxt = V[t]
        ret = (adv + V).flatten(); X, A, L, adv = X.flatten(0, 1), A.flatten(0, 1), L.flatten(), adv.flatten()
    for q in opt.param_groups: q['lr'] = 3e-4 * left
    for _ in range(4):
        kl = 0
        for j in torch.randperm(len(X)).split(1536):
            lp = net.logp(X[j]); new = of(lp, A[j]); q = (new - L[j]).exp(); z = (adv[j] - adv[j].mean()) / (adv[j].std() + 1e-8)
            entropy = sum(-(l.exp() * l).sum(-1).mean() for l in lp)
            loss = 0.5 * ((net.v(X[j]).squeeze(-1) - ret[j]) ** 2).mean()
            if not warm: loss = loss - torch.min(z * q, z * q.clamp(1 - CLIP, 1 + CLIP)).mean() - 0.002 * left * entropy
            opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 0.5); opt.step(); kl = max(kl, float((L[j] - new).mean().detach()))
        if kl > 0.03: break
    steps += len(X)
    if time.time() - said > 60 or used * 60 < 0:
        e, s = np.array(ends[-600:]), scores[-600:]; said = time.time()
        print(f'{used:5.1f} min  {(begun + steps) / 1e6:5.2f} M decisions ({steps / (time.time() - t0):.0f}/s)  score {np.mean(s):7.1f}  won {np.mean(e == 1):.0%} lost {np.mean(e == 2):.0%} fell {np.mean(e == 4):.0%} open {np.mean(e == 3):.0%}  entropy {float(entropy.detach()):.2f}', flush=True)
        torch.save({'net': net.state_dict(), 'steps': begun + steps}, RUN + '.pt')
        if len(ends) >= 600 and np.mean(s) > top: top = np.mean(s); export(net); print('       best so far, kept', flush=True)
torch.save({'net': net.state_dict(), 'steps': begun + steps}, RUN + '.pt'); f.close(); print('done', flush=True)
