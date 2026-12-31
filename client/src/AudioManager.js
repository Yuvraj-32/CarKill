// ============================================================================
// AudioManager.js — Everything you hear. Two groups that can be switched off on
// their own: MUSIC (Music.js) and VEHICLE SOUNDS (engines, tyres, crashes and
// all other noises of the game). Nothing is loaded: every sound is calculated.
// ============================================================================
import { Music } from './Music.js';
import { Engine } from './Engine.js';

const KEYS = { music: 'wreckoning.music', vehicle: 'wreckoning.sounds' };
const load = (k) => { try { return localStorage.getItem(KEYS[k]) !== 'off'; } catch { return true; } };
const LEVEL = { music: 0.36, vehicle: 0.9 };
const EAR = 60, OTHERS = 2;             // metres at which another engine is no longer heard; how many at once

export class AudioManager {
    constructor() {
        this.ctx = null;
        this.on = { music: load('music'), vehicle: load('vehicle') };
        this.song = 'menu';
        this.engine = null; this.others = new Map(); this._heat = 0;
    }

    pause(on) { if (this.ctx) (on ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}); }

    /** Browsers allow sound only after a click or a key press: call it from one. */
    init(ctx = null) {
        if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!ctx && !AudioContext) return;
        const c = this.ctx = ctx || new AudioContext();
        this.limiter = c.createDynamicsCompressor(); this.limiter.threshold.value = -14; this.limiter.ratio.value = 6; this.limiter.attack.value = 0.004; this.limiter.release.value = 0.18;
        this.master = c.createGain(); this.master.gain.value = 0.8; this.limiter.connect(this.master).connect(c.destination);

        const seconds = 4, noise = this.noise = c.createBuffer(1, c.sampleRate * seconds, c.sampleRate), d = noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

        this.sfx = c.createGain(); this.sfx.gain.value = this.on.vehicle ? LEVEL.vehicle : 0; this.sfx.connect(this.limiter);
        this.musicOut = c.createGain(); this.musicOut.gain.value = LEVEL.music; { const air = c.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 3500; air.gain.value = 5; this.musicOut.connect(air).connect(this.limiter); }
        this.room = this._makeRoom(1.3); this.room.connect(this.musicOut);
        this.hall = this._makeRoom(1.6); this.hall.connect(this.sfx);
        this.music = new Music(c, this.musicOut, noise, this.room);
        this.music.play(this.song); this.music.set(this.on.music);
        this._setupTyres();
    }

    // ---- Switches ----------------------------------------------------------

    /** what: 'music' or 'vehicle'. Remembered for the next visit. */
    toggle(what) {
        const on = this.on[what] = !this.on[what];
        try { localStorage.setItem(KEYS[what], on ? 'on' : 'off'); } catch { /* private mode */ }
        if (!this.ctx) return on;
        if (what === 'music') this.music.set(on);
        else this.sfx.gain.setTargetAtTime(on ? LEVEL.vehicle : 0, this.ctx.currentTime, 0.05);
        return on;
    }

    /** 'menu' or a map. */
    setSong(id) { this.song = id; this.music?.play(id); }

    /** The final minute: the song runs faster, and doesn't calm down. */
    setRush(on) { this._rush = on; if (this.music) this.music.pace = on ? 1.18 : 1; }

    /** what: 'wanted' (somebody gets the crown), 'bounty' (we wrecked them) or 'final' (last minute) */
    playNews(what) {
        if (!this.ready) return;
        if (what === 'wanted') this._tones('sawtooth', [[392, 392, 0, 0.12, 0.09], [523, 523, 0.13, 0.12, 0.09], [784, 784, 0.26, 0.45, 0.1]]);
        if (what === 'bounty') this._tones('sine', [0, 1, 2, 3, 4, 5].map(i => [988 * 1.122 ** i, 988 * 1.122 ** i, i * 0.06, 0.22, 0.2]));
        if (what === 'final') this._tones('square', [0, 0.24, 0.48].flatMap(t => [[880, 880, t, 0.11, 0.08], [1175, 1175, t + 0.11, 0.11, 0.08]]));
    }

    /** A blow was given or taken: the music gets excited for a while. */
    fight() { this._heat = 14; }

    // ---- Engines, tyres, wind ----------------------------------------------

    _loop(type, freq, q, rate = 1) {
        const c = this.ctx, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
        src.buffer = this.noise; src.loop = true; src.playbackRate.value = rate; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
        src.connect(f).connect(g).connect(this.sfx); src.start(0, Math.random() * 3);
        return { f, g: g.gain };
    }
    _setupTyres() {
        this.squeal = [this._loop('bandpass', 940, 16), this._loop('bandpass', 1480, 20), this._loop('bandpass', 2600, 6)];
        this.road = this._loop('lowpass', 300, 0.6); this.wind = this._loop('bandpass', 900, 0.5);
    }

    /**
     * Our own car, every frame. ratio: speed / top speed, gas: 0…1, slip: m/s sideways.
     * others: [{ id, type, ratio, far, side }] — far in metres, side −1 (left) … 1.
     */
    drive(dt, { type, alive, ratio, gas, slip }, others = []) {
        if (!this.ctx || this.ctx.state === 'suspended') return;
        const t = this.ctx.currentTime;
        this._heat = Math.max(0, this._heat - dt); this.music.heat = this._heat > 0 || this._rush ? 1 : 0;
        if (this.engine?.type !== type) { this.engine?.stop(); this.engine = new Engine(this.ctx, this.sfx, type, this.noise, (e) => this._shift(e)); }
        this.engine.update(dt, alive ? ratio : 0, alive ? gas : 0, alive ? 0.62 : 0);
        const slide = alive ? Math.max(0, Math.min(1, (slip - 2.5) / 7)) * Math.min(1, ratio * 5) : 0, high = 0.9 + 0.25 * ratio + 0.04 * Math.sin(t * 31);
        this.squeal.forEach(({ f, g }, i) => { f.frequency.setTargetAtTime([940, 1480, 2600][i] * high, t, 0.05); g.setTargetAtTime(slide * [1.1, 0.75, 0.12][i], t, 0.06); });
        this.road.g.setTargetAtTime(alive ? 0.32 * Math.min(1, ratio * 1.4) : 0, t, 0.1); this.road.f.frequency.setTargetAtTime(180 + 420 * ratio, t, 0.1);
        this.wind.g.setTargetAtTime(alive ? 0.12 * ratio * ratio : 0, t, 0.15); this.wind.f.frequency.setTargetAtTime(600 + 900 * ratio, t, 0.15);

        const near = others.filter(o => o.far < EAR).sort((a, b) => a.far - b.far).slice(0, OTHERS), keep = new Set(near.map(o => o.id));
        for (const [id, e] of this.others) if (!keep.has(id)) { e.stop(); this.others.delete(id); }
        for (const o of near) {
            let e = this.others.get(o.id);
            if (e?.type !== o.type) { e?.stop(); this.others.set(o.id, e = new Engine(this.ctx, this.sfx, o.type, this.noise)); }
            e.update(dt, o.ratio, 0.6, 0.42 * (1 - o.far / EAR) ** 2, o.side * 0.8);
        }
    }

    /** Changing up at full throttle: a turbo sneezes, an old V8 pops. */
    _shift(e) {
        if (e.turbo) this._hiss(0.22, 'bandpass', 3400, 0.1 * e.turbo * 3, { to: 1500, q: 1.2 });
        else if (e.lumpy > 0.4) for (const d of [0.02, 0.09]) this._hiss(0.06, 'lowpass', 900, 0.35, { delay: d });
    }

    // ---- Weather -----------------------------------------------------------

    /** Steady rain. */
    setRain(on) {
        if (!this.ctx) return;
        if (on && !this.rain) this.rain = this._loop('bandpass', 1900, 0.35, 0.8);
        this.rain?.g.setTargetAtTime(on ? 0.09 : 0, this.ctx.currentTime, 0.8);
    }

    /** A low roll, some seconds after the flash. */
    playThunder(delay = 1) {
        if (!this.ready) return;
        const at = this.ctx.currentTime + delay, src = this.ctx.createBufferSource(), low = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
        src.buffer = this.noise; src.loop = true; src.playbackRate.value = 0.35; low.type = 'lowpass';
        low.frequency.setValueAtTime(260, at); low.frequency.exponentialRampToValueAtTime(60, at + 3);
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.7, at + 0.12); g.gain.linearRampToValueAtTime(0.3, at + 0.6); g.gain.linearRampToValueAtTime(0.5, at + 0.9); g.gain.exponentialRampToValueAtTime(0.001, at + 3.4);
        src.connect(low).connect(g); g.connect(this.sfx); g.connect(this.hall); src.start(at); src.stop(at + 3.5);
    }

    // ---- Single sounds -----------------------------------------------------

    get ready() { return !!this.ctx && this.ctx.state !== 'suspended'; }

    playCoin() { if (this.ready) this._tones('sine', [[988, 988, 0, 0.09, 0.2], [1319, 1319, 0.075, 0.34, 0.22], [2637, 2637, 0.075, 0.2, 0.06]]); }

    /** what: 'got' (a crate), 'blocked' (a shield took the hit) or the power-up used. near: 1 = our own … 0 */
    playPower(what, near = 1) {
        if (!this.ready || near < 0.05) return;
        const v = near * 0.3;
        if (what === 'got') this._tones('square', [[523, 523, 0, 0.09, v * 0.5], [659, 659, 0.07, 0.09, v * 0.5], [1047, 1047, 0.14, 0.2, v * 0.5]]);
        if (what === 'nitro') { this._tones('sawtooth', [[90, 420, 0, 0.9, v]]); this._hiss(1.3, 'bandpass', 700, v * 3, { to: 3200, q: 0.7, hall: 0.3 }); }
        if (what === 'repair') this._tones('sine', [[523, 540, 0, 0.18, v], [784, 800, 0.1, 0.18, v], [1175, 1200, 0.2, 0.35, v]]);
        if (what === 'shield') this._tones('triangle', [[220, 880, 0, 0.35, v], [440, 1320, 0.06, 0.4, v * 0.6]]);
        if (what === 'blocked') this._tones('triangle', [[1500, 700, 0, 0.35, v * 1.2], [2300, 1100, 0, 0.25, v * 0.6]]);
        if (what === 'shock') { this._tones('sine', [[170, 32, 0, 0.7, v * 2.6]]); this._hiss(0.6, 'lowpass', 1400, v * 2.4, { to: 200, hall: 0.6 }); }
    }

    /** A row of LOOKS.win for this long: its tune, going up a key half-way, and the noise of its bursts. The music is held back meanwhile. A new one stops the last. */
    playWin({ wave, notes, beats, every, hit, ring = false }, seconds = every) {
        this.stopWin();
        if (!this.ready) return;
        const c = this.ctx, now = c.currentTime + 0.03, low = c.createBiquadFilter(), out = c.createGain(), rounds = Math.max(1, Math.round(seconds / every));
        low.type = 'lowpass'; low.frequency.value = ring ? 6000 : 2600; low.Q.value = 0.8; out.gain.value = 0.42; low.connect(out); this._send(out, 0.45);
        for (let r = 0; r < rounds; r++) for (const [together, at, length] of notes) for (const f of together) for (const detune of ring ? [0] : [-6, 6]) {
            const o = c.createOscillator(), g = c.createGain(), t = now + r * every + at, loud = (ring ? 0.8 : wave === 'square' ? 0.3 : 0.5) / Math.sqrt(together.length);
            o.type = wave; o.detune.value = detune; o.frequency.value = f * (r >= 2 ? 1.1225 : 1);
            g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(loud, t + 0.012);
            if (ring) g.gain.exponentialRampToValueAtTime(0.001, t + length); else { g.gain.setValueAtTime(loud, t + Math.max(0.02, length - 0.05)); g.gain.linearRampToValueAtTime(0, t + length); }
            o.connect(g).connect(low); o.start(t); o.stop(t + length + 0.02);
        }
        this._into = out;
        for (let r = 0; r < rounds; r++) for (const b of beats) this._burst(hit, r * every + b);
        this._into = null;
        const m = this.musicOut.gain, end = rounds * every; m.cancelScheduledValues(now); m.setTargetAtTime(LEVEL.music * 0.2, now, 0.06); m.setTargetAtTime(LEVEL.music, now + end, 0.5);
        const done = setTimeout(() => { out.disconnect(); this._win = null; }, (end + 1) * 1000);
        this._win = () => { clearTimeout(done); out.disconnect(); this._win = null; m.cancelScheduledValues(0); m.setTargetAtTime(LEVEL.music, c.currentTime, 0.3); };
    }
    stopWin() { this._win?.(); }

    /** The noise of one burst of a celebration, `at` seconds from now. */
    _burst(hit, at) {
        const r = Math.random();
        if (hit === 'pop') { this._hiss(0.07, 'bandpass', 1500 + r * 900, 1.5, { delay: at, q: 1.2 }); for (let i = 0; i < 6; i++) this._hiss(0.03, 'highpass', 5000, 0.16, { delay: at + 0.08 + Math.random() * 0.4 }); }
        if (hit === 'chime') this._tones('sine', [2093, 2637, 3136, 4186].map((f, i) => [f, f, at + i * 0.045, 0.45, 0.11]));
        if (hit === 'boom') {
            this._tones('sine', [[700 + r * 300, 2100 + r * 500, Math.max(0, at - 0.38), 0.36, 0.09], [120, 34, at, 0.5, 1.1]]);
            this._hiss(0.5, 'lowpass', 2400, 0.9, { delay: at, to: 200 }); for (let i = 0; i < 8; i++) this._hiss(0.025, 'bandpass', 3500 + Math.random() * 3000, 0.3, { delay: at + 0.2 + Math.random() * 0.6, q: 3 });
        }
        if (hit === 'whoosh') { this._hiss(0.6, 'bandpass', 260, 1.7, { delay: at, to: 1500, q: 0.7 }); this._tones('sine', [[80, 40, at, 0.4, 0.7]]); }
        if (hit === 'zap') {
            for (let i = 0; i < 6; i++) this._tones('sawtooth', [[1800 + Math.random() * 2600, 90 + Math.random() * 200, at + i * 0.035, 0.05, 0.22]]);
            this._hiss(0.12, 'highpass', 2500, 0.8, { delay: at }); this._hiss(0.9, 'lowpass', 500, 1.3, { delay: at + 0.05, to: 60 });
        }
    }

    /** force: 0 (a scrape) … 1 (full speed): a thud, bending metal, and glass when it is hard. */
    playCrash(force = 0.5) {
        if (!this.ready) return;
        this._tones('sine', [[125, 36, 0, 0.18 + force * 0.3, 0.7 + force * 1.3]], 0.3 * force);
        this._hiss(0.05, 'lowpass', 3800, 0.6 + force * 1.2);
        const crunches = 2 + Math.round(force * 5);
        for (let i = 0; i < crunches; i++) this._hiss(0.04 + Math.random() * 0.09, 'bandpass', 500 + Math.random() * 2200, (0.7 + force * 1.5) * (1 - i / crunches * 0.7), { delay: i * (0.018 + Math.random() * 0.03), q: 2.5, hall: 0.25 * force });
        // Sheet metal rings at frequencies that don't fit together
        const size = 0.8 + Math.random() * 0.5;
        this._tones('triangle', [213, 347, 571, 893, 1427].map((f, i) => [f * size, f * size * 0.93, 0, (0.16 + force * 0.5) / (1 + i * 0.35), 0.26 * (0.35 + force) / (1 + i * 0.4)]), 0.4 * force);
        if (force > 0.55) for (let i = 0; i < 9; i++) this._tones('sine', [[2600 + Math.random() * 4200, 2500 + Math.random() * 3000, 0.05 + Math.random() * 0.4, 0.05 + Math.random() * 0.09, 0.08 * force]]);
    }

    playExplosion() {
        if (!this.ready) return;
        this._tones('sine', [[140, 24, 0, 1.3, 1], [68, 28, 0.03, 0.9, 0.7]], 0.4);
        this._hiss(0.09, 'lowpass', 7000, 1);
        this._hiss(1.5, 'lowpass', 2600, 1.1, { to: 110, hall: 0.8 });
        for (let i = 0; i < 12; i++) this._hiss(0.03 + Math.random() * 0.08, 'bandpass', 700 + Math.random() * 3000, 0.22 * Math.random(), { delay: 0.25 + Math.random() * 1.1, q: 5, hall: 0.3 });      // parts raining down
    }

    /** [note, seconds from now, length, volume] glides from f to g. hall: how much echo. */
    _tones(type, list, hall = 0) {
        const now = this.ctx.currentTime;
        for (const [f, g, at, length, volume] of list) {
            const osc = this.ctx.createOscillator(), gain = this.ctx.createGain(), t = now + at;
            osc.type = type; osc.connect(gain); this._send(gain, hall);
            osc.frequency.setValueAtTime(f, t); osc.frequency.exponentialRampToValueAtTime(g, t + length);
            gain.gain.setValueAtTime(0.0001, t); gain.gain.exponentialRampToValueAtTime(volume, t + Math.min(0.012, length / 4)); gain.gain.exponentialRampToValueAtTime(0.0008, t + length);
            osc.start(t); osc.stop(t + length);
        }
    }

    _hiss(length, type, freq, volume, { to = null, q = 0.8, delay = 0, hall = 0 } = {}) {
        const c = this.ctx, t = c.currentTime + delay, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
        src.buffer = this.noise; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(freq, t); if (to) f.frequency.exponentialRampToValueAtTime(to, t + length);
        g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(0.0008, t + length);
        src.connect(f).connect(g); this._send(g, hall); src.start(t, Math.random() * 2); src.stop(t + length);
    }

    _send(node, hall) {
        if (this._into) { node.connect(this._into); return; }       // part of something that can be stopped as a whole
        node.connect(this.sfx);
        if (hall > 0) { const h = this.ctx.createGain(); h.gain.value = hall; node.connect(h).connect(this.hall); }
    }

    /** Echo of an open arena: noise that dies away. */
    _makeRoom(seconds) {
        const c = this.ctx, b = c.createBuffer(1, c.sampleRate * seconds, c.sampleRate), r = c.createConvolver();
        { const d = b.getChannelData(0); let dull = 0; for (let i = 0; i < d.length; i++) { const x = i / d.length; dull += (0.7 - 0.55 * x) * ((Math.random() * 2 - 1) - dull); d[i] = dull * (1 - x) ** 3.2; } }
        r.buffer = b; return r;
    }
}
