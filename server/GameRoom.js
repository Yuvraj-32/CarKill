// ============================================================
// GameRoom.js — The authoritative game: physics, combat, coins, rounds.
// Browsers only send steering/throttle; everything else is decided here.
// Knows nothing about sockets: things worth telling players are queued
// with this._say(event, data, onlyTo?) and sent by index.js.
// ============================================================
import RAPIER from '@dimforge/rapier3d-compat';
import { ArenaPhysics, TICK_RATE, cleanInput } from '../shared/physics.mjs';
import { buildLayout, findSpawn, openHeading, RIVER, HALF } from '../shared/layout.mjs';
import { MAP_IDS, validMap } from '../shared/maps.mjs';
import { POWERS, POWER_IDS, CRATE, shockDamage } from '../shared/powers.mjs';
import { VEHICLES, START_VEHICLE, vehicleSpec, validVehicle } from '../shared/vehicles.mjs';
import { CRASH, crashDamage } from '../shared/crash.mjs';
import { wear } from '../shared/looks.mjs';
import { Crew } from './bots/crew.mjs';

await RAPIER.init();

const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000, r4 = (v) => Math.round(v * 1e4) / 1e4;

/** How a bot celebrates. */
const DONUTS = cleanInput({ throttle: 0.6, steer: 1, hand: 0 });

export const RULES = {
    matchSeconds: 10 * 60,
    celebrateSeconds: 12,     // the winner's lap of honour before the next round
    spawnProtectionMs: 2000,
    loadingProtectionMs: 10000,       // at most this long for someone whose screen is still loading
    coinLifetimeMs: 30000,
    coinPickupRange: 3,       // metres
    killReward: 5,
    wanted: { kills: 2, reward: 15, every: 30, grow: 5, most: 40 },    // MOST WANTED: the leader, from this many kills; what a wreck pays, and how it grows per so many seconds alive
    finalSeconds: 60, finalTimes: 2,          // the last minute: all coins count double
    maxQueuedInputs: 12,      // ticks of input kept when a burst arrives after lag
    keepQueuedInputs: 4,
    coastAfterTicks: 30       // no input this long → foot off the pedal
};

export class GameRoom {
    /** bots: how many computer drivers join as soon as a person plays. */
    constructor({ bots = 0, school = null, bank = null } = {}) {
        this.school = school;           // bots/school.mjs: learning from people, or null
        this.bank = bank;               // bank.mjs: coins kept between rounds, or null
        this.crew = new Crew(this, bots, school);
        this.players = new Map();       // socket id → player
        this.coins = new Map();         // coin id → { id, x, z, value, expiresAt }
        this._coinCounter = 0;
        this._outbox = [];
        this.tick = 0;
        this.round = 0;                 // goes up with every new map
        this._newMap();
    }

    // ---- Messages ----------------------------------------------------------

    _say(event, data, to = null) { this._outbox.push({ event, data, to }); }
    /** Players who are not bots. */
    get people() { let n = 0; for (const p of this.players.values()) if (!p.bot) n++; return n; }
    drainMessages() { const m = this._outbox; this._outbox = []; return m; }

    // ---- Map / rounds ------------------------------------------------------

    _newMap(theme = null) {
        this.round++;
        this.map = { seed: Math.floor(Math.random() * 1000000), theme: theme ?? pickOne(MAP_IDS) };
        this.layout = buildLayout(this.map.seed, this.map.theme);
        this.physics?.dispose();
        this.physics = new ArenaPhysics(RAPIER, this.layout);
        this.matchTimeLeft = RULES.matchSeconds;
        this.matchState = 'playing';    // 'playing' | 'celebrating'
        this.wanted = null;             // { id, alive: seconds, reward }: the leader, whom everybody can see
        this.ending = null;             // who won, and until when that is celebrated
        this.coins.clear();
        this.crates = (this.layout.crates ?? []).map(({ x, z }) => ({ x, z, power: pickOne(POWER_IDS), backAt: 0 }));
        this._hitCooldowns = new Map();
        this.crew.lose(null);
    }

    /** Change which map a player wants next (null = any). */
    vote(id, map) {
        const p = this.players.get(id);
        if (!p) return;
        p.vote = validMap(map);
        this._say('votes', this.countVotes());
    }

