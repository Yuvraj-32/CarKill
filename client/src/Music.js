// ============================================================================
// Music.js — All music is played live from the notes below: no files, no
// licences. One song per map and one for the start screen. `heat` (0…1) is how
// hard the fight is: drums and lead join in as it rises.
//
// Notes are written as one character per 1/16: a digit/letter is a step of the
// song's scale (0 = root, 7 = an octave up, a = 10 …), '.' is silence and '-'
// holds the note before it. Drums: 'x' = hit, 'o' = soft hit.
// ============================================================================

const MINOR = [0, 2, 3, 5, 7, 8, 10], MAJOR = [0, 2, 4, 5, 7, 9, 11], PHRYGIAN = [0, 1, 3, 5, 7, 8, 10];
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const line = (...bars) => bars.join('');

const SONGS = {
    // A garage at night: calm, warm, ready to go.
    menu: { bpm: 98, root: 50, scale: MINOR, chords: [0, 5, 2, 6], volume: 1.35,
        kick: 'x.....x.x.......', snare: '....o.......o...', hat: 'o.o.o.o.o.o.o.oo',
        bass: ['round', '0..0..0.0...0.4.', 0.5], pad: 0.5, arp: ['pluck', '0.2.4.7.4.2.4.2.', 12, 0.34],
        lead: ['soft', 12, 0.3, line('4-------2---1---', '0-------........', '4-------6---4---', '3-------1-------')] },
    // Engines and dust: a palm-muted guitar riff over big drums.
    wasteland: { bpm: 132, root: 40, scale: MINOR, chords: [0, 0, 0, 0], volume: 0.72,
        kick: 'x..x..x.x..x....', snare: '....x.......x..o', hat: 'x.x.x.x.x.x.x.x.', crash: true,
        riff: line('0.00.00.2..0.00.', '0.00.00.3--.2.1.', '0.00.00.2..0.00.', '5--.5.5.6--.6.6.'),
        bass: ['saw', '=', 0.5],
        lead: ['guitar', 24, 0.34, line('4---....2-4-6---', '7-----6-4-------', '4---....2-4-2-1-', '2-----1-1---6---')] },
    // Something moves in the slime: slow, low and out of tune.
    toxic: { bpm: 92, root: 38, scale: PHRYGIAN, chords: [0, 0, 1, 0], volume: 1.1,
        kick: 'x.....x...x.....', snare: '........x.......', hat: 'o.oo.oo.o.oo.ooo', tom: '..............o.',
        bass: ['growl', '0--.0.0.....1-0.', 0.62], pad: 0.55, arp: ['bell', '4...8...4..5....', 24, 0.24],
        lead: ['soft', 24, 0.32, line('0-------1-------', '4-----3-1-------', '3-------5-------', '4---3---1---0---')] },
    // Running from the clouds: strings that never stop, war drums below.
    storm: { bpm: 142, root: 48, scale: MINOR, chords: [0, 5, 3, 4], volume: 0.95,
        kick: 'x...x...x...x...', snare: '....o..o....x...', tom: 'x..x..x...x.x.o.', hat: '..o...o...o...o.',
        bass: ['saw', '0.0.0.0.0.0.0.0.', 0.42], pad: 0.42, arp: ['string', '0204020402040204', 12, 0.34],
        lead: ['brass', 12, 0.36, line('4-------2---4---', '5-----------7---', '7-----5-3-------', '6-------4---1---')] },
    // Neon in the rain: synthwave.
    city: { bpm: 108, root: 45, scale: MINOR, chords: [0, 5, 2, 6], volume: 1,
        kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.', gated: true,
        bass: ['saw', '0.0.0.0.0.0.0.7.', 0.55], pad: 0.6, arp: ['pluck', '0247427402474274', 24, 0.2],
        lead: ['saw', 24, 0.3, line('4-----2---4-6---', '5-----4---2-----', '4-----2---1-2---', '1-----3---6-----', '7-----6---4-2---', '5-----7---9-----', '9-----6---4-----', '6---8---6---3---')] },
    // A box of toys that woke up: toy piano, plucked bass, claps.
    toy: { bpm: 124, root: 48, scale: MAJOR, chords: [0, 3, 4, 0, 5, 3, 4, 0], volume: 1.15,
        kick: 'x...x...x...x...', clap: '....x.......x..o', hat: '..x...x...x...xo',
        bass: ['pizz', '0...4...0...4.2.', 0.75], arp: ['pizz', '..4...4...4...4.', 12, 0.3], always: true,
        lead: ['toy', 24, 0.42, line('4.4.2.4.7---4---', '5.5.3.5.7---5---', '4.4.1.4.6---8---', '7.4.2.4.7-------', '7.7.5.7.9---7---', '8.7.5.3.5---7---', '6.6.4.6.8---6---', '7.4.2.4.0-------')] }
};
export const SONG_IDS = Object.keys(SONGS);

