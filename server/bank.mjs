// ============================================================================
// bank.mjs — Coins left over at the end of a round, and the looks bought with
// them. There is no database: every player's browser keeps its own purse, and the
// server signs it so that the numbers in it cannot be edited.
//
// purse = { id, n, coins, own: ['paint.gold', …] }, n goes up with every change.
// save  = the purse and its signature, as one string.
//
// The newest purses are also remembered here. So an old copy (a lost answer, a
// second tab, somebody trying to get spent coins back) is replaced by the newest
// one, at least until the server restarts.
// ============================================================================
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { lookOf } from '../shared/looks.mjs';

const MOST = 99999, LONGEST = 4000;

export class Bank {
    constructor(key, remember = 5000) { this.key = key; this.remember = remember; this.newest = new Map(); }

    _mark(body) { return createHmac('sha256', this.key).update(body).digest(); }
    save(purse) { const body = Buffer.from(JSON.stringify(purse)).toString('base64url'); return `${body}.${this._mark(body).toString('base64url')}`; }

    /** The purse in a save; a new, empty one if there is none or it was tampered with. */
    open(save) {
        const purse = this._read(save) ?? { id: randomBytes(9).toString('base64url'), n: 0, coins: 0, own: [] };
        return this.latest(purse);
    }
    _read(save) {
        if (typeof save !== 'string' || save.length > LONGEST) return null;
        const [body, mark, more] = save.split('.');
        if (!mark || more !== undefined) return null;
        const given = Buffer.from(mark, 'base64url'), right = this._mark(body);
        if (given.length !== right.length || !timingSafeEqual(given, right)) return null;
        try { return JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
    }
    latest(purse) { const known = this.newest.get(purse.id); return known && known.n > purse.n ? known : purse; }

    _change(purse, change) {
        const next = { ...purse, ...change, n: purse.n + 1 };
        this.newest.delete(next.id); this.newest.set(next.id, next);            // at the end = used last
        if (this.newest.size > this.remember) this.newest.delete(this.newest.keys().next().value);
        return next;
    }
    add(purse, coins) { purse = this.latest(purse); return this._change(purse, { coins: Math.min(MOST, purse.coins + coins) }); }

    /** → { purse, ok }. Buying something twice costs nothing. */
    buy(purse, key) {
        purse = this.latest(purse);
        const thing = lookOf(key);
        if (!thing) return { purse, ok: false };
        if (!thing.price || purse.own.includes(key)) return { purse, ok: true };
        if (purse.coins < thing.price) return { purse, ok: false };
        return { purse: this._change(purse, { coins: purse.coins - thing.price, own: [...purse.own, key] }), ok: true };
    }
}

/**
 * The key comes from BANK_KEY. At home one is made up and kept in data/. A live server without
 * one gets no bank: with a new key after every restart, everybody would lose their coins.
 */
export function openBank(root, env = process.env) {
    if (env.BANK_KEY) {
        if (env.BANK_KEY.length >= 16) return new Bank(env.BANK_KEY);
        console.warn('[Bank] closed: BANK_KEY must have at least 16 characters'); return null;
    }
    if (env.NODE_ENV === 'production') { console.warn('[Bank] closed: set BANK_KEY to let players keep coins'); return null; }
    const file = path.join(root, 'data', 'bank.key');
    try { return new Bank(readFileSync(file, 'utf8').trim()); } catch { /* the first time */ }
    const key = randomBytes(32).toString('hex');
    try { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, key, { flag: 'wx' }); } catch (e) { console.warn('[Bank] key not kept:', e.message); }
    return new Bank(key);
}