    countVotes() {
        const n = Object.fromEntries(MAP_IDS.map(id => [id, 0]));
        for (const p of this.players.values()) if (p.vote) n[p.vote]++;
        return n;
    }

    /** The map with the most votes; a tie is drawn by lot. Nobody voted → null (any map). */
    _winningMap() {
        const votes = this.countVotes(), most = Math.max(...Object.values(votes));
        return most ? pickOne(MAP_IDS.filter(id => votes[id] === most)) : null;
    }

    startNewRound() {
        this._newMap(this._winningMap());
        for (const p of this.players.values()) {
            p.kills = p.deaths = p.coins = 0;
            p.vehicleType = START_VEHICLE;
            this._spawn(p);
        }
        this._say('roundReset', { map: this.map, players: this.describePlayers(), crates: this.getCrates() });
        this._say('leaderboard', this.getLeaderboard());
    }

    /** Called once a second. Returns true at the moment a round ends. */
    secondPassed() {
        const now = Date.now(), gone = [];
        for (const [id, c] of this.coins) if (now >= c.expiresAt) { this.coins.delete(id); gone.push(id); }
        if (gone.length) this._say('coinsRemoved', gone);

        if (this.matchState !== 'playing') return false;
        this.matchTimeLeft = Math.max(0, this.matchTimeLeft - 1);
        this._say('matchTimer', { timeLeft: this.matchTimeLeft, state: this.matchState });
        const w = this.wanted;
        if (w && this.players.get(w.id).health > 0) this._setReward(++w.alive);
        if (this.matchTimeLeft > 0) return false;

        this.matchState = 'celebrating'; this.wanted = null;
        let winner = null;
        for (const p of this.players.values()) if (!winner || p.kills > winner.kills) winner = p;
        if (winner && winner.health <= 0) { this._spawn(winner); this._say('playerRespawned', this.describe(winner)); }      // no lap of honour in a wreck
        this.physics.lockAllBut(winner?.id ?? null);
        this.ending = { winnerId: winner?.id ?? null, winnerName: winner?.name ?? 'No one', kills: winner?.kills ?? 0, until: Date.now() + RULES.celebrateSeconds * 1000 };
        this._say('matchEnd', this.getEnding());
        this._payIn();
        return true;
    }

    /** For browsers: who won and how many seconds are left to celebrate; null while the round is on. */
    getEnding() {
        if (!this.ending) return null;
        const { until, ...who } = this.ending;
        return { ...who, seconds: Math.max(0, Math.round((until - Date.now()) / 100) / 10), votes: this.countVotes() };
    }

    /** The round is over: what people have left goes into their purse. */
    _payIn() {
        if (!this.bank) return;
        for (const p of this.players.values()) {
            if (p.bot || !p.coins) continue;
            p.purse = this.bank.add(p.purse, p.coins);
            this._say('banked', { save: this.bank.save(p.purse), added: p.coins }, p.id);
        }
    }

    // ---- Players -----------------------------------------------------------

    /** `map`: the arena they picked. An empty room switches to it at once; otherwise it is a vote. `save`, `looks`: their purse (bank.mjs) and what they want to wear. */
    addPlayer(id, name, vehicleType, map = null, bot = false, { save, looks } = {}) {
        this.removePlayer(id);
        const vote = validMap(map);
        if (!this.players.size && (vote || this.matchState !== 'playing')) this._newMap(vote);
        const type = validVehicle(vehicleType);
        const p = {
            id, name, vehicleType: type,
            health: 0, maxHealth: vehicleSpec(type).maxHealth, kills: 0, deaths: 0, coins: 0,
            invulnerableUntil: 0, loadingUntil: 0, life: 0, queue: [], lastSeq: -1, idleTicks: 0, vote, bot, power: null, shieldUntil: 0
        };
        if (this.bank && !bot) p.purse = this.bank.open(save);
        p.looks = wear(looks, p.purse?.own ?? []);
        this.players.set(id, p);
        this._spawn(p);
        if (!bot) this.crew.fill();
        return p;
    }

    /** Nobody can hurt this car until its player's screen is ready: browsers send no input before that. */
    waitFor(id) {
        const p = this.players.get(id);
        if (p) p.loadingUntil = p.invulnerableUntil = Date.now() + RULES.loadingProtectionMs;
    }
    isLoading(p) { return Date.now() < p.loadingUntil; }