export class Music {
    /** noise: a long buffer of white noise; room: input of the reverb. */
    constructor(ctx, out, noise, room) {
        this.ctx = ctx; this.noise = noise;
        this.out = ctx.createGain(); this.out.gain.value = 0; this.out.connect(out);
        this.bus = ctx.createGain(); this.bus.connect(this.out);            // one song; replaced when the song changes
        this.toRoom = ctx.createGain(); this.toRoom.gain.value = 0.5; this.out.connect(this.toRoom).connect(room);
        this.id = null; this.heat = 0; this.pace = 1; this.on = false; this._step = 0; this._at = 0; this._timer = null;
    }

    /** Change the song: the old one fades out under the first notes of the new one. */
    play(id) {
        if (!SONGS[id] || id === this.id) return;
        const { ctx } = this, old = this.bus;
        old.gain.setTargetAtTime(0, ctx.currentTime, 0.25); setTimeout(() => old.disconnect(), 2500);
        this.id = id; this.song = SONGS[id];
        const bus = this.bus = ctx.createGain(); bus.gain.value = this.song.volume; bus.connect(this.out);
        this.drive = this._amp(bus); this.echo = this._delay(bus, 60 / this.song.bpm * 0.75);
        this._step = 0; this._at = ctx.currentTime + 0.12;
    }

