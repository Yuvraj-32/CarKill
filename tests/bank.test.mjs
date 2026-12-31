// The coin bank: purses that cannot be edited, buying looks, coins kept at the end of a round.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { Bank, openBank } from '../server/bank.mjs';
import { GameRoom } from '../server/GameRoom.js';
import { LOOKS, KINDS, FREE, lookOf, wear } from '../shared/looks.mjs';

const KEY = 'only-for-the-tests-1234', forge = (save, change) => { const [body, mark] = save.split('.'); return `${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), ...change })).toString('base64url')}.${mark}`; };

test('catalogue: one free thing of each kind, first; nothing in it can change driving or fighting', () => {
    const allowed = new Set(['name', 'price', 'about', 'color', 'finish', 'hot', 'core', 'icon', 'wave', 'notes', 'ring', 'effect', 'hit', 'every', 'beats', 'colors']);
    for (const k of KINDS) {
        const rows = Object.values(LOOKS[k]);
        assert.equal(rows[0].price, 0); assert.ok(rows.slice(1).every(r => Number.isInteger(r.price) && r.price > 0));
        for (const r of rows) for (const f of Object.keys(r)) assert.ok(allowed.has(f), f);
    }
    for (const bad of ['paint', 'paint.', 'paint.nope', 'paint.toString', '__proto__.x', 'constructor.name', 'paint.gold.x', null, 5, {}]) assert.equal(lookOf(bad), null, String(bad));
});

test('a purse survives a server restart, and an edited one is worth nothing', () => {
    const bank = new Bank(KEY); let p = bank.open('');
    p = bank.add(p, 200); const save = bank.save(p);
    assert.equal(new Bank(KEY).open(save).coins, 200, 'after a restart');
    for (const bad of [forge(save, { coins: 9999 }), forge(save, { own: ['paint.gold'] }), save + 'x', save.slice(0, -2), 'a.b', '.', 'x'.repeat(5000), null, 7, {}, []]) assert.equal(new Bank(KEY).open(bad).coins, 0, String(bad).slice(0, 30));
    assert.equal(new Bank('another key of 16+').open(save).coins, 0);
});

test('buying: price taken once, never below zero, old copies do not bring coins back', () => {
    const bank = new Bank(KEY); let p = bank.add(bank.open(''), LOOKS.paint.cherry.price + 5); const before = bank.save(p);
    assert.equal(bank.buy(p, 'paint.gold').ok, false); assert.equal(bank.buy(p, 'nope.x').ok, false); assert.equal(bank.buy(p, 'paint.rust').ok, true);
    let r = bank.buy(p, 'paint.cherry'); assert.ok(r.ok); assert.equal(r.purse.coins, 5); assert.deepEqual(r.purse.own, ['paint.cherry']);
    r = bank.buy(r.purse, 'paint.cherry'); assert.ok(r.ok); assert.equal(r.purse.coins, 5, 'twice');
    const again = bank.open(before); assert.equal(again.coins, 5); assert.deepEqual(again.own, ['paint.cherry']);
    assert.equal(bank.add(p, 10).coins, 15, 'a round that began before the purchase');
    const small = new Bank(KEY, 3); for (let i = 0; i < 50; i++) small.add(small.open(''), 1); assert.equal(small.newest.size, 3, 'memory stays small');
});

test('everybody only wears what they own', () => {
    assert.deepEqual(wear({ paint: 'gold', flame: 'ice', win: 'fire' }, ['flame.ice']), { ...FREE, flame: 'ice' });
    for (const bad of [null, undefined, 'x', 5, { paint: {}, flame: ['ice'], win: '__proto__' }]) assert.deepEqual(wear(bad, ['paint.gold']), FREE);
});

test('round end: people keep what they have left, bots nothing; the match itself starts from 0', () => {
    const bank = new Bank(KEY), room = new GameRoom({ bots: 1, bank });
    const old = bank.save(bank.buy(bank.add(bank.open(''), LOOKS.flame.ice.price + 10), 'flame.ice').purse);
    const a = room.addPlayer('A', 'A', 'car', null, false, { save: old, looks: { flame: 'ice', paint: 'gold' } }), b = room.addPlayer('B', 'B', 'car');
    assert.deepEqual(room.describe(a).looks, { ...FREE, flame: 'ice' }); assert.equal(a.coins, 0, 'kept coins buy no vehicles');
    a.coins = 7; for (const p of room.players.values()) if (p.bot) p.coins = 9;
    room.matchTimeLeft = 1; room.drainMessages(); assert.ok(room.secondPassed());
    const paid = room.drainMessages().filter(m => m.event === 'banked');
    assert.equal(paid.length, 1); assert.equal(paid[0].to, 'A'); assert.equal(paid[0].data.added, 7); assert.equal(bank.open(paid[0].data.save).coins, 17);
    room.secondPassed(); assert.ok(!room.drainMessages().some(m => m.event === 'banked'), 'only once');
    room.startNewRound(); assert.equal(a.coins, 0); assert.equal(b.coins, 0); assert.equal(room.describe(a).looks.flame, 'ice');
    const none = new GameRoom(); assert.deepEqual(none.addPlayer('C', 'C', 'car', null, false, { save: old, looks: { flame: 'ice' } }).looks, FREE, 'no bank, no looks');
});

test('a live server without a proper key has no bank', () => {
    const warn = console.warn; console.warn = () => {};
    try { assert.equal(openBank('.', { NODE_ENV: 'production' }), null); assert.equal(openBank('.', { BANK_KEY: 'short' }), null); assert.ok(openBank('.', { NODE_ENV: 'production', BANK_KEY: KEY })); } finally { console.warn = warn; }
});

test('over the network: look, buy, join wearing it', async () => {
    const PORT = 3392, url = `http://127.0.0.1:${PORT}`, bank = new Bank(KEY), sockets = [];
    const server = spawn(process.execPath, ['server/index.js'], { cwd: path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), env: { ...process.env, PORT, LEARN: '0', BOTS: '0', NODE_ENV: 'production', BANK_KEY: KEY }, stdio: 'ignore' });
    try {
        for (let i = 0; ; i++) { try { assert.equal((await (await fetch(`${url}/arena`)).json()).bank, true); break; } catch (e) { if (i > 100) throw e; await new Promise(r => setTimeout(r, 100)); } }
        const ask = (body) => fetch(`${url}/bank`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
        for (const bad of ['', 'nonsense', '{']) assert.equal((await ask(bad)).status, 400, bad);
        for (const odd of ['null', '5', '{"save":{},"buy":{}}']) assert.equal((await ask(odd)).status, 200, odd);
        const rich = bank.save(bank.add(bank.open(''), 200)), r = await (await ask({ save: rich, buy: 'win.fire' })).json();
        assert.ok(r.ok); assert.equal(bank.open(r.save).coins, 200 - LOOKS.win.fire.price);
        const join = (data) => new Promise((ok) => { const s = io(url, { forceNew: true }); sockets.push(s); s.on('connect', () => s.emit('playerJoin', data)); s.on('init', (d) => ok({ s, d })); });
        const a = await join({ name: 'A', save: r.save, looks: { win: 'fire', paint: 'gold' } }), b = await join({ name: 'B' });
        assert.deepEqual(b.d.players.find(p => p.id === a.s.id).looks, { ...FREE, win: 'fire' });
    } finally { sockets.forEach(s => s.disconnect()); server.kill(); }
});
