// ============================================================================
// main.js — Entry point: shows menu, creates Game on play
// ============================================================================
import { Game } from './Game.js';
import { HUD } from './HUD.js';
import { Garage } from './Garage.js';
import { MobileControls } from './MobileControls.js';
import { AudioManager } from './AudioManager.js';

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
    // Who is playing right now, and where (just a hint: fine if it fails)
    fetch('/arena').then(r => r.json()).then(a => hud.showArena(a)).catch(() => {});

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
});