    removePlayer(id) {
        const p = this.players.get(id);
        if (!p) return null;
        this.players.delete(id);
        this.physics.removeCar(id);
        for (const key of this._hitCooldowns.keys()) if (key.includes(id)) this._hitCooldowns.delete(key);
        this.crew.forget(id);
        this._findWanted();
        if (!p.bot) this.school?.leave(id);
        if (!p.bot && !this.people) this.crew.dismiss();        // nobody left to play with
        return p;
    }

    _spawn(p) {
        const others = [];
        for (const o of this.players.values()) if (o !== p && o.health > 0) { const s = this.physics.getState(o.id); if (s) others.push({ x: s.p[0], z: s.p[2] }); }
        const { x, z } = findSpawn(this.layout, others);
        const yaw = openHeading(this.layout, x, z);
        this.physics.addCar(p.id, p.vehicleType, x, z, yaw);
        p.maxHealth = p.health = vehicleSpec(p.vehicleType).maxHealth;
        p.invulnerableUntil = Math.max(Date.now() + RULES.spawnProtectionMs, p.loadingUntil);
        p.life++;                                           // lets browsers ignore states from before the teleport
        p.queue.length = 0;
        p.throttle = p.steer = p.hand = 0;
        p.power = null; p.shieldUntil = 0;
        p.thrownBy = null;                                  // { id, until }: who pushed this car last (or threw it with a shockwave), and how long that counts
        p.hurtBy = new Map();                               // opponent's id → damage they did to this car
    }

    /** Respawn after death, optionally buying another vehicle. */
    respawn(id, wantedType) {
        const p = this.players.get(id);
        if (!p || p.health > 0 || this.ending) return false;
        const type = Object.hasOwn(VEHICLES, wantedType) ? wantedType : p.vehicleType;
        const cost = VEHICLES[type].price;
        if (p.coins < cost) return false;
        p.coins -= cost;
        p.vehicleType = type;
        this._spawn(p);
        this._say('playerRespawned', this.describe(p));
        this._say('leaderboard', this.getLeaderboard());
        return true;
    }

    /** firstSeq: number of the first input; inputs: [[throttle, steer, handbrake], …], one per 1/60 s. */
    queueInputs(id, firstSeq, inputs) {
        const p = this.players.get(id);
        if (!p || !Number.isSafeInteger(firstSeq) || !Array.isArray(inputs) || inputs.length > 60) return;
        if (inputs.length && this.isLoading(p)) { p.loadingUntil = 0; p.invulnerableUntil = Date.now() + RULES.spawnProtectionMs; }
        const newest = p.queue.length ? p.queue[p.queue.length - 1].seq : p.lastSeq;
        inputs.forEach((raw, i) => {
            const seq = firstSeq + i;
            if (seq > newest && Array.isArray(raw)) p.queue.push({ seq, input: cleanInput({ throttle: raw[0], steer: raw[1], hand: raw[2] }) });
        });
        if (p.queue.length > RULES.maxQueuedInputs) p.queue.splice(0, p.queue.length - RULES.keepQueuedInputs);
    }

    // ---- One simulation tick -----------------------------------------------

    step() {
        this.tick++;
        for (const p of this.players.values()) {
            if (p.bot) {
                const input = this.ending ? DONUTS : this.crew.input(p);
                p.throttle = input.throttle; p.steer = input.steer; p.hand = input.hand;
                this.physics.setInput(p.id, input);
                continue;
            }
            if (!this.crates.length) this.school?.watch(this, p);       // with power-ups people drive differently: nothing to learn for the other maps
            const next = p.queue.shift();
            if (next) { p.lastSeq = next.seq; p.idleTicks = 0; }
            else if (++p.idleTicks < RULES.coastAfterTicks) continue;       // late packet: keep the last input
            const input = next ? next.input : cleanInput(null);
            p.throttle = input.throttle; p.steer = input.steer; p.hand = input.hand;
            this.physics.setInput(p.id, input);
        }
        const { impacts, hazards } = this.physics.step();
        for (const hit of impacts) if (hit.b) {
            if (hit.speedA >= CRASH.pushSpeed) this._pushed(hit.a, hit.b);
            if (hit.speedB >= CRASH.pushSpeed) this._pushed(hit.b, hit.a);
            this._resolveHit(hit);
        }
        if (this.tick % 6 === 0) for (const { from, to } of this.physics.pushes()) this._pushed(from, to);      // a long, slow shove
        for (const h of hazards) this._hazardDeath(h);
        if (this.tick % 6 === 0 && !this.ending) { this._collectCoins(); this._collectCrates(); }
    }

