// ============================================================================
// main.js — Entry point: shows menu, creates Game on play
// ============================================================================
import { Game } from './Game.js';
import { HUD } from './HUD.js';
import { Garage } from './Garage.js';
import { MobileControls } from './MobileControls.js';
import { AudioManager } from './AudioManager.js';
import { setupSoundButtons } from './SoundButtons.js';
import { LooksShop } from './LooksShop.js';
import { LOOKS } from '../../shared/looks.mjs';
import { toast } from './Graphics.js';
import { SERVER, startWaitingVersion, startScreenWorks, updateApp, setupBackButton } from './App.js';

let game = null;
let audioManager = new AudioManager();

window.addEventListener('DOMContentLoaded', () => {
    const hud = new HUD();
    hud.showMenu();
    hud.hide(); // game HUD hidden until play

    // The 3D stage is a bonus: without WebGL the menu still works.
    let garage = null;
    try { garage = new Garage(document.getElementById('garage'), document.getElementById('stage'), (map) => hud.setUITheme(map)); }
    catch (e) { console.warn('No 3D menu:', e); }
    hud.onVehicle = (type) => garage?.show(type);
    if (garage) hud.onMap = (map) => garage?.setMap(map);
    hud.buildMapPicker();
    hud.buildVehiclePicker();
    const looks = new LooksShop({
        wear: ({ paint, flame }) => { garage?.setPaint(paint); garage?.setFlame(flame); },
        celebrate: (win) => {
            if (!win) { audioManager.stopWin(); garage?.celebrate(null); return; }
            const l = LOOKS.win[win]; audioManager.init();
            audioManager.playWin(l, l.every * 2); garage?.celebrate(win, l.every * 2);
        }
    });
    // Who is playing right now, and where (just a hint: fine if it fails)
    let touched = false, asked = 0;
    for (const e of ['pointerdown', 'keydown']) window.addEventListener(e, () => { touched = true; }, { once: true });
    const ask = () => {
        asked = performance.now();
        fetch(`${SERVER}/arena`).then(r => r.json()).then(a => { if (game) return; hud.showArena(a); if (a.bank) looks.start(); updateApp(a, (u) => { if (!game) hud.showUpdate(u); }, () => !touched && !game); }).catch(() => {});
    };
    startWaitingVersion();
    ask();
    setupBackButton(() => !!game, (text) => { hud.showConnectionStatus('ok', text); });
    setupSoundButtons(audioManager, toast);
    // Phone locked, or another app in front: be quiet.
    document.addEventListener('visibilitychange', () => {
        audioManager.pause(document.hidden);
        if (SERVER && !document.hidden && !game && performance.now() - asked > 60000) ask();     // the app was asleep: anything new?
    });

    // Initialize mobile controls on the menu screen too (touch devices only)
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (isTouch) {
        // Use a dummy keys object — inputs don't matter on menu, just need the panel
        const dummyKeys = {};
        const menuControls = new MobileControls(dummyKeys);
        menuControls.bindPanelEvents();
        // Show cog button on menu
        const cogBtn = document.getElementById('ctrl-settings-btn');
        if (cogBtn) cogBtn.style.display = 'flex';
    }

    hud.setupMenuHandlers((playerName, vehicleType, map) => {
        garage?.destroy(); garage = null;
        hud.hideMenu();
        document.activeElement?.blur();     // or Space (handbrake) would press Play again

        // Start audio context upon user interaction
        audioManager.init();

        // Create and start the game
        const container = document.getElementById('game-container');
        game = new Game(container, playerName, vehicleType, map, audioManager);
    });
    startScreenWorks();
});
