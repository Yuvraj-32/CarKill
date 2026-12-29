// ============================================================================
// LoadingScreen.js — What you see between PLAY and the arena: how to play and how
// to win, acted out by toy cars, while your own car drives to the finish line as
// the progress bar. Everything moves by transform and opacity only, so the browser
// keeps it smooth even while the arena is being built.
// ============================================================================
const W = 240, H = 140;                 // every picture is drawn at this size and scaled to fit
const SEEN_KEY = 'wreckoning.howto';
const stored = (() => { try { return localStorage; } catch { return null; } })();       // private mode

const toy = (color, spikes = true) => `<svg viewBox="-23 -13 46 26" width="46" height="26">
    <g fill="#15151b"><rect x="-16" y="-13" width="10" height="5" rx="2"/><rect x="7" y="-13" width="10" height="5" rx="2"/><rect x="-16" y="8" width="10" height="5" rx="2"/><rect x="7" y="8" width="10" height="5" rx="2"/></g>
    ${spikes ? '<path d="M17-7l6 2-6 2zM17-1.500l6 1.500-6 1.500zM17 3l6 2-6 2z" fill="#d5d8e2"/>' : ''}
    <rect x="-20" y="-9.500" width="38" height="19" rx="6" fill="${color}"/><rect x="-20" y="-9.500" width="38" height="8" rx="6" fill="#fff" opacity=".2"/>
    <rect x="-9" y="-7" width="16" height="14" rx="4" fill="#10131c"/><rect x="-6" y="-6" width="9" height="12" rx="3" fill="${color}"/>
    <path d="M15-7h3v4h-3zM15 3h3v4h-3z" fill="#fff6c4"/></svg>`;
const MINE = '#ff8a2b', THEIRS = '#3d8bff', COIN = '<i class="ls-coin"></i>', BOOM = '<i class="ls-boom"></i>', CROSS = '<b class="ls-cross">✕</b>';

const ease = (t) => t * t * (3 - 2 * t), clamp = (v) => Math.max(0, Math.min(1, v));
/** 0 before a, 1 after b, smooth in between. */
const ramp = (t, a, b) => ease(clamp((t - a) / (b - a)));
const line = (t, a, b) => clamp((t - a) / (b - a));
const show = (t, a, b, f = .04) => ramp(t, a, a + f) * (1 - ramp(t, b - f, b));