    /** Two cars met: shared/crash.mjs says who is hurt and how much. */
    _resolveHit(hit) {
        if (this.matchState !== 'playing' || hit.closing < CRASH.minHitSpeed) return;
        const { a, b, at } = hit, p1 = this.players.get(a), p2 = this.players.get(b), now = Date.now();
        if (!p1 || !p2 || p1.health <= 0 || p2.health <= 0) return;
        if (now < p1.invulnerableUntil || now < p2.invulnerableUntil) return;

        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (now - (this._hitCooldowns.get(key) || 0) < CRASH.cooldownMs) return;
        this._hitCooldowns.set(key, now);

        const { type, aHits, toA, toB, force } = crashDamage(hit, vehicleSpec(p1.vehicleType), vehicleSpec(p2.vehicleType));
        const blocked = [], through = (p, damage) => {
            if (!damage || this.tick >= p.shieldUntil) return damage;
            p.shieldUntil = 0; blocked.push(p.id);
            return 0;
        };
        const toP1 = through(p1, toA), toP2 = through(p2, toB);
        this._hurt(p1, b, toP1); this._hurt(p2, a, toP2);
        const [attacker, victim, damage, attackerDamage] = aHits ? [p1, p2, toP2, toP1] : [p2, p1, toP1, toP2];
        this._say('hit', { attackerId: attacker.id, victimId: victim.id, type, damage: r2(damage), attackerDamage: r2(attackerDamage),
                           force: r2(force), at: [r2(at.x), r2(at.y), r2(at.z)], ...(blocked.length && { blocked }) });

        this.crew.hit(attacker, victim, type, damage, attackerDamage);

        const dead = [[attacker, victim], [victim, attacker]].filter(([, to]) => to.health <= 0);   // a head-on can wreck both, and then both score
        const paid = dead.map(([from, to]) => this._pay(from, to));
        dead.forEach(([from, to], i) => this._die(to, from.id, from.name, null, paid[i]));
    }

    /** `from` shoved `to`: a fall soon after is theirs, damage or not. */
    _pushed(from, to) {
        const p = this.players.get(to);
        if (p && this.players.has(from)) p.thrownBy = { id: from, until: this.tick + CRASH.pushClaim * TICK_RATE };
    }

    _hurt(p, from, damage) {
        if (!damage) return;
        p.health = Math.max(0, p.health - damage);
        const sum = (p.hurtBy.get(from) ?? 0) + damage; p.hurtBy.delete(from); p.hurtBy.set(from, sum);      // latest last
    }

    _hazardDeath({ id, type }) {
        const p = this.players.get(id);
        if (!p || p.health <= 0) return;
        if (this.isLoading(p) || this.ending) { this._spawn(p); this._say('playerRespawned', this.describe(p)); return; }     // pushed in before its driver could see anything, or while celebrating
        if (p.kills > 0) p.kills--;
        p.health = 0;
        const thrower = p.thrownBy && this.tick <= p.thrownBy.until && this.players.get(p.thrownBy.id);
        const by = thrower || this._mostDamage(p);         // pushed or thrown in, or else: jumping in is no way out, whoever hurt this car most gets the wreck
        if (by) { this._die(p, by.id, by.name, type, this._pay(by, p)); return; }
        this._die(p, null, type === 'river' ? '🌊 The River' : '💀 The Pit', type);
    }

    /** The opponent who did this car the most damage in this life; equal → the latest one. null: nobody, or they left. */
    _mostDamage(p) {
        let best = null, most = 0;
        for (const [id, damage] of p.hurtBy) if (damage >= most && this.players.has(id)) { best = this.players.get(id); most = damage; }
        return best;
    }

    // ---- Most wanted, final minute -----------------------------------------

    get finalMinute() { return this.matchState === 'playing' && this.matchTimeLeft <= RULES.finalSeconds; }
    /** What a coin counts now. */
    get times() { return this.finalMinute ? RULES.finalTimes : 1; }

