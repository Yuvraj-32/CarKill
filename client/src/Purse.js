// ============================================================================
// Purse.js — The coins and looks kept on this device. What is in the purse is
// decided and signed by the server (server/bank.mjs); here it is only stored,
// read and shown. What the player wears is their own choice, from what they own.
// ============================================================================
import { SERVER } from './App.js';
import { LOOKS, wear } from '../../shared/looks.mjs';

const SAVE = 'wreckoning.purse', WORN = 'wreckoning.looks';
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: kept until the page closes */ } };
/** The numbers inside a save. Changing them here is useless: the signature would no longer fit. */
const read = (save) => { try { const p = JSON.parse(atob(save.split('.')[0].replaceAll('-', '+').replaceAll('_', '/'))); return { n: p.n, coins: p.coins, own: p.own }; } catch { return { n: 0, coins: 0, own: [] }; } };

class Purse {
    constructor() { this.keep(get(SAVE) ?? '', false); try { this.wanted = JSON.parse(get(WORN)) ?? {}; } catch { this.wanted = {}; } }

    keep(save, write = true) { this.save = save; Object.assign(this, read(save)); if (write) set(SAVE, save); }
    owns(kind, id) { return !LOOKS[kind][id].price || this.own.includes(`${kind}.${id}`); }
    /** { paint, flame, win } as they will be seen. */
    get looks() { return wear(this.wanted, this.own); }
    choose(kind, id) { this.wanted = { ...this.looks, [kind]: id }; set(WORN, JSON.stringify(this.wanted)); }

    /** Ask the server: is this still right? With `buy` ('paint.gold') also buy that. → did it work? */
    async ask(buy) {
        const mine = get(SAVE); if (mine && mine !== this.save && read(mine).n > this.n) this.keep(mine, false);        // another tab was here
        const r = await fetch(`${SERVER}/bank`, { method: 'POST', body: JSON.stringify({ save: this.save, buy }), signal: AbortSignal.timeout?.(buy ? 15000 : 90000) });
        if (!r.ok) throw new Error(`Answer ${r.status}`);
        const { ok, save } = await r.json();
        this.keep(save);
        return ok;
    }
}
export const purse = new Purse();