/** Four pictures. An actor's pose(t) says where it is at t = 0 … 1 of the loop: { x, y, r (degrees), s, o }. */
const PICTURES = [
    { title: 'WRECK CARS', text: 'Ram the <b>side</b>: it hurts most. Head-on hurts <b>both</b> of you.', ms: 3600, ground: '<div class="ls-road" style="top:48px"></div>', actors: [
        { html: toy(THEIRS), pose: t => ({ x: 150 + 34 * ramp(t, .42, .62), y: 165 - 95 * line(t, .05, .42), r: -90 + 130 * ramp(t, .42, .66), o: 1 - ramp(t, .74, .8) }) },
        { html: toy(MINE), pose: t => ({ x: -30 + 152 * line(t, .1, .42) + 12 * ramp(t, .42, .56) + 180 * ramp(t, .78, .98), y: 70, r: 0 }) },
        { html: BOOM, pose: t => ({ x: 146, y: 70, s: .3 + ramp(t, .41, .5), o: show(t, .41, .54) }) },
        { html: BOOM, pose: t => ({ x: 184, y: 70, s: .4 + 1.5 * ramp(t, .72, .84), o: show(t, .72, .88) }) },
        { html: '<b class="ls-pop">+1 WRECK</b>', pose: t => ({ x: 168, y: 46 - 22 * ramp(t, .76, .95), o: show(t, .76, .98) }) }
    ] },
    { title: 'GRAB COINS', text: 'Wrecks pay coins. Next time you respawn, buy a <b>stronger ride</b>.', ms: 4200, ground: '', actors: [
        ...[[70, 78], [100, 64], [130, 76], [160, 66]].map(([x, y], i) => ({ html: COIN, pose: t => { const at = .13 + i * .075, got = ramp(t, at, at + .05); return { x, y: y - 26 * got, s: ramp(t, 0, .05) * (1 + .4 * got), o: 1 - got }; } })),
        { html: toy(MINE), pose: t => ({ x: -30 + 235 * line(t, .02, .46), y: 71, r: 0, o: 1 - ramp(t, .46, .5) }) },
        { html: '<i class="ls-ray"></i>', pose: t => ({ x: 120, y: 68, r: 80 * t, s: ramp(t, .52, .62), o: show(t, .52, .98) }) },
        { html: '<img src="/assets/thumbs/monster.webp" width="128" height="80" alt="">', pose: t => ({ x: 120, y: 68, s: .5 + .5 * ramp(t, .54, .64), o: show(t, .53, .98) }) }
    ] },
    { title: 'STAY ALIVE', text: 'River or pit? Instant wreck, and you <b>lose a point</b>. Use the bridge.', ms: 4000, ground: '<div class="ls-river"></div><div class="ls-bridge"></div>', actors: [
        { html: toy(MINE), pose: t => ({ x: -30 + 300 * line(t, .02, .6), y: 38, r: 0 }) },
        { html: toy(THEIRS), pose: t => { const f = ramp(t, .5, .68); return { x: -30 + 152 * line(t, .2, .55), y: 104 + 6 * f, r: 40 * f, s: 1 - .75 * f, o: 1 - ramp(t, .6, .7) }; } },
        { html: '<i class="ls-ring"></i>', pose: t => ({ x: 122, y: 108, s: .2 + 1.2 * ramp(t, .56, .82), o: show(t, .56, .84, .1) }) },
        { html: CROSS, pose: t => ({ x: 122, y: 104, s: .4 + .6 * ramp(t, .68, .74), o: show(t, .68, .97) }) }
    ] },
    { title: 'WIN', text: '<b>Most wrecks</b> when the 10 minutes run out wins the match.', ms: 4600, ground: '', actors: [
        { html: '<div class="ls-row"><i style="background:#3d8bff"></i>RIVAL<b>4</b></div>', pose: t => ({ x: 88, y: 50 + 34 * ramp(t, .4, .52) }) },
        { html: '<div class="ls-row"><i style="background:#8c62ff"></i>BLAZE<b>2</b></div>', pose: () => ({ x: 88, y: 118 }) },
        { html: '<div class="ls-row ls-me"><i style="background:#ff8a2b"></i>YOU<b></b></div>', pose: t => ({ x: 88, y: 84 - 34 * ramp(t, .4, .52), s: 1 + .08 * show(t, .4, .56, .06) }) },
        ...[3, 4, 5].map((n, i) => ({ html: `<b class="ls-count">${n}</b>`, pose: t => ({ x: 143, y: 84 - 34 * ramp(t, .4, .52), o: line(t, .14 * i, .14 * i + .01) * (i < 2 ? 1 - line(t, .14 * (i + 1), .14 * (i + 1) + .01) : 1) }) })),
        ...['0:03', '0:02', '0:01', '0:00'].map((s, i) => ({ html: `<b class="ls-clock">${s}</b>`, pose: t => ({ x: 88, y: 16, o: line(t, .15 * i, .15 * i + .01) * (i < 3 ? 1 - line(t, .15 * (i + 1), .15 * (i + 1) + .01) : 1) }) })),
        { html: '<span class="ls-cup">🏆</span>', pose: t => ({ x: 200, y: 76, s: ramp(t, .56, .66) * (1 + .12 * Math.sin(t * 40) * show(t, .56, .8, .08)), o: show(t, .55, .98) }) }
    ] }
];

const KEYS = {
    touch: [['◀', '▶', 'steer'], ['▲', 'gas'], ['▼', 'brake'], ['DRIFT', 'slide round corners']],
    keyboard: [['A', 'D', 'steer'], ['W', 'gas'], ['S', 'brake'], ['SPACE', 'slide round corners']]
};
const STEPS = 48;

