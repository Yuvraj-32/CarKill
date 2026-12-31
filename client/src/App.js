// ============================================================================
// App.js — What is different when the game runs as an installed Android app
// (see mobile/). In a browser SERVER is empty and nothing here does anything.
// ============================================================================
import { PROTOCOL } from '../../shared/version.mjs';

const APP = window.WRECKONING_APP;        // { server, shell }, from app-config.js inside the APK
export const SERVER = APP?.server ?? '';
const plugin = (name) => APP && window.Capacitor?.Plugins?.[name];

/** Which game files are these? '' if unknown. */
const mine = APP ? fetch('/bundle.json').then(r => r.json()).then(b => b.version).catch(() => '') : Promise.resolve('');

/** The start screen works: a newly fetched version may stay (otherwise the app goes back to the last one). */
export async function startScreenWorks() { const v = await mine; if (v) plugin('Updater')?.ready({ version: v }).catch(() => {}); }

const WAITING = 'wreckoning.waiting';      // a fetched version that has not been started yet
/** Fetched last time while somebody was busy: start it now, without waiting for the server (it may be asleep). */
export async function startWaitingVersion() {
    let v; try { v = localStorage.getItem(WAITING); localStorage.removeItem(WAITING); } catch { /* no storage */ }
    if (v && v !== await mine) await plugin('Updater')?.use({ version: v }).catch(() => {});       // one try: it may be gone after a new APK
}

/**
 * Is this copy of the game older than the server's? Then replace it by itself (Updater.java).
 * @param arena what /arena said  @param show ({ state, part, must, retry, apk }) draws it; state: 'loading' | 'later' | 'failed' | 'apk'
 * @param mayRestart () → boolean: nobody is doing anything on the start screen yet
 * @returns must the player wait for it?
 */
let busy = false;
export function updateApp(arena, show, mayRestart) {
    if (!APP) return false;
    const must = arena.protocol > PROTOCOL, apk = () => { location.href = arena.apk; }, updater = plugin('Updater');
    const files = updater && arena.app && !(arena.shell > APP.shell);
    if (!files) {                                // the Android part itself is too old: only a new APK helps
        if (must || (arena.apk && arena.shell > APP.shell)) show({ state: 'apk', must, apk: arena.apk && apk });
        return must;
    }
    const run = async () => {
        if (busy) return;
        let listener;
        try {
            const version = await mine;
            if (!version || version === arena.app) { if (must) throw new Error('Nothing newer to fetch'); return; }
            busy = true;
            if (must) show({ state: 'loading', part: 0, must });
            listener = await updater.addListener('progress', ({ part }) => show({ state: 'loading', part, must }));
            const list = await fetch(`${SERVER}/app/manifest.json`).then(r => { if (!r.ok) throw new Error(`Answer ${r.status}`); return r.json(); });
            await updater.install({ ...list, server: SERVER });
            if (must || mayRestart()) await updater.use({ version: list.version });
            else { try { localStorage.setItem(WAITING, list.version); } catch { /* no storage */ } show({ state: 'later', must }); }     // the next start takes it
        } catch (e) {
            console.warn('No update:', e);
            show({ state: 'failed', must, retry: run, apk: arena.apk && apk });
        } finally { listener?.remove(); busy = false; }
    };
    run();
    return must;
}

/** The phone's back button. @param inGame () → boolean  @param say (text) shows a short message */
export function setupBackButton(inGame, say) {
    const native = plugin('App');
    if (!native) return;
    let last = -Infinity;
    native.addListener('backButton', () => {
        if (!inGame()) { native.minimizeApp(); return; }
        if (performance.now() - last < 2500) { location.reload(); return; }      // back to the start screen
        last = performance.now(); say('Press back again to leave the match');
    });
}
