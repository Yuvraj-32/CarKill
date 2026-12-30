// SoundButtons.js — The two switches, music and vehicle sounds: every button with
// data-sound="music" / "vehicle" (start screen, game, settings on phones) and the keys M and N.
const NAMES = { music: ['🎵', 'Music', 'M'], vehicle: ['🚗', 'Vehicle sounds', 'N'] };

export function setupSoundButtons(audio, say) {
    const all = [...document.querySelectorAll('[data-sound]')];
    const show = () => all.forEach(b => {
        const [icon, name, key] = NAMES[b.dataset.sound], on = audio.on[b.dataset.sound];
        b.innerHTML = `<span>${icon}</span>${b.dataset.long === undefined ? '' : ` ${name}: ${on ? 'on' : 'off'}`}`;
        b.classList.toggle('off', !on); b.setAttribute('aria-pressed', on); b.setAttribute('aria-label', name); b.title = `${name}: ${on ? 'on' : 'off'} (${key})`;
    });
    const flip = (what) => { audio.init(); const on = audio.toggle(what); show(); say?.(`${NAMES[what][1]} ${on ? 'on' : 'off'}`); };
    all.forEach(b => b.addEventListener('click', () => { flip(b.dataset.sound); b.blur(); }));      // blur: or Space (handbrake) would press it again
    window.addEventListener('keydown', (e) => {
        if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.target.tagName === 'INPUT') return;
        if (e.code === 'KeyM') flip('music'); if (e.code === 'KeyN') flip('vehicle');
    });
    // No sound before the first touch or key press: browsers forbid it.
    const wake = () => audio.init();
    for (const e of ['pointerup', 'touchend', 'keydown']) window.addEventListener(e, wake, { passive: true });
    show();
}
