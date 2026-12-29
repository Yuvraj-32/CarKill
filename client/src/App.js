// ============================================================================
// App.js — What is different when the game runs as an installed Android app
// (see mobile/). In a browser SERVER is empty and nothing here does anything.
// ============================================================================
import { PROTOCOL } from '../../shared/version.mjs';

const APP = window.WRECKONING_APP;        // { server }, written into the page by mobile/build.mjs
export const SERVER = APP?.server ?? '';

/** Is this copy of the game too old for what the server says it runs? */
export const isOutdated = (arena) => !!APP && arena.protocol > PROTOCOL;

/** The phone's back button. @param inGame () → boolean  @param say (text) shows a short message */
export function setupBackButton(inGame, say) {
    const native = APP && window.Capacitor?.Plugins?.App;
    if (!native) return;
    let last = -Infinity;
    native.addListener('backButton', () => {
        if (!inGame()) { native.minimizeApp(); return; }
        if (performance.now() - last < 2500) { location.reload(); return; }      // back to the start screen
        last = performance.now(); say('Press back again to leave the match');
    });
}