    /** A kill for `from`. Returns the coins it paid. */
    _pay(from, victim) {
        const paid = (this.wanted?.id === victim.id ? this.wanted.reward : RULES.killReward) * this.times;
        from.kills++; from.coins += paid;
        return paid;
    }

    /** The one with the most kills; equal → whoever had the crown keeps it. */
    _findWanted() {
        if (this.matchState !== 'playing') return;
        let best = this.wanted && this.players.get(this.wanted.id);
        for (const p of this.players.values()) if (!best || p.kills > best.kills) best = p;
        if (!best || best.kills < RULES.wanted.kills) best = null;
        if ((best?.id ?? null) === (this.wanted?.id ?? null)) return;
        this.wanted = best && { id: best.id, alive: 0, reward: RULES.wanted.reward };
        this._say('wanted', this.getWanted());
    }
    _setReward(alive) {
        const w = this.wanted, { reward, every, grow, most } = RULES.wanted, now = Math.min(most, reward + grow * Math.floor(alive / every));
        w.alive = alive;
        if (now !== w.reward) { w.reward = now; this._say('wanted', this.getWanted()); }
    }
    getWanted() { return this.wanted && { id: this.wanted.id, name: this.players.get(this.wanted.id).name, reward: this.wanted.reward }; }

    _die(victim, killerId, killerName, hazard = null, paid = 0) {
        victim.deaths++;
        const wanted = this.wanted?.id === victim.id;
        if (wanted) this._setReward(0);                     // the next life starts cheap again
        this.crew.died(victim.id, killerId); this.crew.lose(victim.id);
        const { p } = this.physics.getState(victim.id);
        this.physics.setEnabled(victim.id, false);
        this._say('playerDied', { killerId, killerName, victimId: victim.id, victimName: victim.name, hazard, at: p.map(r2), paid, wanted });
        this._findWanted();
        this._dropCoins(p[0], p[2]);
        this._say('leaderboard', this.getLeaderboard());
    }

    // ---- Coins -------------------------------------------------------------

    _dropCoins(x, z, count = 5) {
        // Never in the water or down a pit, where nobody could fetch them.
        if (Math.abs(z - HALF) < 16) z = z < HALF ? RIVER.z1 - 7 : RIVER.z2 + 7;
        const pit = this.layout.pits.find(h => Math.hypot(h.x - x, h.z - z) < h.radius + 4);
        if (pit) { const a = Math.atan2(x - pit.x, z - pit.z); x = pit.x + Math.sin(a) * (pit.radius + 6); z = pit.z + Math.cos(a) * (pit.radius + 6); }
        const made = [];
        for (let i = 0; i < count; i++) {
            const c = { id: `c${this._coinCounter++}`, x: r2(clamp(x + (Math.random() - 0.5) * 6, 6, 294)), z: r2(clamp(z + (Math.random() - 0.5) * 6, 6, 294)),
                        value: 1, expiresAt: Date.now() + RULES.coinLifetimeMs };
            this.coins.set(c.id, c); made.push({ id: c.id, x: c.x, z: c.z, value: c.value });
        }
        this._say('coinsSpawned', made);
    }

    _collectCoins() {
        if (!this.coins.size) return;
        const gone = [];
        for (const p of this.players.values()) {
            if (p.health <= 0) continue;
            const { p: pos } = this.physics.getState(p.id);
            let got = 0;
            for (const [id, c] of this.coins) if (Math.hypot(pos[0] - c.x, pos[2] - c.z) < RULES.coinPickupRange) { this.coins.delete(id); gone.push(id); got += c.value * this.times; }
            if (got) { p.coins += got; this._say('coinCollected', { coins: p.coins }, p.id); }
        }
        if (gone.length) this._say('coinsRemoved', gone);
    }

    // ---- Power-ups ---------------------------------------------------------

    _collectCrates() {
        for (const [i, c] of this.crates.entries()) {
            if (!c.power) {
                if (this.tick < c.backAt) continue;
                c.power = pickOne(POWER_IDS); this._say('crate', { i, power: c.power });
            }
            for (const p of this.players.values()) {
                if (p.health <= 0 || p.power === c.power) continue;             // another kind is swapped for the one carried
                const { p: pos } = this.physics.getState(p.id);
                if (Math.hypot(pos[0] - c.x, pos[2] - c.z) > CRATE.range || pos[1] > 3) continue;
                p.power = c.power; c.power = null; c.backAt = this.tick + CRATE.backAfter * TICK_RATE;
                this._say('crate', { i, power: null, by: p.id, got: p.power });
                break;
            }
        }
    }

