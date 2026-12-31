// ============================================================================
// Game.js — Ties everything together in the browser: input → prediction →
// drawing, plus reacting to what the server says happened.
// ============================================================================
import * as THREE from 'three';
import { World } from './World.js';
import { Car } from './Car.js';
import { Wanted } from './Wanted.js';
import { loadModels, loadMapModels, loadVehicle, hasVehicle } from './Models.js';
import { Network } from './Network.js';
import { HUD } from './HUD.js';
import { LoadingScreen } from './LoadingScreen.js';
import { ParticleSystem } from './Particles.js';
import { Marks } from './Marks.js';
import { MobileControls } from './MobileControls.js';
import { PostFX, setRendererCaps, createStudioEnvironment } from './Graphics.js';
import { ClientSim, unpackCar } from '../../shared/prediction.mjs';
import { vehicleSpec, VEHICLES, VEHICLE_IDS } from '../../shared/vehicles.mjs';
import { MAPS } from '../../shared/maps.mjs';
import { POWERS } from '../../shared/powers.mjs';
import { Crates, setShield } from './Powers.js';
import { purse } from './Purse.js';
import { Celebration } from './Celebration.js';
import { LOOKS, FREE } from '../../shared/looks.mjs';

// The physics engine is big: start fetching it while the menu is showing.
const rapierReady = import('rapier').then(async (m) => { const R = m.default ?? m; await R.init(); return R; });

const modelsReady = loadModels();
modelsReady.catch(e => console.error('Models failed to load:', e));

const SEND_EVERY = 1 / 30;
const IS_MOBILE = () => window.innerWidth < 768 || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
const _v = new THREE.Vector3(), _look = new THREE.Vector3(), _q = new THREE.Quaternion();

