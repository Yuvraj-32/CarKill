# Wreckoning: learning bots for the live game

All steps have a first version (2026-12-27). Section 12 has the PPO results. Source: `Vehikill PPT.pptx`. Written 2026-12-26.

## 1. The goal

One or two bots are always in the arena. Each bot is the deck's **adaptive agent (Detective)**:
it opens as Berserker, watches how each player drives, names their style, and plays the counter.
The four styles it switches between are **trained with PPO** using the deck's rewards.

### Decided with you

| Question | Decision |
|---|---|
| Where to train | **Changed 2026-12-27:** in a new 2D twin of the 3D game (`training/arena2d.mjs`), then checked, and if needed finished, on the real 3D physics |
| Crash rules | Add the deck's three crash types to the live game, for people too |
| Number of bots | Always 1 or 2. I will start with 2, as one setting |
| Meaning of "adaptive" | Adapts during the match. The trained brains stay fixed, and no player data is stored |
| Cost | Nothing paid: free libraries, trained on this laptop |

## 2. How a bot thinks

```
 what it can see ──► Reader: which style is this player?  (the last three 10 s windows)
        │                         │
        │                         ▼
        │            Counter table (slide 14) ──► which styles are allowed now
        │                         │
        ▼                         ▼
   54 inputs ──────────► Manager: which one drives, chosen twice a second
                                  │
              ┌───────────┬───────┴───┬───────────┐
          Berserker    Survivor    Matador     Vulture      four PPO brains
              └───────────┴─────┬─────┴───────────┘
                        steer · throttle · handbrake
```

The bot's controls enter the game the same way a person's do. It gets no extra speed, health or
information.

### The counter table (slide 14)

| Opponent looks like | The bot combines |
|---|---|
| Berserker | Survivor + Matador |
| Survivor | Berserker |
| Matador | Berserker + Matador |
| Vulture | Survivor + Berserker + Matador |
| Random / Joker, or not sure | Berserker |

"Combine" means **taking turns**, not averaging: averaging "charge" and "back away" gives a car
that does neither. Version 1 of the Manager uses simple rules (dodge when a hit is close, otherwise
use the other style). Version 2 is a small PPO brain that learns when to switch. We keep
whichever wins more.

### The Reader

- Trained on simulated fights, where the true style is known, so there is no hand labelling.
- Looks at three windows of 10 s: closing in or backing off, reversing, waiting still, dodging,
  attacking when ahead or behind on health, and whether the style changes between windows.
- Real people do not fit five boxes, so it gives a confidence. When unsure, the bot stays Berserker.
- Counts only time **near** that player. The arena is large, and 30 s of driving apart says nothing.
- Keeps separate notes per player. They survive a wreck and are deleted when the player leaves.

## 3. What changes from the deck, and why

| Deck | Live game | What I will do |
|---|---|---|
| 900 × 600 px, 4 px/frame | 300 m, up to 56 m/s | Convert by travel time: 1 px ≈ 0.17 m. The 200 px dodge circle becomes about 33 m |
| 33 inputs | 11 vehicles, sliding, pits, river | Keep all 33 and add 21: own vehicle (6), opponent's vehicle (4), slide, spin and road grip (3), 8 rays for pits and river |
| Steer, throttle | There is also a handbrake | Add it as a third control |
| Everyone has 100 HP | 60 to 320 HP | Count damage as a percentage, so every number on slides 17–21 still holds |
| One fixed arena | Random layout, 4 maps | New layout for every fight, which is also slide 24's "Generalise" step |
| Berserker turns 1.8× faster | Real tyres | Dropped, it would be cheating. Berserker may win less often than on slide 15 |
| 1 against 1 | Several players | Fight one target at a time, usually the nearest one seen or the last one to hit it |

**Kept as in the deck:** 45° view cone with line of sight, 3 s Kalman memory, 2.5 s hit memory,
all reward values, 120 s fights, easiest opponents first.

**New in the rewards:** falling into a pit or the river counts as a death.

### The three crash types