    /** Use the power-up carried. Returns whether it did anything. */
    usePower(id) {
        const p = this.players.get(id), now = Date.now();
        if (!p?.power || p.health <= 0 || this.matchState !== 'playing') return false;
        const kind = p.power, { heal, seconds } = POWERS[kind];
        if (kind === 'repair' && p.health >= p.maxHealth) return false;         // nothing to mend: keep it
        p.power = null;
        if (kind === 'nitro') this.physics.boost(id, seconds);
        if (kind === 'repair') { p.health = Math.min(p.maxHealth, p.health + p.maxHealth * heal); if (p.health >= p.maxHealth) p.hurtBy.clear(); }      // as good as new: nothing to claim
        if (kind === 'shield') p.shieldUntil = this.tick + seconds * TICK_RATE;
        if (kind === 'shock') {
            const thrown = this.physics.shock(id, [...this.players.values()].filter(o => now < o.invulnerableUntil).map(o => o.id));
            for (const o of thrown) this.players.get(o).thrownBy = { id, until: this.tick + POWERS.shock.claim * TICK_RATE };
            this._say('power', { id, kind, at: this.physics.getState(id).p.map(r2) });
            this._shockHurts(p, thrown.map(o => this.players.get(o)));
            return true;
        }
        this._say('power', { id, kind, at: this.physics.getState(id).p.map(r2) });
        return true;
    }

    _shockHurts(p, thrown) {
        const [x, , z] = this.physics.getState(p.id).p, dead = [];
        for (const o of thrown) {
            const at = this.physics.getState(o.id).p, blocked = this.tick < o.shieldUntil, damage = blocked ? 0 : shockDamage(Math.hypot(at[0] - x, at[2] - z));
            if (blocked) o.shieldUntil = 0;
            this._hurt(o, p.id, damage);
            this._say('hit', { attackerId: p.id, victimId: o.id, type: 'shock', damage: r2(damage), attackerDamage: 0, force: 0, at: at.map(r2), ...(blocked && { blocked: [o.id] }) });
            this.crew.hit(p, o, 'shock', damage, 0);
            if (o.health <= 0) dead.push(o);
        }
        for (const o of dead) this._die(o, p.id, p.name, null, this._pay(p, o));
    }

    getCrates() { return this.crates.map(c => c.power); }

    getCoins() { return [...this.coins.values()].map(({ id, x, z, value }) => ({ id, x, z, value })); }

    // ---- What browsers are told --------------------------------------------

    /** Everything about one player (sent on join / respawn / new round). */
    describe(p) {
        return { id: p.id, name: p.name, looks: p.looks, vehicleType: p.vehicleType, health: p.health, maxHealth: p.maxHealth,
                 kills: p.kills, coins: p.coins, life: p.life, state: this.physics.getState(p.id) };
    }
    describePlayers() { return [...this.players.values()].map(p => this.describe(p)); }

    /** Compact state, 20×/s: [id, life, lastSeq, health, coins, throttle, steer, pos…, quat…, vel…, angvel…, wheelAngle, handbrake, grip… (7), power carried, shield on] */
    getSnapshot() {
        const out = [];
        for (const p of this.players.values()) {
            const s = this.physics.getState(p.id);
            out.push([p.id, p.life, p.lastSeq, Math.round(p.health), p.coins, r2(p.throttle), r2(p.steer),
                ...s.p.map(r3), ...s.q.map(r4), ...s.v.map(r2), ...s.w.map(r2), r3(s.steer), p.hand, ...s.grip.map(r2),
                POWER_IDS.indexOf(p.power) + 1, this.tick < p.shieldUntil ? 1 : 0]);
        }
        return out;
    }

    getLeaderboard() {
        return [...this.players.values()].sort((a, b) => b.kills - a.kills).slice(0, 10)
            .map(({ id, name, kills, deaths, vehicleType, coins }) => ({ id, name, kills, deaths, vehicleType, coins }));
    }
}
export { TICK_RATE };