const pairOf = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export class Game {
    /** @param map the arena picked on the start screen, or null for any */
    constructor(container, playerName, vehicleType, map, audioManager) {
        this.audio = audioManager;
        this.playerName = playerName;
        this.vehicleType = vehicleType;
        this.vote = map;
        this.cars = {};                 // id → Car (own car included)
        this.sim = null;                // ClientSim, exists once the server has sent the map
        this.world = null;
        this.coins = 0;
        this.isDead = false;
        this.dying = null;              // { time, spin, vy, killer } while our wreck is flying
        this.shake = 0; this.flash = 0;
        this._kick = 0;                 // camera pushed in by a blow, 1 = hardest
        this._crashShown = new Map();   // pair of cars → when we last drew their crash
        this.keys = {};
        this._sendTimer = 0; this._crashMute = 0; this._camYaw = null;
        this._waiting = [];             // server messages that arrived before we were ready
        window.wreckoning = this;         // handy in the browser console

        this._setupRenderer(container);
        this.particles = new ParticleSystem(this.scene);
        window.particleSystem = this.particles;
        this.marks = new Marks(this.scene);
        this.wanted = new Wanted(this.scene);

        this.hud = new HUD();
        this.hud.show();
        this.hud.setVehicleLabel(vehicleType);
        const { maxHealth } = vehicleSpec(vehicleType);
        this.hud.updateHealth(maxHealth, maxHealth);
        this.hud.updateCoins(0);
        this.hud.onShopPick = (type) => loadVehicle(type).catch(() => {});
        this.hud.onRespawnCallback = (type) => this.network.requestRespawn(type);

        this._setupInput();
        this.network = new Network();
        this._setupNetwork();
        this.loading = new LoadingScreen(vehicleType, 'ontouchstart' in window || navigator.maxTouchPoints > 0);
        this.network.connect(playerName, () => this.vehicleType, () => this.vote, this._getReady(), () => ({ save: purse.save, looks: purse.looks }));

        this.clock = new THREE.Clock();
        this.running = true;

        const el = document.documentElement;
        (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {});
    }

    /**
     * Load what every match needs and reach the server; only then join. A car that is in the
     * arena while its driver still looks at the loading screen would be an easy target.
     */
    async _getReady() {
        const met = new Promise(done => { this._met = done; });
        this.loading.progress(0.35, 'Starting the engine…', 4);
        try { await Promise.all([rapierReady, modelsReady, loadVehicle(this.vehicleType).catch(() => {})]); }
        catch { this.loading.failed('Could not load the game.'); return new Promise(() => {}); }
        this._loaded = true;
        this.loading.progress(0.6, this._news ?? 'Calling the arena…', 25);
        await met;
        await this.loading.whenRead();
        this.loading.progress(0.7, 'Driving into the arena…');
    }

    get player() { return this.cars[this.network.id]; }

    _setupRenderer(container) {
        const mobile = IS_MOBILE();
        const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        r.setSize(window.innerWidth, window.innerHeight);
        r.shadowMap.enabled = true;
        r.shadowMap.type = THREE.PCFShadowMap;      // honours shadow.radius
        r.toneMapping = THREE.ACESFilmicToneMapping;
        r.toneMappingExposure = 1.1;
        r.transmissionResolutionScale = 0.5;        // half-res refraction pass
        setRendererCaps(r);
        container.appendChild(r.domElement);

        this.scene = new THREE.Scene();
        this._studio = this.scene.environment = createStudioEnvironment(r);
        this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.5, 600);
        this.gfx = new PostFX(r, this.scene, this.camera, mobile);
        this.gfx.onQualityChange = (q) => { this.world?.setQuality(q); this._applyDetail(q); };
        this._applyDetail(this.gfx.quality);

        this._onResize = () => {
            this.camera.aspect = window.innerWidth / window.innerHeight;
            this.camera.updateProjectionMatrix();
            r.setSize(window.innerWidth, window.innerHeight);
            this.gfx.setSize(window.innerWidth, window.innerHeight);
        };
        window.addEventListener('resize', this._onResize);
    }

    // ========================================================================
    // Input
    // ========================================================================

    /** Low quality draws the lighter car models closer to the camera. */
    _applyDetail(q) {
        Car.detailDistance = q === 'low' ? 14 : 24;
        Object.values(this.cars).forEach(c => c.setDetailDistance(Car.detailDistance));
    }

    _setupInput() {
        window.addEventListener('keydown', (e) => {
            this.keys[e.code] = true;
            if (e.code === 'Space') e.preventDefault();         // don't scroll the page
            if (e.code === 'KeyG' && !e.repeat) this.gfx.cycleSetting();
            if (e.code === 'KeyB' && !e.repeat) { this._watching = !this._watching; this.network.watchBots(this._watching); this.hud.showThoughts(this._watching ? [] : null); }
        });
        window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
        window.addEventListener('blur', () => { for (const k in this.keys) this.keys[k] = false; });
        if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
            this.mobileControls = new MobileControls(this.keys);
            this.mobileControls.show();
            this.mobileControls.bindPanelEvents();
            const btn = document.getElementById('ctrl-gfx-btn'), label = () => { btn.textContent = `🎨 Graphics: ${this.gfx.setting}`; };
            label();
            btn.onclick = () => { this.gfx.cycleSetting(); label(); };
        }
    }

    _readInput() {
        const k = this.keys, on = (a, b) => (k[a] || k[b] ? 1 : 0);
        this._gas = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown');
        this.sim.setInput(this._gas, on('KeyA', 'ArrowLeft') - on('KeyD', 'ArrowRight'), on('Space', 'ShiftLeft'));
        if (k.KeyE && !this._powerKey && this.power && !this.isDead && !this.dying) this.network.usePower();
        this._powerKey = k.KeyE;
    }

    // ========================================================================
    // Server messages
    // ========================================================================

    _setupNetwork() {
        const net = this.network;
        const on = (event, fn) => net.on(event, (...args) => { if (this.sim && !this._loadingMap) fn(...args); else this._waiting.push(() => fn(...args)); });

        net.on('status', (d) => {
            if (!this.loading.open) return this.hud.showConnectionStatus(d.state, d.text);
            if (d.state === 'ok') { this._news = null; this._met(); this.loading.backOnline(); } else { this._news = d.text; if (this._loaded) this.loading.say(d.text); }
        });
        net.on('init', async (d) => {
            this.loading.progress(0.8, `Building ${MAPS[d.map.theme]?.name ?? 'the arena'}…`);
            if (this._watching) net.watchBots(true);            // after a lost connection
            this._loadingMap = true;
            [this.RAPIER] = await Promise.all([rapierReady, modelsReady, this._fetchMap(d.map.theme), this._fetchVehicles(d.players)]);
            this._loadingMap = false;
            this._startMap(d.map, d.crates);
            d.players.forEach(p => this._placePlayer(p));
            this.particles.clearAllCoins();
            d.coins.forEach(c => this.particles.addCoin(c.id, c.x, c.z, c.value));
            this._endOver();
            this._time(d.timeLeft, true); this._setWanted(d.wanted ?? null);
            if (d.ending) this._end(d.ending);
            this._waiting.splice(0).forEach(fn => fn());
            if (!this._looping) {
                this._looping = true;
                this._updateCamera(1);
                // Compile shaders in the background first so Play doesn't freeze the page.
                this.loading.progress(0.95, 'Warming up the tyres…');
                await this.gfx.prepare().catch(() => {});
                this.clock.getDelta();
                this._protectedUntil = performance.now() + 2000;      // the server starts counting at the first input
                this._animate();
                this.loading.close();
            }
        });
        net.on('snap', (tick, cars) => {
            if (!this.sim) return;
            const list = cars.map(unpackCar);
            this.sim.applySnapshot(list);
            for (const c of list) {
                const car = this.cars[c.id];
                if (car && this.sim.views.get(c.id)?.life === c.life) { car.health = c.health; car.shielded = c.shield; }
                if (c.id === net.id && c.power !== this.power) this._showPower(c.power);
                if (c.id === net.id && c.coins !== this.coins) this.hud.updateCoins(this.coins = c.coins);
            }
        });

        on('playerJoined', (p) => { this._placePlayer(p); this.hud.addSystemMessage(p.name + ' joined the arena', 'join'); });
        on('playerLeft', ({ id }) => this._removePlayer(id));
        on('playerRespawned', (p) => this._placePlayer(p));
        on('playerDied', (d) => this._onPlayerDied(d));
        on('hit', (d) => this._onHit(d));
        on('crate', (d) => this._onCrate(d));
        on('power', (d) => this._onPower(d));
        on('banked', ({ save, added }) => { purse.keep(save); this.hud.showBanked(added, purse.coins); });
        on('thoughts', (list) => { if (this._watching) this.hud.showThoughts(list); });
        on('leaderboard', (d) => this.hud.updateLeaderboard(d, net.id));
        on('coinCollected', ({ coins }) => { this.hud.updateCoins(this.coins = coins); this.audio?.playCoin(); });
        on('coinsSpawned', (list) => list.forEach(c => this.particles.addCoin(c.id, c.x, c.z, c.value)));
        on('coinsRemoved', (ids) => this.particles.removeCoins(ids));
        on('matchTimer', (d) => this._time(d.timeLeft));
        on('wanted', (w) => this._setWanted(w, true));
        on('matchEnd', (d) => this._end(d));
        on('votes', (votes) => this.hud.updateVotes(votes));
        on('roundReset', async (d) => {
            this._loadingMap = true;
            await Promise.all([this._fetchMap(d.map.theme), this._fetchVehicles(d.players)]);
            this._loadingMap = false;
            this._endOver();
            this.particles.clearAllCoins();
            this._startMap(d.map, d.crates);
            d.players.forEach(p => this._placePlayer(p));
            this._setWanted(null);
            this._waiting.splice(0).forEach(fn => fn());
        });
    }

    /** Seconds left. The last minute is special (RULES.finalSeconds). */
    _time(left, joined = false) {
        this.hud.updateMatchTimer(left);
        const final = left > 0 && left <= 60;
        if (final === !!this._final) return;
        this._final = final;
        this.hud.setFinal(final, !joined); this.audio?.setRush(final);
        if (final && !joined) this.audio?.playNews('final');
        this._setWanted(this._wantedNow);                       // the reward doubles too
    }

    /** Somebody has the crown, their reward grew, or (null) nobody has it. */
    _setWanted(w, news = false) {
        const other = !!w && w.id !== this._wantedNow?.id;
        this._wantedNow = w; this.wanted.set(w?.id ?? null);
        this.hud.showWanted(w, w?.id === this.network.id, this._final ? 2 : 1, news && other);
        if (news && other) this.audio?.playNews('wanted');
    }

    // ---- The end of a round: the winner drives a lap of honour, everybody else watches

    _end(d) {
        const car = this.cars[d.winnerId] ?? null, me = d.winnerId === this.network.id;
        this._endOver(); this._time(0); this._setWanted(null);
        this._celebrated = car; this.ending = true;
        this.sim.physics.lockAllBut(d.winnerId);
        this.hud.hideDeath();
        this.hud.showWinnerBanner(d, me, this.vote, (map) => this.network.vote(this.vote = map));
        if (car) this._startParty(car);
        for (const id of ['city', 'toy']) loadMapModels(id).catch(() => {});          // one of them may be next: fetch it during the celebration
        if (car) this.audio?.playWin(this.party.look, (d.seconds ?? 10) - 0.5);
    }
    _startParty(car) {
        this.party?.destroy();
        this.party = new Celebration(this.scene, this.particles, car.spec, LOOKS.win[car.looks.win] ?? LOOKS.win[FREE.win], car.damage.uGlow);
    }
    _endOver() {
        this.ending = false; this._celebrated = null;
        this.party?.destroy(); this.party = null;
        this.audio?.stopWin();
        this.hud.hideWinnerBanner();
    }

    /** Models only this map uses; one more try if the connection hiccups. */
    _fetchMap(theme) {
        return loadMapModels(theme).catch(() => loadMapModels(theme)).catch((e) => {
            if (this.loading.open) this.loading.failed('Could not load the map.'); else this.hud.showConnectionStatus('error', 'Could not load the map — please reload the page');
            throw e;
        });
    }

    /** The vehicles in use. If one fails, a stand-in is drawn and _placePlayer tries again. */
    _fetchVehicles(players) { return Promise.all([...new Set(players.map(p => p.vehicleType))].map(t => loadVehicle(t).catch(() => {}))); }

    _startMap(map, crates = []) {
        this.crates?.destroy();
        this.sim?.dispose();
        this.world?.destroy();
        Object.keys(this.cars).forEach(id => { this.cars[id].destroy(); delete this.cars[id]; });
        this.sim = new ClientSim(this.RAPIER, map, this.network.id, this.sim);
        this.world = new World(this.scene, map.theme, map.seed, this.gfx.quality);
        this.crates = crates.length ? new Crates(this.scene, this.world.layout.crates, crates) : null;
        this._showPower(null);
        const { night, environment = 0.3 } = this.world.theme;
        Car.night = !!night;                                // headlights that light up the road
        this.scene.environment = night ? this._night ??= this.world.city.environment(this.renderer) : this._studio;
        this.scene.environmentIntensity = environment;
        this.audio?.setRain(!!night); this.audio?.setSong(map.theme);
        this.particles.dustTint = { wasteland: [0.42, 0.31, 0.20], toxic: [0.24, 0.25, 0.17], storm: [0.26, 0.26, 0.28], city: [0.15, 0.17, 0.23], toy: [0.62, 0.64, 0.60] }[map.theme] || [0.36, 0.29, 0.21];
        this.marks.clear();
        this.marks.setTint({ wasteland: 0x1d1109, toxic: 0x11120b, storm: 0x0b0c0f, city: 0x020204, toy: 0x14161a }[map.theme] ?? 0x14100c);
        this.gfx.setTheme(map.theme);
        this.hud.showThemeLabel(map.theme);
        this.hud.setUITheme(map.theme);
    }

    /** A model has just arrived: replace the stand-in where it is. */
    _redraw(id) {
        const old = this.cars[id];
        if (!old || old.model === old.type || !hasVehicle(old.type)) return;
        const own = id === this.network.id, car = this.cars[id] = new Car(this.scene, old.type, own, old.looks);
        Object.assign(car, { id, name: old.name, health: old.health, maxHealth: old.maxHealth, speed: old.speed });
        car.setNameTag(own ? this.playerName : old.name || 'Player');
        car.group.position.copy(old.group.position); car.group.quaternion.copy(old.group.quaternion); car.group.visible = old.group.visible;
        if (this._celebrated === old) { this._celebrated = car; this._startParty(car); }
        car.damage.uHits.value.forEach((h, i) => h.copy(old.damage.uHits.value[i]));
        old.destroy();
    }

    /** New player, respawn or new round: (re)build the car if needed and put it at its spawn. */
    _placePlayer(p) {
        const own = p.id === this.network.id;
        let car = this.cars[p.id];
        if (!hasVehicle(p.vehicleType)) loadVehicle(p.vehicleType).then(() => this._redraw(p.id)).catch(() => {});
        if (!car || car.type !== p.vehicleType || car.model !== car.type) {
            car?.destroy();
            car = this.cars[p.id] = new Car(this.scene, p.vehicleType, own, p.looks);
            car.id = p.id;
            car.setNameTag(own ? this.playerName : p.name || 'Player');
            car.name = p.name;
        }
        this.sim.place(p);
        car.resetPose();
        car.health = p.health; car.maxHealth = p.maxHealth;
        car.group.visible = p.health > 0;
        if (!own) return;

        this.vehicleType = p.vehicleType;
        this.isDead = false; this.dying = null; this._camYaw = null;
        this.hud.setVehicleLabel(p.vehicleType);
        this.hud.updateCoins(this.coins = p.coins);
        this.hud.hideDeath();
        this._protectedUntil = performance.now() + 2000;        // blink while spawn-protected
    }

    _removePlayer(id) {
        if (this.cars[id] && this.cars[id] === this._celebrated) { this._celebrated = null; this.party?.destroy(); this.party = null; }
        this.cars[id]?.destroy();
        delete this.cars[id];
        this.sim.remove(id);
    }

    _onHit(d) {
        for (const [id, taken] of [[d.victimId, d.damage], [d.attackerId, d.attackerDamage]]) if (taken) {
            const car = this.cars[id], t = car?.touched, hard = car && Math.min(1, 0.3 + taken / car.maxHealth * 2.2);
            if (t && performance.now() - t.when < 700) car.dentAt(t.x, t.z, hard); else car?.dent(d.at[0], d.at[2], hard);     // our own simulation saw exactly where
        }
        const at = _v.fromArray(d.at), mine = d.victimId === this.network.id || d.attackerId === this.network.id;
        // Normally our own simulation has already shown this crash; if not, show it now.
        if (d.type !== 'shock' && performance.now() - (this._crashShown.get(pairOf(d.attackerId, d.victimId)) ?? -1e9) > 600) {
            this.particles.spawnCrash(at, Math.min(1, d.force / 45));
            if (mine) this._feelCrash(Math.min(1, d.force / 45));
        }
        for (const id of d.blocked ?? []) { const c = this.cars[id]; if (c) { c.shielded = false; this.particles.spawnGlitter(c.group.position, [0.2, 0.6, 1], 40); } }
        if (!mine) return;
        this.audio?.fight();
        if (d.blocked?.includes(this.network.id)) { this.hud.showBlocked(); this.audio?.playPower('blocked'); return; }
        const hit = d.victimId === this.network.id, taken = hit ? d.damage : d.attackerDamage, own = hit ? d.attackerDamage : d.damage, now = performance.now();
        // One shockwave can hurt several cars: show the sum.
        const dealt = d.type === 'shock' && own ? this._wave = { sum: own + (now - (this._wave?.at ?? -1e9) < 100 ? this._wave.sum : 0), at: now } : { sum: own };
        if (taken) this.flash = 0.5;
        this.hud.showCrash(d.type, dealt.sum, taken);
    }

    // ---- Power-ups ----

    _showPower(kind) {
        this.power = kind;
        this.hud.setPower(!!this.crates, kind);
        this.mobileControls?.setPower(!!this.crates, POWERS[kind]);
    }

    _onCrate({ i, power, by, got }) {
        this.crates?.set(i, power);
        const car = this.cars[by];
        if (!car) return;
        this.particles.spawnGlitter(car.group.position, new THREE.Color(POWERS[got].color).toArray(), 18);
        if (by === this.network.id) { this.hud.showPowerGot(got); this.audio?.playPower('got'); }
    }

    _onPower({ id, kind, at }) {
        const own = id === this.network.id, me = this.player?.group.position, p = _v.fromArray(at), far = me ? Math.hypot(p.x - me.x, p.z - me.z) : 0;
        this.audio?.playPower(kind, own ? 1 : 0.8 * Math.max(0, 1 - far / 70));
        if (kind === 'repair') this.particles.spawnGlitter(this.cars[id]?.group.position ?? p, [0.2, 1, 0.3], 34);
        if (kind === 'nitro' && own) this._kick = -0.7;          // the camera falls back
        if (kind !== 'shock') return;
        this.particles.spawnShock(p, POWERS.shock.radius);
        if (far < POWERS.shock.radius) { this.shake = Math.max(this.shake, own ? 0.35 : 0.8); if (this.mobileControls) navigator.vibrate?.(own ? 40 : 90); }
    }

    _onPlayerDied(d) {
        const fell = d.killerId && d.hazard;          // fell, but an opponent had hurt them and gets the point
        this.hud.addKill(d.killerName, d.victimName, fell ? (d.hazard === 'river' ? '🌊' : '💀') : '💥');
        if (d.wanted && d.killerId === this.network.id) { this.hud.showBounty(d.paid); this.audio?.playNews('bounty'); }
        const car = this.cars[d.victimId], at = new THREE.Vector3().fromArray(d.at);
        at.y = Math.max(at.y, 0) + 0.6;
        if (d.hazard) this.particles.spawnBlast(at, 1.8); else { this.particles.spawnExplosion(at); if (at.y < 1.2 && Math.abs(at.z - 150) > 14) this.marks.scorch(at.x, at.z, 3.4 + Math.random()); }
        this.audio?.playExplosion();
        this.sim.kill(d.victimId);
        if (!car) return;
        car.health = 0;
        if (d.victimId !== this.network.id) { car.group.visible = false; return; }
        car.group.visible = true;
        this.dying = { time: 0, vy: d.hazard ? 20 : 12, spin: (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 5), killer: d.killerName + (fell ? (d.hazard === 'river' ? ' (you fell in the river)' : ' (you fell in the pit)') : '') };
        this.shake = 2.5; this.flash = 1;
        // Fetch what this player can afford now, one by one, so the next ride is ready in time.
        VEHICLE_IDS.filter(id => VEHICLES[id].price <= this.coins).reduce((last, id) => last.then(() => loadVehicle(id)).catch(() => {}), Promise.resolve());
    }

    /** Something hit something in our own simulation: show it at once, without waiting for the server. */
    _showImpact(hit) {
        const a = this.cars[hit.a], own = hit.a === this.network.id || hit.b === this.network.id, force = Math.min(1, hit.closing / 40);
        if (!a?.group.visible || hit.closing < (hit.b ? 3 : 5)) return;
        const v = this.sim.physics.getState(hit.a)?.v ?? [0, 0, 0];
        if (hit.b) {
            for (const id of [hit.a, hit.b]) { const c = this.cars[id], s = this.sim.pose(id); if (c && s) { const p = _look.set(hit.at.x - s.p[0], 0, hit.at.z - s.p[2]).applyQuaternion(_q.fromArray(s.q).invert()); c.touched = { x: p.x, z: p.z, when: performance.now() }; } }
            const key = pairOf(hit.a, hit.b), now = performance.now();
            if (now - (this._crashShown.get(key) ?? -1e9) < 250) return;
            this._crashShown.set(key, now);
            this.particles.spawnCrash(_v.set(hit.at.x, Math.max(0.5, hit.at.y), hit.at.z), force, v[0], v[2]);
        } else {                                                    // scenery: on the side it was driving towards
            const back = a.speed < -1 ? -1 : 1;
            _v.set(0, 0.7, back * a.spec.bodyL / 2).applyQuaternion(a.group.quaternion).add(a.group.position);
            this.particles.spawnCrash(_v, force * 0.7, v[0], v[2]);
        }
        if (own) this._feelCrash(hit.b ? force : force * 0.7);
    }

    /** Our own car took part: shake, a push on the camera against the blow, and the sound. */
    _feelCrash(force) {
        const now = performance.now();
        if (now < this._crashMute) return;                          // one crash is often several quick touches: feel it once
        this.shake = Math.max(this.shake, 0.1 + force * 0.6);
        this._kick = Math.max(this._kick, force);
        this._crashMute = now + 350;
        this.audio?.playCrash(force);
        if (this.mobileControls) navigator.vibrate?.(Math.round(20 + force * 90));
    }

    // ========================================================================
    // Frame
    // ========================================================================

    _animate() {
        if (!this.running) return;
        requestAnimationFrame(() => this._animate());
        const delta = this.clock.getDelta(), me = this.player;

        // 1. Predict
        this._readInput();
        for (const hit of this.sim.advance(delta)) this._showImpact(hit);
        this._sendTimer += delta;
        if (this._sendTimer >= SEND_EVERY) {
            this._sendTimer %= SEND_EVERY;
            const out = this.sim.takeInputs();
            if (out) this.network.sendInputs(out.first, out.inputs);
        }

        // 2. Draw cars where the simulation says they are
        for (const id in this.cars) {
            const car = this.cars[id];
            if (car === me && this.dying) continue;
            if (car.group.visible || car === me) car.applyPose(this.sim.pose(id), (i) => this.sim.physics.wheelState(id, i), delta);
            car.sizeTag(car.group.position.distanceTo(this.camera.position));
            setShield(car, !!car.shielded && car.health > 0);
            if (car.group.visible && this.sim.physics.cars.get(id)?.boost > 0) this._nitro(id, car, delta);
        }
        if (me) {
            if (this.dying) this._animateWreck(me, delta);
            else if (!this.isDead) me.group.visible = performance.now() > this._protectedUntil || Math.floor(performance.now() / 100) % 2 === 0;
        }

        // 3. Everything around them
        if (this.party && this._celebrated) this.party.update(delta, this._celebrated.group.position);
        this._updateCamera(delta);
        this.camera.updateMatrixWorld();
        this.wanted.update(delta, this.cars, this.camera, this.network.id, this.isDead || this.ending);
        this.particles.update(delta);
        this.marks.update(delta);
        this.crates?.update(delta);
        this.world.update(delta, this.player?.group.position, this._camYaw ?? 0);
        if (me) {
            const alive = !this.isDead && !this.dying;
            this._hear(me, alive, delta);
            this.hud.updateHealth(me.health, me.maxHealth);
            this.hud.updateSpeed(alive ? me.speed : 0);
        }
        this._kick *= Math.exp(-6 * delta);
        this.shake = this.shake < 0.01 ? 0 : this.shake * Math.pow(0.9, delta * 60);
        if (this.flash > 0) {
            this.flash = Math.max(0, this.flash - delta * 5);
            const el = document.getElementById('damage-flash');
            if (el) el.style.opacity = this.flash;
        }
        this.gfx.render(delta);
    }

    /** Our engine and tyres, and the engines of cars around us. */
    _hear(me, alive, delta) {
        if (!this.audio) return;
        const right = _v.setFromMatrixColumn(this.camera.matrixWorld, 0), here = this.camera.position, others = [];
        for (const id in this.cars) {
            const c = this.cars[id], far = c === me ? Infinity : c.group.position.distanceTo(here);
            if (far < 80 && c.group.visible && c.health > 0) others.push({ id, type: c.type, ratio: Math.min(1.2, Math.abs(c.speed) / c.spec.maxSpeed), far, side: _look.copy(c.group.position).sub(here).dot(right) / Math.max(far, 6) });
        }
        const going = Math.sign(this._gas) === Math.sign(me.speed) || Math.abs(me.speed) < 3;        // braking is not giving gas
        this.audio.drive(delta, { type: me.type, alive, ratio: Math.min(1.2, Math.abs(me.speed) / me.spec.maxSpeed), gas: going ? Math.min(1, Math.abs(this._gas || 0)) : 0, slip: me.slip }, others);
    }

    _nitro(id, car, delta) {
        const v = this.sim.physics.getState(id).v, dir = _look.set(0, 0, 1).applyQuaternion(car.group.quaternion), flame = LOOKS.flame[car.looks.flame] ?? LOOKS.flame.fire;
        for (let n = delta * 70 + Math.random(); n > 1; n--) for (const pipe of car.exhaustPipes) this.particles.spawnNitro(pipe.getWorldPosition(_v), dir, v[0], v[2], flame);
    }

    /** Our car has just been destroyed: throw it into the air, then show the shop. */
    _animateWreck(car, delta) {
        const d = this.dying;
        d.time += delta; d.vy -= 40 * delta;
        car.group.position.y += d.vy * delta;
        car.chassis.rotation.x += d.spin * delta;
        car.chassis.rotation.z += d.spin * 0.6 * delta;
        if (Math.random() < 0.6) this.particles.spawnCollision(car.group.position.clone(), 0.6);
        if (d.time < 0.9) return;
        this.dying = null;
        this.isDead = true;
        car.group.visible = false;
        if (!this.ending) this.hud.showDeath(d.killer, this.coins);
    }

    _updateCamera(delta) {
        const cam = this.camera;
        if (this._celebrated?.group.parent && this._celebrated !== this.player) {
            this._orbit = (this._orbit || 0) + delta * 0.5;
            const p = this._celebrated.group.position;
            cam.position.set(p.x + Math.sin(this._orbit) * 11.5, p.y + 7.5, p.z + Math.cos(this._orbit) * 11.5);
            cam.lookAt(p.x, p.y + 1.5, p.z);
            return;
        }
        const car = this.player;
        if (!car) return;
        // Follow the heading only, so bumps, jumps and rolls don't swing the view.
        const f = _v.set(0, 0, 1).applyQuaternion(car.group.quaternion), p = car.group.position;
        const flat = Math.hypot(f.x, f.z), first = this._camYaw === null;
        if (flat > 0.3) {
            const yaw = Math.atan2(f.x, f.z);
            if (first) this._camYaw = yaw;
            const d = Math.atan2(Math.sin(yaw - this._camYaw), Math.cos(yaw - this._camYaw));
            const knock = this.sim.physics.cars.get(this.network.id)?.knock ?? 0;
            this._camYaw += d * (1 - Math.exp(-(5.5 - 3.5 * knock) * delta));       // hit and spinning: hold the view steadier, so the car is seen to spin
        }
        const y = this._camYaw ?? 0, sin = Math.sin(y), cos = Math.cos(y), pace = Math.min(1, Math.abs(car.speed) / 45);
        const long = Math.max(0, car.spec.bodyL - 5) * 0.9, back = 10.5 + long + pace * 2 - this._kick * 2.2, groundY = Math.max(p.y, 0);
        this._camY = first || this._camY === undefined ? groundY : this._camY + (groundY - this._camY) * (1 - Math.exp(-6 * delta));
        cam.position.set(p.x - sin * back, this._camY + 5.2 + long * 0.3, p.z - cos * back);
        if (this.shake) {                                           // a quick smooth wobble; random jumps every frame made the car itself look like it was shaking
            const t = performance.now() / 1000, wide = Math.sin(t * 47) * 0.5 * this.shake;
            cam.position.add(_look.set(cos * wide, Math.sin(t * 61) * 0.25 * this.shake, -sin * wide));
        }
        cam.lookAt(_look.set(p.x + sin * 7, this._camY + 1.3, p.z + cos * 7));
        const fov = 66 + pace * 10;
        if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * (1 - Math.exp(-4 * delta)); cam.updateProjectionMatrix(); }
    }

    destroy() {
        this.running = false;
        window.removeEventListener('resize', this._onResize);
        this.network.disconnect();
        this.sim?.dispose();
        this.gfx.dispose();
        this.renderer.dispose();
    }
}