| Crash | Who is hurt | Compared with today's damage |
|---|---|---|
| Head-on | Both | × 0.6 |
| Into the rear | The car hit | × 1.0 |
| Into the side | The car hit | × 1.4 |

This is the deck's 15 : 25 : 35. Speed and weight still count, so a plough still beats a buggy.
In a head-on, each car is hurt according to the *other* one's weight. Today only the slower car
is hurt, and the side it was hit on does not matter.

## 4. Can this laptop do it?

Yes, and the 2D twin makes it much quicker. Measured on this laptop:

- The twin plays about 16,000 decisions per second; the real 3D physics about 1,000.
- PPO's own learning step (about 11,000 per second) is now the slow part, not the game.
- Estimate: 5 to 10 million decisions per brain, so **well under an hour each** instead of 1.5 to 3
  hours. The number needed is a guess until the first brain has trained.
- The twin uses the same maps, vehicles, controls and crash rules. Handling is within a few percent
  of 3D (`node training/compare.mjs`). After any change to the handling, run `node training/fit.mjs`.
- It is a copy, not the real thing: nothing counts as finished until it also works in 3D.
- Free memory is low (about 1 GB), so the browser and Blender should be closed while training.
- Training saves regularly and can be stopped and continued.
- Fallback if it is too slow: free Google Colab or Kaggle.

## 5. Steps

Each step ends with something you can see. We stop there if you want changes.

| # | Step | Done when |
|---|---|---|
| 1 ✅ | **Crash types** in the game | Built 2026-12-26: tests cover all three types on all 11 vehicles. Waiting for you to try it |
| 2 ✅ | **Senses** and the **2D twin** | Built 2026-12-27: the same senses run in 2D and 3D, checked against the real 3D maps. Viewer: `node training/viewer/server.mjs`, then http://localhost:3100 |
| 3 ✅ | **Rule-based drivers** in 3D: your six personalities, ported | They finish a 6 × 6 tournament without getting stuck. They become the training opponents |
| 4 ✅ | **Bots in the live game**, still rule-based | Two bots drive in your browser with the slide-14 switching |
| 5 | **Training setup**, tried on Berserker first | It clearly beats Random and the learning curve rises. Your go or no-go before the long runs |
| 6 | **Train the other three** | Each beats Random *and* behaves like its personality (section 6) |
| 7 (first version ✅) | **Reader and Manager** | The adaptive bot beats plain Berserker over the whole tournament |
| 8 | **Into the game** | Learned bots replace the rule-based ones, tested on phone sizes and with two players |

Step 4 comes early on purpose: you get working bots before any training, and they stay as the
fallback if a trained brain disappoints.

**Order of training opponents:** parked car → Random → the matching rule-based drivers → Joker →
older copies of itself.

## 6. How we know it worked

Tournament of all styles, at least 50 fights per pair, swapping sides, on layouts never used in
training. These are targets, not promises.

| Brain | Must show |
|---|---|
| All four | Beats Random in at least 80 % of decided fights |
| Berserker | Spends the most time closing in, deals the most damage |
| Survivor | Takes the least damage without just parking in a corner |
| Matador | Most side and rear hits; dodges a charge more often than not |
| Vulture | Attacks far more when ahead on health than when behind |
| Reader | Right about the style in at least 80 % of simulated fights |
| Adaptive | Best total score, and better than Berserker alone |

The same runs produce the charts for your next presentation: learning curves, the 6 × 6 table
again with learned drivers, and an "adaptive on / off" comparison.

## 7. Bots in the game

- They have a 🤖 in their name and appear on the leaderboard. They can win a round.
- They do not vote for maps, and "2 playing now" on the start screen counts people only.
- They leave when the last person leaves, so an empty server does no work.
- They pick a random vehicle to start and follow the same coin rules after a wreck.
- A short reaction delay (about 0.15 s) keeps them beatable. We tune it after you have played them.
- **Key B shows what each bot thinks:** the style it reads, how sure it is, and which brain is
  driving. Off by default, and very useful for a live demo.

## 8. Files

