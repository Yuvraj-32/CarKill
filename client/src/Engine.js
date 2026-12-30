// ============================================================================
// Engine.js — What a running vehicle sounds like. Every firing cylinder is one
// small bang that rings in the exhaust; many bangs in a row make a short loop,
// and playing it faster is revving up. Each vehicle has its own engine.
// ============================================================================

//  cyl     cylinders            idle/top  revolutions per minute     gears
//  pipes   what the exhaust rings at (Hz)                             ring  how long (s)
//  lumpy   how unequal the bangs are (V8 burble)                      clatter  diesel knock
const ENGINES = {
    car:    { cyl: 4,  idle: 950,  top: 6600, gears: 5, pipes: [115, 270, 620],  ring: 0.011, lumpy: 0.16, clatter: 0.12 },
    super:  { cyl: 10, idle: 1150, top: 8600, gears: 7, pipes: [190, 520, 1250], ring: 0.006, lumpy: 0.08, clatter: 0.06, turbo: 0.3 },
    hotrod: { cyl: 8,  idle: 750,  top: 6200, gears: 4, pipes: [80, 190, 460],   ring: 0.016, lumpy: 0.5,  clatter: 0.1 },
    buggy:  { cyl: 2,  idle: 1200, top: 7400, gears: 4, pipes: [150, 390, 980],  ring: 0.008, lumpy: 0.24, clatter: 0.25 },
    pickup: { cyl: 6,  idle: 750,  top: 5600, gears: 5, pipes: [90, 215, 520],   ring: 0.014, lumpy: 0.26, clatter: 0.12 },
    monster:{ cyl: 8,  idle: 700,  top: 5900, gears: 3, pipes: [62, 150, 390],   ring: 0.020, lumpy: 0.55, clatter: 0.14 },
    van:    { cyl: 4,  idle: 800,  top: 4600, gears: 5, pipes: [85, 210, 560],   ring: 0.013, lumpy: 0.2,  clatter: 0.4 },
    fire:   { cyl: 6,  idle: 620,  top: 2900, gears: 6, pipes: [64, 160, 430],   ring: 0.018, lumpy: 0.2,  clatter: 0.5, turbo: 0.35 },
    tank:   { cyl: 12, idle: 600,  top: 2600, gears: 4, pipes: [52, 130, 340],   ring: 0.022, lumpy: 0.3,  clatter: 0.55, tracks: 0.5 },
    plough: { cyl: 6,  idle: 580,  top: 2500, gears: 6, pipes: [56, 140, 380],   ring: 0.021, lumpy: 0.24, clatter: 0.55, turbo: 0.3 },
    bus:    { cyl: 6,  idle: 560,  top: 2400, gears: 5, pipes: [58, 150, 360],   ring: 0.020, lumpy: 0.2,  clatter: 0.45, turbo: 0.25 }
};

/** A seamless loop of the engine at `rpm`; bright = how sharp the bangs are. */
function record(rate, e, rpm, bright) {
    const cycles = Math.max(3, Math.round(0.7 * rpm / 120)), length = Math.round(cycles * 120 / rpm * rate), out = new Float32Array(length), shots = cycles * e.cyl;
    let seed = e.cyl * 7919 + 13; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const habit = Array.from({ length: e.cyl }, () => 1 - e.lumpy * rnd()), late = Array.from({ length: e.cyl }, () => (rnd() - 0.5) * e.lumpy * 0.5);
    for (let n = 0; n < shots; n++) {
        const at = Math.floor(((n + late[n % e.cyl] + 1) / shots) * length), loud = habit[n % e.cyl] * (1 - 0.12 * rnd());
        e.pipes.forEach((f, k) => {
            const tau = e.ring * rate / (1 + k * 0.7), w = 2 * Math.PI * f / rate, a = loud * [1, 0.7, 0.4 * bright][k], fade = Math.exp(-1 / tau), end = Math.min(length, Math.floor(tau * 6));
            for (let i = 0, g = a; i < end; i++, g *= fade) out[(at + i) % length] += g * Math.sin(w * i);
        });
        let soft = 0; const tau = 0.0035 * rate, end = Math.floor(tau * 5), dull = 0.25 + 0.5 * bright;
        for (let i = 0; i < end; i++) { soft += dull * ((rnd() * 2 - 1) - soft); out[(at + i) % length] += loud * (0.22 * bright + e.clatter) * soft * Math.exp(-i / tau); }
    }
    let mean = 0; for (const v of out) mean += v / length;
    let power = 0; for (let i = 0; i < length; i++) { out[i] -= mean; power += out[i] * out[i]; }
    const scale = 0.22 / Math.sqrt(power / length);
    for (let i = 0; i < length; i++) out[i] = Math.tanh(out[i] * scale * 1.15);
    return out;
}

const tapes = new Map();
function tape(ctx, type) {
    const key = `${type} ${ctx.sampleRate}`;
    if (!tapes.has(key)) {
        const e = ENGINES[type], low = e.idle * 1.5, high = e.top * 0.72;
        tapes.set(key, [[low, 0.35], [high, 1]].map(([rpm, bright]) => { const data = record(ctx.sampleRate, e, rpm, bright), b = ctx.createBuffer(1, data.length, ctx.sampleRate); b.copyToChannel(data, 0); return { rpm, buffer: b }; }));
    }
    return tapes.get(key);
}