export class LoadingScreen {
    /** @param vehicle the player's own, which drives along the progress bar */
    constructor(vehicle, touch) {
        this.open = true;
        this._firstTime = !stored?.getItem(SEEN_KEY);
        const el = this.el = document.createElement('div');
        el.id = 'loading-screen';
        el.innerHTML = `
            <header><h1>HOW TO PLAY</h1><p>Ram, wreck and outlast everyone. <b>Most wrecks in 10 minutes wins.</b></p></header>
            <div class="ls-cards">${PICTURES.map(({ title, text, ground }, i) => `<section class="ls-card" style="--i:${i}"><div class="ls-view"><div class="ls-board">${ground}</div></div><h2>${title}</h2><p>${text}</p></section>`).join('')}</div>
            <div class="ls-keys">${KEYS[touch ? 'touch' : 'keyboard'].map(k => `<span>${k.slice(0, -1).map(c => `<kbd>${c}</kbd>`).join('')}${k.at(-1)}</span>`).join('')}</div>
            <footer><div class="ls-track"><div class="ls-done"></div><div class="ls-driver"><img src="/assets/thumbs/${vehicle}.webp" alt=""></div><div class="ls-flag"></div></div>
                <p class="ls-status" role="status">Starting the engine…</p><button type="button" class="ls-go" hidden>START DRIVING</button></footer>`;
        document.body.append(el);
        this.$ = (c) => el.querySelector('.ls-' + c);

        el.querySelectorAll('.ls-board').forEach((board, i) => {
            const { actors, ms } = PICTURES[i];
            for (const { html, pose } of actors) {
                const a = document.createElement('div'); a.className = 'ls-actor'; a.innerHTML = html; board.append(a);
                a.animate(Array.from({ length: STEPS * 2 + 1 }, (_, n) => {
                    const { x, y, r = 0, s = 1, o = 1 } = pose(n / STEPS / 2);
                    return { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${r}deg) scale(${Math.max(s, .001)})`, opacity: o };
                }), { duration: ms, iterations: Infinity });
            }
        });
        this._fit = new ResizeObserver(() => el.querySelectorAll('.ls-view').forEach(v => { v.firstChild.style.transform = `scale(${Math.max(v.clientWidth / W, v.clientHeight / H)})`; }));
        el.querySelectorAll('.ls-view').forEach(v => this._fit.observe(v));
    }

    /** Drive on to `part` (0 … 1) of the road, taking `seconds`: long when nobody knows how long it takes. */
    progress(part, text, seconds = 0.8) {
        if (!this.open) return;
        for (const c of ['done', 'driver']) this.$(c).style.transitionDuration = seconds + 's';
        this.$('done').style.transform = `scaleX(${part})`;
        this.$('driver').style.transform = `translateX(${(part - 1) * 100}%)`;
        if (text) this.say(text);
    }

    say(text, bad = false) { this.$('status').textContent = text; this.el.classList.toggle('ls-bad', bad); }

    /** The very first time, wait until the player has read it. The car joins only after this, so nobody can hit it meanwhile. */
    whenRead() {
        if (!this._firstTime || !this.open) return Promise.resolve();
        const go = this.$('go');
        this.say('Ready when you are!'); go.hidden = false; go.focus({ preventScroll: true });
        return new Promise(done => go.addEventListener('click', () => {
            this._firstTime = false; go.hidden = true; go.blur();
            try { stored?.setItem(SEEN_KEY, '1'); } catch { /* private mode */ }
            done();
        }, { once: true }));
    }

    /** The connection dropped and returned while the player was still reading. */
    backOnline() { if (!this.$('go').hidden) this.say('Ready when you are!'); }

    failed(text) {
        this.say(text, true);
        const go = this.$('go'); go.textContent = 'TRY AGAIN'; go.hidden = false; go.onclick = () => location.reload();
    }

    close() {
        if (!this.open) return;
        this.progress(1, 'GO!', 0.25); this.open = false;
        this.el.classList.add('ls-bye');
        setTimeout(() => { this._fit.disconnect(); this.el.remove(); }, 650);
    }
}
