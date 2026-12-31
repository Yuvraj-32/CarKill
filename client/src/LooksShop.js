// ============================================================================
// LooksShop.js — "LOOKS" on the start screen: spend kept coins on paint, nitro
// flames and celebrations. All of it can be tried before buying.
// ============================================================================
import { LOOKS, KINDS } from '../../shared/looks.mjs';
import { purse } from './Purse.js';

const TABS = { paint: ['🎨', 'PAINT', 'Tap one to see it on the car.'], flame: ['🔥', 'FLAMES', 'Tap one to see it burn. In a match: NITRO, in Toy Land.'], win: ['🏆', 'CELEBRATIONS', 'Tap one to see and hear it. Everybody does when you win a round.'] };
const css = (c) => `rgb(${c.map(v => Math.round(Math.min(1, v / 3) ** 0.6 * 255)).join(' ')})`, hex = (n) => '#' + n.toString(16).padStart(6, '0');
const swatch = (kind, id, l) => {
    if (kind === 'win') return `<span class="lk-pic lk-win">${l.icon}</span>`;
    if (kind === 'flame') return `<span class="lk-pic lk-flame" style="--hot:${css(l.hot)};--core:${css(l.core)}"></span>`;
    return `<span class="lk-pic${l.finish?.[2] ? ' lk-rust' : l.finish ? ' lk-metal' : ''}" style="background-color:${hex(l.color)}"></span>`;
};

export class LooksShop {
    /** @param wear ({ paint, flame }) → show these on the car on the stage; flame null = no flames   @param celebrate (win) → show that celebration; null = stop */
    constructor({ wear, celebrate }) {
        this.wear = wear; this.celebrate = celebrate; this.kind = 'paint'; this.picked = null; this.busy = false;
        const $ = (id) => document.getElementById(id);
        this.menu = $('menu-screen'); this.open = $('looks-btn'); this.grid = $('looks-grid'); this.note = $('looks-note'); this.buy = $('looks-buy');
        $('looks-tabs').innerHTML = KINDS.map(k => `<button type="button" role="tab" data-kind="${k}">${TABS[k][0]} ${TABS[k][1]}</button>`).join('');
        this.tabs = [...$('looks-tabs').children];
        this.tabs.forEach(b => b.addEventListener('click', () => this._tab(b.dataset.kind)));
        this.open.addEventListener('click', () => this.toggle(true));
        $('looks-close').addEventListener('click', () => this.toggle(false));
        window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.isOpen) this.toggle(false); });
        this.buy.addEventListener('click', () => this._buy());
        this._show();
        this._coins();
    }
    /** The server has a bank: offer the shop, and ask what is in the purse. */
    async start() {
        if (this.started) return;
        this.started = true; this.open.hidden = false;
        try { await purse.ask(); } catch { /* the stored purse will do for now */ }
        this._coins(); this._show();
        if (this.isOpen) this._draw();
    }
    get isOpen() { return this.menu.classList.contains('looking'); }
    toggle(on) {
        this.menu.classList.toggle('looking', on);
        this.picked = null;
        if (!on) this.celebrate(null);
        if (on) this._tab(this.kind); else { this._show(); this.open.focus({ preventScroll: true }); }
        window.dispatchEvent(new Event('resize'));          // the car's stage has another size now
    }
    /** The car as it would look with what is picked now. */
    _show() {
        const now = { ...purse.looks, ...(this.picked && { [this.kind]: this.picked }) };
        this.wear({ paint: now.paint, flame: this.isOpen && this.kind === 'flame' ? now.flame : null });
    }
    _coins() { for (const el of document.querySelectorAll('[data-purse]')) el.textContent = purse.coins; }
    _tab(kind) { if (this.kind === 'win' && kind !== 'win') this.celebrate(null); this.kind = kind; this.picked = null; this._show(); this._draw(); this.grid.scrollLeft = 0; }

    _draw() {
        const { kind } = this, on = purse.looks[kind], keep = this.grid.scrollLeft;
        this.tabs.forEach(b => { const me = b.dataset.kind === kind; b.classList.toggle('selected', me); b.setAttribute('aria-selected', me); });
        this.grid.innerHTML = Object.entries(LOOKS[kind]).map(([id, l]) => {
            const mine = purse.owns(kind, id), state = id === on ? '✓ ON' : mine ? 'USE' : `🪙 ${l.price}`;
            return `<button type="button" class="look-card${id === on ? ' on' : ''}${id === (this.picked ?? on) ? ' selected' : ''}${mine ? '' : ' unowned'}" data-id="${id}">${swatch(kind, id, l)}<span class="lk-name">${l.name}</span><span class="lk-state">${state}</span></button>`;
        }).join('');
        for (const b of this.grid.children) b.addEventListener('click', () => this._pick(b.dataset.id));
        this.grid.scrollLeft = keep;
        const l = LOOKS[kind][this.picked], missing = l ? l.price - purse.coins : 0;
        this.buy.hidden = !this.picked; this.buy.disabled = this.busy || missing > 0;
        if (l) this.buy.textContent = this.busy ? 'ONE MOMENT…' : missing > 0 ? `${missing} COINS SHORT` : `BUY FOR ${l.price} COINS`;
        this.note.textContent = l && missing > 0 ? 'Coins you still have when a round ends are kept.' : TABS[kind][2];
    }
    _pick(id) {
        if (this.busy) return;
        const { kind } = this, mine = purse.owns(kind, id);
        this.picked = mine ? null : id;
        if (mine) purse.choose(kind, id);
        if (kind === 'win') this.celebrate(id); else this._show();
        this._draw();
    }
    async _buy() {
        const { kind, picked } = this;
        if (!picked || this.busy) return;
        this.busy = true; this._draw();
        let problem = '';
        try { if (await purse.ask(`${kind}.${picked}`)) { purse.choose(kind, picked); this.picked = null; } else problem = 'Not enough coins.'; }
        catch { problem = 'No answer from the server. Nothing was lost: try again.'; }
        this.busy = false; this._coins(); this._draw();
        if (problem) this.note.textContent = problem;
    }
}