```
server/bots/       senses, rule-based drivers, reader, manager, bot handling
server/bots/brains/  the trained brains, small files, run in plain JavaScript
training/          the training program (Python, PPO from stable-baselines3) and the tournament
```

`sim/` and `vehikill_rl_env_training/` stay untouched. The training libraries stay on the laptop
and never go to the live server.

## 9. Risks

| Risk | What we do |
|---|---|
| Cautious drivers avoid each other, 0–0 (slide 23) | Start them against Berserker, and measure "no contact" fights |
| A brain finds a trick, such as parking to collect Survivor's "untouched" points | Watch replays, not only scores, before accepting a brain |
| Render's free server is slow | Measure on the live site. Drop to 1 bot, or think less often |
| Bots too strong or too weak for people | Reaction delay and how often they attack are settings |
| People drive unlike any of the styles | Low confidence falls back to Berserker |

## 10. Check before your next presentation

- **Slide 15 does not match `sim/match_results.csv`.** The slide says Berserker won all 10 of its
  matches (150–95 against Vulture). The file in the project has Vulture beating Berserker 75–60,
  Joker beating it 55–40, and a 95–95 draw. The slide may come from a newer run; if so, keep that file.
- **Slide 22** (head-on = +26.25 for Berserker) holds only at equal weight and 15 % damage. In the 3D
  game it changes with speed and vehicle.
- **Slide 23** says hardware blocked training. Section 4 suggests that is no longer true.

## 11. Results so far (2026-12-27, rule-based driving)

- 2D tournament, 420 fights: Berserker 51 won and 10 lost, Adaptive 44 and 16, everyone else 18 or fewer won.
  80 fights on the real 3D physics show the same order.
- Adaptive beats every style except Berserker (3 to 6). Slide 14 answers Berserker with Survivor +
  Matador, and both lose to it: a car that stands still cannot get out of the way in time. Changing
  the dodge timing did not help. This is the first thing for PPO to solve.
- Reader: right in 51 % of readings on new fights (guessing: 20 %), 71 % when it is at least 60 % sure. The
  target is 80 %. Survivor and Vulture look the same until the Vulture is ahead on health.

## 12. PPO results (2026-12-27)

`training/ppo.py` (PyTorch, own PPO) with the rewards of `Vehikill_Reward_Structure_V2.docx`. Each brain
first copies its rule-based driver, then trains 13 to 34 minutes. Test: 360 fights on new maps against the rule-based drivers.

| Personality | Rule-based | Trained | In the game |
|---|---|---|---|
| Berserker | 120-53 | 101-30 | trained |
| Matador | 29-19 | 44-25 | trained |
| Vulture | 30-27 | 29-25 (a tie) | trained |
| Survivor | 25-29 | 20-29 | rules |

- The brains alone failed: they fought better but fell into pits and the river. A rule-based edge check
  now overrules them there. Searching and getting unstuck are rules too.
- The trained Manager (101-30) picks Berserker 100 % of the time, so it is **not adaptive and not used**.
  The adaptive bot uses the slide-14 table with the trained personalities: 101-34 on the same maps.
- Why: in these fights the trained Berserker is the best answer to every style, so there is nothing to gain by
  adapting. Slide 14's answer to Berserker (Survivor + Matador) still scores lower: 14-16 against 17-9.
- Commands: `python training/ppo.py Matador 20`, then `node training/accept.mjs Matador 60 keep`.

## 13. Fewer falls, and counters trained against Berserkers (2026-12-27)

- **Falls:** 19 -> 8 in the same 660 fights. Bots backed up into pits and the river without looking, and sharp
  turns swept across pits. `training/falls.mjs` shows the last moments before each fall.
- **Matador and Survivor** trained 20 more minutes each, 80 % of the fights against rule-based and trained Berserkers.
  Same 120 fights against Berserkers: Matador 9-24 -> 19-28, Survivor 3-29 -> 2-17. All styles (360 fights):
  Matador 82-28 (rules 20-20), Survivor 18-15 (rules 21-27). Both are in the game now.