    set(on) {
        this.on = on;
        this.out.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.15);
        clearInterval(this._timer); this._timer = null;
        if (!on) return;
        this._at = Math.max(this._at, this.ctx.currentTime + 0.05);
        this._timer = setInterval(() => this.fill(0.25), 60); this.fill(0.25);
    }

    /** Write all notes of the next `ahead` seconds. */
    fill(ahead) {
        if (!this.song) return;
        const { ctx } = this, sixteenth = 15 / (this.song.bpm * this.pace), now = ctx.currentTime;
        if (this._at < now - 0.2) this._at = now + 0.05;            // the page was asleep: don't play everything at once
        while (this._at < now + ahead) { this._write(this._step++, this._at, sixteenth); this._at += sixteenth; }
    }

    _write(n, t, s) {
        const g = this.song, i = n % 16, bar = Math.floor(n / 16), part = Math.floor(bar / 8) % 4, hot = this.heat > 0.5;
        const root = g.chords[bar % g.chords.length], note = (step, up = 0) => { const k = step + root, o = Math.floor(k / 7); return hz(g.root + up + 12 * o + g.scale[k - 7 * o]); };
        const plain = (step, up = 0) => { const o = Math.floor(step / 7); return hz(g.root + up + 12 * o + g.scale[step - 7 * o]); };       // melodies are written out, not moved with the chord
        const fill = bar % 8 === 7 && i >= 12, intro = bar < 2, calm = !hot && (part === 2 || intro);
        const hit = (p) => p && p[i] !== '.' ? (p[i] === 'x' ? 1 : 0.45) : 0;
        let v;
        if (!intro || hot) {
            if ((v = hit(g.kick)) && !(calm && i % 8)) this._kick(t, v);
            if ((v = hit(g.snare)) && !calm) this._snare(t, v, g.gated);
            if ((v = hit(g.clap)) && !calm) this._clap(t, v);
            if ((v = hit(g.tom)) && (hot || part % 2)) this._tom(t, 95 + (i * 7) % 40, v);
            if (fill && !calm) this._tom(t, 190 - (i - 12) * 28, 0.7);
        }
        if ((v = hit(g.hat))) this._hat(t, v * (calm ? 0.5 : 1), i === 14 && bar % 2 === 1);
        if (hot && i % 2 && !g.always) this._hat(t, 0.3, false);
        if (g.crash && i === 0 && bar % 8 === 0 && bar) this._crash(t);

        if (g.riff) {
            const [step, len] = this._read(g.riff, n);
            if (step !== null) { this._guitar(t, plain(step), len * s, 0.5, len < 2); this._bass(t, plain(step) / 2 * (g.root < 45 ? 2 : 1), len * s, 0.42, 'saw'); }
        } else {
            const [kind, p, volume] = g.bass, [step, len] = this._read(p, i);
            if (step !== null) this._bass(t, note(step) / (g.root > 46 ? 2 : 1), len * s, volume, kind);
        }
        if (g.pad && i === 0) this._pad(t, [0, 2, 4].map(k => note(k, 12)), 16 * s, g.pad * 0.16, g.gated ? 1500 : 800);
        if (g.arp && (part || hot || g.always || bar > 3)) {
            const [kind, p, up, volume] = g.arp, [step, len] = this._read(p, i);
            if (step !== null) this._voice(kind, t, note(step, up), len * s, volume);
        }
        if (g.lead && !intro && (hot || part % 2 === 1 || g.always)) {
            const [kind, up, volume, tune] = g.lead, [step, len] = this._read(tune, n);
            if (step !== null) this._voice(kind, t, plain(step, up), len * s, volume * (hot ? 1.1 : 0.85));
        }
    }

    /** The note that starts at n (or null) and for how many sixteenths it sounds. */
    _read(text, n) {
        const at = n % text.length, c = text[at];
        if (c === '.' || c === '-') return [null, 0];
        let len = 1; while (text[at + len] === '-') len++;
        return [parseInt(c, 36), len];
    }

    // ---- Instruments -------------------------------------------------------

    /** Oscillators through one shared envelope. attack, then decay to `sustain` × volume, release at the end. */
    _tone(t, len, volume, { types, attack = 0.005, decay = 0.1, sustain = 1, release = 0.05, filter = null, to = this.bus, wobble = 0 }) {
        const { ctx } = this, env = ctx.createGain(), g = env.gain, end = t + len;
        g.setValueAtTime(0.0001, t); g.linearRampToValueAtTime(volume, t + attack); g.setTargetAtTime(volume * sustain, t + attack, decay / 3); g.setTargetAtTime(0, Math.max(t + attack, end), release / 3);
        let head = env;
        if (filter) { const f = head = ctx.createBiquadFilter(); f.type = filter.type || 'lowpass'; f.Q.value = filter.q ?? 1; f.frequency.setValueAtTime(filter.from, t); if (filter.to) f.frequency.exponentialRampToValueAtTime(filter.to, t + (filter.time ?? len)); f.connect(env); }
        let lfo = null;
        if (wobble) { lfo = ctx.createOscillator(); lfo.frequency.value = 5.4; const depth = ctx.createGain(); depth.gain.setValueAtTime(0, t); depth.gain.linearRampToValueAtTime(wobble, t + Math.min(len, 0.5)); lfo.connect(depth); lfo.start(t); lfo.stop(end + release * 2); lfo = depth; }
        for (const [type, f, detune = 0, part = 1] of types) {
            const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune; lfo?.connect(o.detune);
            if (part === 1) o.connect(head); else { const p = ctx.createGain(); p.gain.value = part; o.connect(p).connect(head); }
            o.start(t); o.stop(end + release * 2);
        }
        for (const target of [].concat(to)) env.connect(target);
    }

    _hiss(t, len, volume, type, freq, q = 0.8, to = this.bus) {
        const { ctx } = this, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
        src.buffer = this.noise; f.type = type; f.frequency.value = freq; f.Q.value = q;
        g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
        src.connect(f).connect(g).connect(to); src.start(t, Math.random() * (this.noise.duration - len - 0.1)); src.stop(t + len);
    }

    _drum(t, from, to, bend, len, volume, type = 'sine') {
        const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.type = type;
        o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + bend);
        g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
        o.connect(g).connect(this.bus); o.start(t); o.stop(t + len);
    }
    _kick(t, v) { this._drum(t, 165, 47, 0.09, 0.32, 0.85 * v); this._hiss(t, 0.012, 0.25 * v, 'highpass', 2500); }
    _snare(t, v, gated) { this._drum(t, 240, 165, 0.05, 0.13, 0.34 * v, 'triangle'); this._hiss(t, gated ? 0.3 : 0.17, 0.42 * v, 'bandpass', gated ? 1500 : 2100, 0.6); }
    _clap(t, v) { for (const d of [0, 0.011, 0.023]) this._hiss(t + d, d ? 0.13 : 0.02, 0.34 * v, 'bandpass', 1350, 1.4); }
    _hat(t, v, open) { this._hiss(t, open ? 0.2 : 0.04, 0.24 * v, 'highpass', 7800); }
    _crash(t) { this._hiss(t, 1.4, 0.2, 'highpass', 5200); }
    _tom(t, f, v) { this._drum(t, f * 1.6, f * 0.75, 0.12, 0.34, 0.5 * v); }

    _bass(t, f, len, v, kind) {
        if (kind === 'pizz') return this._tone(t, 0.16, v * 0.62, { types: [['triangle', f], ['sine', f * 2, 0, 0.35]], decay: 0.22, sustain: 0.1, release: 0.12 });
        if (kind === 'round') return this._tone(t, len * 0.95, v * 0.62, { types: [['triangle', f], ['sine', f]], decay: 0.3, sustain: 0.6, filter: { from: 700, to: 240 } });
        if (kind === 'growl') return this._tone(t, len, v * 0.5, { types: [['sawtooth', f, -9], ['sawtooth', f, 9], ['square', f / 2, 0, 0.6]], decay: 0.4, sustain: 0.75, filter: { from: 160, to: 720, q: 7, time: Math.max(0.12, len) } });
        this._tone(t, len * 0.82, v * 0.5, { types: [['sawtooth', f, -5], ['sawtooth', f, 6], ['sine', f, 0, 0.8]], decay: 0.18, sustain: 0.6, filter: { from: 950, to: 230, q: 3, time: 0.2 } });
    }

    /** Power chord into the shared amplifier; muted = short and dull, like a palm on the strings. */
    _guitar(t, f, len, v, muted) {
        const types = [['sawtooth', f, -4], ['sawtooth', f * 1.498, 5], ['sawtooth', f * 2, 3, 0.6]];
        this._tone(t, muted ? 0.07 : len * 0.95, v, { types, attack: 0.003, decay: 0.3, sustain: 0.8, release: muted ? 0.05 : 0.09, filter: { from: muted ? 850 : 3200, q: 0.7 }, to: this.drive });
    }

    _pad(t, chord, len, v, bright) {
        const types = chord.flatMap(f => [['sawtooth', f, -8], ['sawtooth', f, 9]]);
        this._tone(t, len * 0.96, v * 0.42, { types, attack: 0.5, sustain: 0.9, release: 0.7, filter: { from: bright * 0.5, to: bright, q: 0.6 } });
    }

    _voice(kind, t, f, len, v) {
        const wet = [this.bus, this.echo];
        if (kind === 'pluck') this._tone(t, 0.09, v * 0.5, { types: [['sawtooth', f, -6], ['square', f, 6, 0.6]], decay: 0.12, sustain: 0.25, release: 0.14, filter: { from: 3400, to: 700, q: 2, time: 0.16 }, to: wet });
        else if (kind === 'string') this._tone(t, 0.07, v * 0.42, { types: [['sawtooth', f, -11], ['sawtooth', f, 10], ['sawtooth', f * 2, 0, 0.25]], attack: 0.012, decay: 0.1, sustain: 0.5, release: 0.09, filter: { from: 2300, q: 0.7 } });
        else if (kind === 'pizz') this._tone(t, 0.05, v * 0.7, { types: [['triangle', f], ['triangle', f * 1.26, 0, 0.6]], decay: 0.1, sustain: 0.15, release: 0.12 });
        else if (kind === 'bell') this._tone(t, 0.05, v * 0.5, { types: [['sine', f], ['sine', f * 2.76, 0, 0.4], ['sine', f * 5.4, 0, 0.16]], decay: 0.4, sustain: 0.55, release: 1.6, to: wet });
        else if (kind === 'toy') this._tone(t, 0.04, v * 0.62, { types: [['triangle', f], ['sine', f * 3.01, 0, 0.4], ['sine', f * 6.8, 0, 0.12]], attack: 0.002, decay: 0.12, sustain: 0.5, release: 0.25 + Math.min(0.5, len), to: wet });
        else if (kind === 'brass') this._tone(t, len * 0.92, v * 0.4, { types: [['sawtooth', f, -7], ['sawtooth', f, 7], ['sawtooth', f / 2, 0, 0.6]], attack: 0.06, decay: 0.3, sustain: 0.8, release: 0.2, filter: { from: 700, to: 2100, time: 0.18 }, to: wet });
        else if (kind === 'guitar') this._tone(t, len * 0.95, v * 0.7, { types: [['sawtooth', f, -4], ['square', f, 4, 0.5]], attack: 0.008, sustain: 0.9, release: 0.12, wobble: 14, to: this.drive });
        else if (kind === 'saw') this._tone(t, len * 0.92, v * 0.34, { types: [['sawtooth', f, -9], ['sawtooth', f, 9], ['square', f / 2, 0, 0.35]], attack: 0.02, decay: 0.3, sustain: 0.7, release: 0.2, wobble: 12, filter: { from: 3600, to: 1800 }, to: wet });
        else this._tone(t, len * 0.95, v * 0.55, { types: [['triangle', f, -4], ['sine', f, 5]], attack: 0.07, sustain: 0.8, release: 0.4, wobble: 10, to: wet });
    }

    /** A guitar amplifier: overdrive, then a cabinet that swallows the fizz. */
    _amp(to) {
        const { ctx } = this, input = ctx.createGain(), shaper = ctx.createWaveShaper(), low = ctx.createBiquadFilter(), high = ctx.createBiquadFilter(), mid = ctx.createBiquadFilter(), out = ctx.createGain();
        input.gain.value = 3.2; shaper.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 3.2)); shaper.oversample = '2x';
        high.type = 'highpass'; high.frequency.value = 85; low.type = 'lowpass'; low.frequency.value = 3300; low.Q.value = 0.6; mid.type = 'peaking'; mid.frequency.value = 700; mid.gain.value = -4; out.gain.value = 0.17;
        input.connect(shaper).connect(high).connect(mid).connect(low).connect(out).connect(to);
        return input;
    }

    _delay(to, seconds) {
        const { ctx } = this, input = ctx.createGain(), d = ctx.createDelay(1), back = ctx.createGain(), dull = ctx.createBiquadFilter();
        input.gain.value = 0.3; d.delayTime.value = seconds; back.gain.value = 0.36; dull.type = 'lowpass'; dull.frequency.value = 2400;
        input.connect(d).connect(dull).connect(back).connect(d); dull.connect(to);
        return input;
    }
}
