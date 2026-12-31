// ============================================================================
// looks.mjs — What the coin bank sells: paint, nitro flames and celebrations.
// Only for the eye and the ear: nothing here may ever change how a car drives or fights.
// Paint is never very dark, so nobody can buy a car that is hard to see at night.
// ============================================================================

// The first of each kind is free. Ids are stored in players' saves: never rename or reuse one.
export const LOOKS = {
    // finish: [roughness, metal, rust 0…1]
    paint: {
        rust:    { name: 'RUST',       price: 0,   color: 0xa84a22, finish: [0.88, 0.15, 1] },
        cherry:  { name: 'CHERRY',     price: 50,  color: 0xe01238 },
        lime:    { name: 'LIME',       price: 50,  color: 0x9be012 },
        sky:     { name: 'SKY',        price: 50,  color: 0x3fb4ff },
        bubble:  { name: 'BUBBLEGUM',  price: 80,  color: 0xff5fc0 },
        violet:  { name: 'VIOLET',     price: 80,  color: 0x8a3cff },
        snow:    { name: 'SNOW',       price: 80,  color: 0xf4f7ff },
        copper:  { name: 'COPPER',     price: 200, color: 0xff8450, finish: [0.28, 0.92, 0] },
        chrome:  { name: 'CHROME',     price: 300, color: 0xf2f6ff, finish: [0.10, 1, 0] },
        gold:    { name: 'GOLD',       price: 500, color: 0xffc02e, finish: [0.18, 1, 0] }
    },
    // hot: most of the flame, core: the bright bits in it. Above 1 = glows.
    flame: {
        fire:    { name: 'FIRE',       price: 0,  hot: [3, 1, 0.04],    core: [0.3, 0.9, 3] },
        ice:     { name: 'ICE BLUE',   price: 75,  hot: [0.1, 1.1, 3.2], core: [2, 2.8, 3.2] },
        acid:    { name: 'ACID GREEN', price: 75,  hot: [0.5, 3, 0.1],   core: [2.6, 3, 0.4] },
        plasma:  { name: 'PLASMA',     price: 120, hot: [0.9, 0.1, 3.2], core: [0.4, 1.4, 3.4] },
        rose:    { name: 'HOT PINK',   price: 120, hot: [3.2, 0.25, 1.4], core: [3, 1.8, 2.4] }
    },
    // What goes round the winner's vehicle at the end of a round, for everybody to see and hear.
    // effect: drawn by Celebration.js; colors: linear, 1 = white, more = shining; beats: when it bursts and the car lights up, in
    // seconds; every: seconds until all of it repeats; hit: the noise of a burst; wave, notes: the tune,
    // [[frequencies together], start, length] in Hz and seconds; ring: dies away like a bell instead of being held
    win: {
        confetti:  { name: 'CONFETTI',   price: 0,   icon: '🎉', effect: 'confetti', hit: 'pop', every: 2.9, beats: [0, 0.48, 1.18], colors: [[2, 0.2, 0.7], [0.2, 1.2, 2.2], [2.2, 1.6, 0.1], [0.3, 1.9, 0.4]],
            wave: 'sawtooth', notes: [[[392], 0, 0.13], [[392], 0.16, 0.13], [[392], 0.32, 0.13], [[523, 659], 0.48, 0.42], [[466, 587], 0.94, 0.2], [[523, 659, 784], 1.18, 1.1]] },
        stars:     { name: 'STARS',      price: 90,  icon: '🌟', effect: 'stars', hit: 'chime', every: 2.88, beats: [0, 0.48, 0.96, 1.92], colors: [[2.4, 1.5, 0.2], [2.2, 2, 1.3], [1.2, 1.8, 2.4]],
            wave: 'sine', ring: true, notes: [[[1047, 2637], 0, 0.9], [[880, 2217], 0.24, 0.9], [[1319, 3322], 0.48, 0.9], [[1047, 2637], 0.72, 0.9], [[784, 1568, 1976], 0.96, 1.4], [[1047, 1319, 2093], 1.92, 1.4]] },
        fireworks: { name: 'FIREWORKS',  price: 120, icon: '🎆', effect: 'fireworks', hit: 'boom', every: 3.8, beats: [0.57, 0.9, 1.61, 2, 2.5, 3], colors: [[3, 0.3, 0.5], [0.3, 1.3, 3.2], [3, 2, 0.2], [0.5, 2.8, 0.6], [2.2, 0.4, 3]],
            wave: 'sawtooth', notes: [[[294, 370], 0, 0.3], [[294, 370], 0.33, 0.09], [[294, 370], 0.45, 0.09], [[370, 440], 0.57, 0.3], [[440, 587], 0.9, 0.3], [[392, 494, 587], 1.23, 0.35], [[440, 554, 659], 1.61, 0.35], [[294, 440, 587, 740], 2, 1.4]] },
        fire:      { name: 'FIRE STORM', price: 150, icon: '🔥', effect: 'fire', hit: 'whoosh', every: 2.8, beats: [0, 0.4, 0.72, 1.3], colors: [[3, 0.9, 0.05], [3, 0.25, 0.02]],
            wave: 'sawtooth', notes: [[[82, 123, 165], 0, 0.2], [[82, 123, 165], 0.26, 0.1], [[98, 147, 196], 0.4, 0.26], [[110, 165, 220], 0.72, 0.26], [[147, 220, 294], 1.04, 0.2], [[165, 247, 330, 494], 1.3, 1.3]] },
        thunder:   { name: 'THUNDER',    price: 200, icon: '⚡', effect: 'thunder', hit: 'zap', every: 2.8, beats: [0, 0.7, 1.4, 1.75], colors: [[0.4, 0.8, 3.2], [1.6, 1.4, 3.2]],
            wave: 'square', notes: [...[110, 165, 220, 262, 330, 262, 220, 165].map((f, i) => [[f, f * 2], i * 0.175, 0.13]), [[87, 175, 349, 440], 1.4, 0.3], [[98, 196, 392, 494], 1.75, 0.95]] }
    }
};
export const KINDS = Object.keys(LOOKS);
export const FREE = Object.fromEntries(KINDS.map(k => [k, Object.keys(LOOKS[k])[0]]));

/** 'paint.gold' → its row, or null. This is how things are named in a save. */
export function lookOf(key) {
    if (typeof key !== 'string') return null;
    const [kind, id, more] = key.split('.');
    return more === undefined && Object.hasOwn(LOOKS, kind) && Object.hasOwn(LOOKS[kind], id) ? LOOKS[kind][id] : null;
}

/** What somebody wants to wear, cut down to what they own: always { paint, flame, win }. */
export function wear(wanted, own) {
    return Object.fromEntries(KINDS.map(k => { const id = wanted?.[k]; return [k, typeof id === 'string' && own.includes(`${k}.${id}`) && lookOf(`${k}.${id}`) ? id : FREE[k]]; }));
}