- **Still no real counter:** in 300 fights against Berserkers Matador went 51-79 and the trained Berserker 64-53.
- **Adaptive** (420 fights): 100-31 before and after the new brains; always playing Berserker: 95-30. A tie.
- **The rule-based Berserker is back in the game.** With the edge fix it beats the trained one clearly: 224-73 against
  147-57 (770 fights each). In the game: trained Matador, Survivor, Vulture (14-27, rules 11-38); rule-based Berserker.
- **Adaptive with that set** (660 fights, six rule-based styles): 206-43; always Berserker: 206-47. Still a tie.
  On 3D physics (40 fights per pair): Adaptive 6-11 against Berserker, 12-5 against Matador.
- The earlier 17-9 of the trained Berserker against the rule-based one was partly luck (60 fights).

## 14. Trial: head-on crashes cost the faster car more (2026-12-28, 2D only, OFF in the game)

`CRASH.charge` moves part of a head-on's damage from the slower to the faster car (0 = as in the game).
Try it with `CHARGE=0.5 node training/...`. The Matador trained with it is `training/runs/Matador_charge.mjs`.

- The rule alone changed nothing. After 20 minutes of training with it (at 100 %) Matador beats rule-based Berserkers
  in 150 fights on new maps: 68-15 at 100 %, 59-24 at 50 %, 34-29 without the rule.
- It does not hit from the side more often (about 35 %); it wins head-ons by being the slower car.
- At 50 %, adapting would pay: Matador is the better answer to a Berserker (86-38 against 72-59, 230 fights),
  Berserker the better one to all other styles (134-12 against 91-19, 400 fights).
- Adaptive does not profit yet (160-30, always Berserker 164-30): its Reader names a Berserker only 29 % of the
  time, in a typical fight after 77 s (`training/usage.mjs`). Next: a better, faster Reader.

## 15. The Berserker spotter (2026-12-28, OFF in the game)

A small second network in the Reader answers only "is this a Berserker?" (`Reader.spot`, `MANAGER.spot`, 0 = off).
Learned from 6,000 fights (`training/spot_data.mjs`, `training/train_spot.py`). At limit 0.55 with the head-on rule at 50 %:

- Plays Matador against a Berserker 77 % of the time (before 24 %); first right call in a typical fight after 25 s (before 77 s).
  The target of 15 s was not met. A Joker is taken for a Berserker 31 % of the time.
- 2D, 200 fights per style: against Berserkers 59-35 (always Berserker 51-47); all six styles 365-82 against 362-90.
- 3D physics, 160 fights straight against a Berserker: **56-34**. The first time Adaptive beats it there.
- 48 of the 82 losses in 2D are still falls into pits and the river.
- Everything on trial: `CHARGE=0.5 MATADOR=Matador_charge SPOTNET=1 SPOT=0.55 node training/...` (see `training/trial.mjs`).

## 16. Learning from real people (2026-12-28, local game)

User's choices: learn live and train on the laptop; everyone together, no names; local game first; head-on rule (50 %),
new Matador and Berserker spotter are now ON in the game.

- **Live** (`server/bots/lessons.mjs`): after each clash (about 8 s) with a person the bot scores the personality it played
  (damage dealt - taken, +-50 for a wreck, -50 for its own fall) and picks the better ones more often. It also remembers the
  person until they leave. Shown in the key-B panel. Against bots it plays as before.
- **Recording** (`server/bots/school.mjs`): `data/people/` (git-ignored): what a driver could see and the pedals, 10x a second, about
  2 MB an hour, at most 200 MB. No names, IDs or times. Off when NODE_ENV=production (the live site); `LEARN=0/1` overrides.
- **Laptop training**: `node training/learn_from_people.mjs Matador` once 20 minutes with an opponent in view are recorded. It imitates people, trains half of the time against that
  driver and installs the brain only if it is clearly better against people and no worse against bots.
- Tested only with scripted "people" (`training/fake_people.mjs`). Against a scripted Berserker 6 hours of live learning
  gained almost nothing (1.5 -> 1.9 points a clash): the personalities are close there and single clashes vary by about 35 points.