export class Engine {
    /** noise: a buffer of white noise. onShift(e): called when it changes up under power. */
    constructor(ctx, out, type, noise, onShift = null) {
        this.ctx = ctx; this.type = type; this.e = ENGINES[type] || ENGINES.car; this.onShift = onShift;
        this.rpm = this.e.idle; this.gear = 0; this.load = 0; this._shifting = 0;
        this.out = ctx.createGain(); this.out.gain.value = 0;
        this.pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
        this.tone = ctx.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.Q.value = 0.8; this.tone.frequency.value = 900;
        this.tone.connect(this.out).connect(this.pan).connect(out);
        this.loops = tape(ctx, ENGINES[type] ? type : 'car').map(({ rpm, buffer }) => {
            const src = ctx.createBufferSource(), gain = ctx.createGain(); src.buffer = buffer; src.loop = true; gain.gain.value = 0;
            src.connect(gain).connect(this.tone); src.start(0, Math.random() * buffer.duration);
            return { rpm, src, gain };
        });
        if (this.e.turbo) { const o = this.whine = ctx.createOscillator(), g = this.whineGain = ctx.createGain(); o.type = 'sine'; g.gain.value = 0; o.connect(g).connect(this.out); o.start(); }
        if (this.e.tracks) {
            const s = this.tracks = ctx.createBufferSource(), f = ctx.createBiquadFilter(), chop = ctx.createGain(), lfo = this.trackBeat = ctx.createOscillator(), depth = ctx.createGain(); this.trackGain = ctx.createGain(); this.trackGain.gain.value = 0;
            s.buffer = noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 1.2; chop.gain.value = 0.5; lfo.type = 'square'; depth.gain.value = 0.5;
            lfo.connect(depth).connect(chop.gain); s.connect(f).connect(chop).connect(this.trackGain).connect(this.out); s.start(); lfo.start();
        }
    }

    /** speed: 0…1 of its top speed; gas: 0…1; volume, pan: how it reaches the ear. */
    update(dt, speed, gas, volume = 1, pan = 0) {
        const { e, ctx } = this, t = ctx.currentTime, n = e.gears;
        // Gears get longer towards the top; the rev counter says where in the gear we are.
        const upTo = (g) => ((g + 1) / n) ** 1.25;
        if (this._shifting > 0) this._shifting -= dt;
        else if (this.gear < n - 1 && speed > upTo(this.gear) * 0.97) { this.gear++; this._shifting = 0.16; if (gas > 0.5) this.onShift?.(e); }
        else if (this.gear > 0 && speed < upTo(this.gear - 1) * 0.8) this.gear--;
        const inGear = Math.min(1.03, speed / upTo(this.gear)), rolling = e.idle + (e.top - e.idle) * inGear, free = e.idle + (e.top - e.idle) * 0.28 * gas;      // the clutch slips when pulling away
        const want = Math.max(rolling, free);
        this.rpm += (want - this.rpm) * (1 - Math.exp(-dt * (want < this.rpm ? 16 : 11)));
        this.load += ((this._shifting > 0 ? 0.15 : gas) - this.load) * (1 - Math.exp(-dt * 12));
        const rev = (this.rpm - e.idle) / (e.top - e.idle), [low, high] = this.loops, mix = Math.max(0, Math.min(1, (rev - 0.12) / 0.45));
        for (const l of this.loops) l.src.playbackRate.setTargetAtTime(this.rpm / l.rpm, t, 0.03);
        low.gain.gain.setTargetAtTime(Math.cos(mix * Math.PI / 2), t, 0.05); high.gain.gain.setTargetAtTime(Math.sin(mix * Math.PI / 2), t, 0.05);
        this.tone.frequency.setTargetAtTime((420 + 2600 * rev) * (0.55 + 0.9 * this.load), t, 0.05);
        this.out.gain.setTargetAtTime(volume * (0.34 + 0.3 * rev + 0.36 * this.load), t, 0.05);
        this.pan.pan?.setTargetAtTime(pan, t, 0.08);
        if (this.whine) { this.whine.frequency.setTargetAtTime(1400 + 3600 * rev, t, 0.12); this.whineGain.gain.setTargetAtTime(0.05 * e.turbo * this.load * rev, t, 0.12); }
        if (this.tracks) { this.trackBeat.frequency.setTargetAtTime(3 + 20 * speed, t, 0.1); this.trackGain.gain.setTargetAtTime(e.tracks * 0.35 * Math.min(1, speed * 3), t, 0.1); }
    }

    stop() {
        const t = this.ctx.currentTime; this.out.gain.cancelScheduledValues(t); this.out.gain.setTargetAtTime(0, t, 0.06);
        for (const s of [...this.loops.map(l => l.src), this.whine, this.tracks, this.trackBeat]) s?.stop(t + 0.5);
        setTimeout(() => this.pan.disconnect(), 700);
    }
}
