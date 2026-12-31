// ============================================================================
// HUD.js — HTML overlay HUD (manipulates DOM elements from index.html)
// ============================================================================

import { MAPS, MAP_IDS, validMap } from '../../shared/maps.mjs';
import { POWERS } from '../../shared/powers.mjs';
import { VEHICLES, VEHICLE_IDS, START_VEHICLE, vehicleStats } from '../../shared/vehicles.mjs';

const CRASH_NAMES = { headOn: 'HEAD-ON', rear: 'REAR HIT', side: 'SIDE HIT', shock: 'SHOCKWAVE' };
const MAP_KEY = 'wreckoning.map', NAME_KEY = 'wreckoning.name';
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
/** Cheapest first */
const GARAGE = [...VEHICLE_IDS].sort((a, b) => VEHICLES[a].price - VEHICLES[b].price);
const thumb = (id) => `<img src="/assets/thumbs/${id}.webp" alt="" width="160" height="100" draggable="false">`;
const bar = (label, part, kind) => `<div class="stat-row"><span class="stat-label">${label}</span><div class="stat-bar"><div class="stat-fill stat-${kind}" style="width:${Math.round(part * 100)}%"></div></div></div>`;

export class HUD {
    constructor() {
        // Cache DOM elements
        this.els = {
            hud:             document.getElementById('hud'),
            healthFill:      document.getElementById('health-fill'),
            healthText:      document.getElementById('health-text'),
            healthLabel:     document.getElementById('health-label'),
            speedValue:      document.getElementById('speed-value'),
            leaderboardList: document.getElementById('leaderboard-list'),
            killFeed:        document.getElementById('kill-feed'),
            deathOverlay:    document.getElementById('death-overlay'),
            deathKiller:     document.getElementById('death-killer'),
            menu:            document.getElementById('menu-screen'),
            nameInput:       document.getElementById('player-name'),
            playBtn:         document.getElementById('play-btn'),
            coinCounter:     document.getElementById('coin-counter'),
            shopCoinCount:   document.getElementById('shop-coin-count'),
            shopGrid:        document.getElementById('shop-grid'),
            crashNote:       document.getElementById('crash-note'),
            respawnBtn:      document.getElementById('respawn-btn'),
            matchTimer:      document.getElementById('match-timer'),
            winnerBanner:    document.getElementById('winner-banner'),
            winnerName:      document.getElementById('winner-name'),
            winnerKills:     document.getElementById('winner-kills'),
            mapVote:         document.getElementById('map-vote'),
            vehicleGrid:     document.getElementById('vehicle-grid'),
            mapGrid:         document.getElementById('map-grid'),
            arenaNote:       document.getElementById('arena-note'),
            themeLabel:      document.getElementById('theme-label'),
            connectionStatus: document.getElementById('connection-status'),
            csText:          document.getElementById('cs-text')
        };

        this.localPlayerId = null;
        this.killMessages = [];
        this.selectedShopVehicle = 'car';
        this.onRespawnCallback = null;
        this.onShopPick = null;         // a chance to fetch that model early
        this._lastCoins = 0;
        this._csTimer = null;
        this._setupShop();
    }

    show() {
        this.els.hud.style.display = 'block';
    }

    hide() {
        this.els.hud.style.display = 'none';
    }

    setUITheme(theme) {
        const root = document.documentElement;
        const { accent, panel } = MAPS[theme] || MAPS.storm;
        root.style.setProperty('--theme-bg', `rgba(${panel}, 0.6)`);
        root.style.setProperty('--theme-accent', accent);
        root.style.setProperty('--theme-border', accent + '66');
    }

    // ---- What the bots think (key B) ----

    showThoughts(list) {
        const box = document.getElementById('bot-thoughts');
        box.hidden = !list;
        if (!list) return;
        const line = (text, cls = '') => { const d = document.createElement('div'); d.className = cls; d.textContent = text; return d; };     // names come from players: text only
        box.replaceChildren(line('WHAT THE BOTS THINK · B to close', 'bt-head'), ...list.flatMap(b => [
            line(`${b.name}: ${b.mode}`, 'bt-name'),
            line(b.target ? `${b.state === 'VISIBLE' ? 'sees' : b.state === 'HIT' ? 'was hit by' : 'remembers'} ${b.target}` : 'looking for someone'),
            line(b.target ? (b.seen < 6 ? `still watching (${b.seen} s)` : `reads ${b.style}, ${b.sure} % sure${b.against === 'Unclear' && b.style !== 'Unclear' ? ' (not enough)' : ''}`) : ''),
            line(`plays ${b.playing}`, 'bt-play'),
            ...(b.learned ? [line(`from ${b.learned.clashes} clashes with people: ${b.learned.style} works best (${b.learned.points > 0 ? '+' : ''}${b.learned.points})`)] : [])]));
    }

    // ---- Health ----

    updateHealth(current, max) {
        const ratio = Math.max(0, Math.min(1, current / max));
        this.els.healthFill.style.width = (ratio * 100) + '%';
        this.els.healthText.textContent = Math.ceil(current);

        // Color transition
        if (ratio > 0.6) {
            this.els.healthFill.style.background = 'linear-gradient(90deg, #2ecc71, #27ae60)';
        } else if (ratio > 0.3) {
            this.els.healthFill.style.background = 'linear-gradient(90deg, #f1c40f, #e67e22)';
        } else {
            this.els.healthFill.style.background = 'linear-gradient(90deg, #e74c3c, #c0392b)';
        }

        // Pulse when critically low (but not dead)
        this.els.healthFill.classList.toggle('critical', ratio <= 0.3 && current > 0);
    }

    setVehicleLabel(type) {
        if (this.els.healthLabel) {
            this.els.healthLabel.textContent = VEHICLES[type].name;
        }
    }

    // ---- Speed ----

    updateSpeed(speed) {
        const kmh = Math.abs(Math.round(speed * 3.6));
        this.els.speedValue.textContent = kmh;
        // Hot needle near top speed
        this.els.speedValue.classList.toggle('boost', kmh > 180);
    }

    // ---- Match Timer ----

    updateMatchTimer(secondsLeft) {
        if (!this.els.matchTimer) return;
        const m = Math.floor(secondsLeft / 60).toString().padStart(2, '0');
        const s = (secondsLeft % 60).toString().padStart(2, '0');
        this.els.matchTimer.textContent = `${m}:${s}`;
    }

    /** The last minute: a red timer, and all coins count double. */
    setFinal(on, news) {
        document.body.classList.toggle('final-minute', on);
        if (on && news) this._note('⏰ FINAL MINUTE<br><small>All coins count double!</small>', '#ff5a3c', true);
    }

    /** MOST WANTED: { name, reward } or null. news: somebody else has the crown now. */
    showWanted(w, me, times, news) {
        const el = document.getElementById('wanted-badge');
        el.hidden = !w;
        if (!w) return;
        el.classList.toggle('me', me);
        el.innerHTML = `👑 <span>${me ? 'YOU ARE WANTED' : this._escapeHtml(w.name)}</span> <b>🪙 ${w.reward * times}</b>`;
        if (!news) return;
        this._note(me ? '👑 YOU ARE MOST WANTED<br><small>Everyone can see you. Stay alive!</small>' : `👑 MOST WANTED<br><small>Wreck ${this._escapeHtml(w.name)} for ${w.reward * times} coins</small>`, '#ffd76a', true);
    }
    showBounty(coins) { this._note(`👑 BOUNTY! <b class="cn-dealt">+${coins} 🪙</b>`, '#ffd76a', true); }

    showThemeLabel(theme) {
        if (!this.els.themeLabel) return;
        this.els.themeLabel.textContent = `${MAPS[theme].icon} ${MAPS[theme].name}`;
        this.els.themeLabel.style.opacity = '1';
        setTimeout(() => { if (this.els.themeLabel) this.els.themeLabel.style.opacity = '0'; }, 4000);
    }

    // ---- Winner Banner ----

    /** @param onVote called with a map id when the player picks one for the next round */
    /** d: GameRoom.getEnding(). me: we are the winner. */
    showWinnerBanner({ winnerName, kills, votes, seconds = 10 }, me, myVote, onVote) {
        if (!this.els.winnerBanner) return;
        document.getElementById('winner-bank').hidden = true;
        this.els.winnerName.textContent = winnerName;
        this.els.winnerKills.textContent = `${kills} ${kills === 1 ? 'KILL' : 'KILLS'}`;
        document.getElementById('winner-drive').textContent = me ? '🏁 Your lap of honour: drive!' : '🔒 Only the winner can drive';
        clearTimeout(this._nextNews);
        document.body.classList.add('round-over'); document.body.classList.toggle('locked', !me);
        const over = performance.now() + seconds * 1000, note = document.getElementById('winner-next');
        const count = () => { const left = Math.ceil((over - performance.now()) / 1000); note.innerHTML = left > 0 ? `NEXT ROUND STARTS IN <b>${left}</b>` : 'NEXT ROUND IS STARTING…'; };
        clearInterval(this._counting); this._counting = setInterval(count, 100); count();
        this.els.mapVote.innerHTML = MAP_IDS.map(id => `<button class="vote-btn" data-map="${id}" title="${MAPS[id].name}" aria-label="${MAPS[id].name}">${MAPS[id].icon}<span> ${MAPS[id].name}</span><b></b></button>`).join('');
        const buttons = this.els.mapVote.querySelectorAll('.vote-btn');
        const mark = (map) => buttons.forEach(b => b.classList.toggle('selected', b.dataset.map === map));
        buttons.forEach(b => { b.onclick = () => { mark(b.dataset.map); this._saveMap(b.dataset.map); onVote(b.dataset.map); }; });
        mark(myVote);
        this.updateVotes(votes);
        this.els.winnerBanner.classList.add('visible');
    }

    /** What was left of our coins has gone into the purse (Purse.js). */
    showBanked(added, total) {
        const el = document.getElementById('winner-bank');
        el.hidden = false; el.textContent = `🪙 +${added} kept · you have ${total}`;
    }

    updateVotes(votes) {
        this.els.mapVote.querySelectorAll('.vote-btn').forEach(b => { b.lastElementChild.textContent = votes?.[b.dataset.map] || ''; });
    }

    hideWinnerBanner() {
        clearInterval(this._counting); document.body.classList.remove('round-over', 'locked');
        this.els.winnerBanner?.classList.remove('visible');
    }

    // ---- Coins ----

    updateCoins(count) {
        if (!this.els.coinCounter) return;
        this.els.coinCounter.textContent = count;
        // Bump the counter whenever coins increase
        if (count > this._lastCoins) {
            const el = this.els.coinCounter;
            el.classList.remove('bump');
            void el.offsetWidth; // force reflow so the animation retriggers
            el.classList.add('bump');
        }
        this._lastCoins = count;
        if (this.els.deathOverlay.classList.contains('visible')) this._fillShop(count);        // paid while in the shop
    }

    // ---- Connection status toast ----

    /**
     * showConnectionStatus — Surface socket connectivity to the player.
     * @param {'connecting'|'ok'|'error'} state
     * @param {string} text
     */
    showConnectionStatus(state, text) {
        const el = this.els.connectionStatus;
        if (!el) return;
        el.classList.remove('ok', 'error');
        if (state === 'ok')    el.classList.add('ok');
        if (state === 'error') el.classList.add('error');
        if (this.els.csText) this.els.csText.textContent = text;
        el.classList.add('visible');

        clearTimeout(this._csTimer);
        if (state === 'ok') {
            // Auto-dismiss the "connected" confirmation shortly after.
            this._csTimer = setTimeout(() => el.classList.remove('visible'), 1400);
        }
    }

    // ---- Leaderboard ----

    updateLeaderboard(entries, localId) {
        this.localPlayerId = localId;
        const list = this.els.leaderboardList;
        list.innerHTML = '';

        const max = Math.min(entries.length, 5);
        for (let i = 0; i < max; i++) {
            const e = entries[i];
            const row = document.createElement('div');
            row.className = 'lb-row';
            if (e.id === localId) row.classList.add('lb-local');

            row.innerHTML =
                '<span class="lb-rank">' + (i + 1) + '.</span>' +
                '<span class="lb-name">' + this._escapeHtml(e.name) + '</span>' +
                '<span class="lb-kills">' + e.kills + '</span>';

            list.appendChild(row);
        }
    }

    // ---- Kill Feed ----

    addKill(killerName, victimName, icon = '💥') {
        this._addFeedMessage(
            '<span class="kf-killer">' + this._escapeHtml(killerName) + '</span>' +
            ' <span class="kf-icon">' + icon + '</span> ' +
            '<span class="kf-victim">' + this._escapeHtml(victimName) + '</span>',
            'kf-kill'
        );
    }

    /** "SIDE HIT −28": what kind of crash it was, damage dealt (gold) and taken (red). */
    showCrash(type, dealt, taken) {
        const part = (n, cls) => (n ? ` <b class="${cls}">−${Math.round(n)}</b>` : '');
        this._note(CRASH_NAMES[type] + part(dealt, 'cn-dealt') + part(taken, 'cn-taken'));
    }

    /** slow: news, longer on screen; a crash doesn't push it away */
    _note(html, color = null, slow = false) {
        const el = this.els.crashNote, now = performance.now();
        const wait = (this._newsUntil ?? 0) - now;
        if (wait > 0) { if (slow) { clearTimeout(this._nextNews); this._nextNews = setTimeout(() => this._note(html, color, true), wait + 10); } return; }
        if (slow) this._newsUntil = now + 1700;
        el.classList.toggle('slow', slow);
        el.innerHTML = html; el.classList.toggle('power', !!color); el.style.setProperty('--power', color);
        el.classList.remove('show'); void el.offsetWidth;       // restart the animation
        el.classList.add('show');
    }

    // ---- Power-ups ----

    /** The one we carry, or null. shown: whether this map has any. */
    setPower(shown, kind) {
        const slot = document.getElementById('power-slot'), power = POWERS[kind];
        slot.hidden = !shown; slot.classList.remove('ready'); void slot.offsetWidth; slot.classList.toggle('ready', !!power);
        slot.style.setProperty('--power', power?.color ?? '#888');
        document.getElementById('power-icon').textContent = power?.icon ?? '🎁';
        document.getElementById('power-name').textContent = power?.name ?? 'DRIVE INTO A CRATE';
    }
    /** Said out loud when we get one: what it does. */
    showPowerGot(kind) { const p = POWERS[kind]; this._note(`${p.icon} ${p.name}<br><small>${p.about}</small>`, p.color); }
    showBlocked() { this._note('🛡️ BLOCKED!', POWERS.shield.color); }

    addSystemMessage(text, type) {
        this._addFeedMessage(
            '<span class="kf-system">' + this._escapeHtml(text) + '</span>',
            type === 'join' ? 'kf-join' : 'kf-leave'
        );
    }

    _addFeedMessage(html, className) {
        const el = document.createElement('div');
        el.className = 'kf-entry ' + (className || '');
        el.innerHTML = html;
        this.els.killFeed.appendChild(el);

        // Trigger animation
        requestAnimationFrame(() => el.classList.add('kf-visible'));

        // Auto-remove after 4s
        setTimeout(() => {
            el.classList.add('kf-fade');
            setTimeout(() => {
                if (el.parentNode) el.parentNode.removeChild(el);
            }, 500);
        }, 4000);

        // Limit visible messages
        const entries = this.els.killFeed.querySelectorAll('.kf-entry');
        if (entries.length > 5) {
            entries[0].parentNode.removeChild(entries[0]);
        }
    }

    // ---- Death Overlay + Shop ----

    _setupShop() {
        this.els.shopGrid.innerHTML = GARAGE.map(id => { const v = VEHICLES[id], s = vehicleStats(id);
            return `<div class="shop-card" data-type="${id}" data-cost="${v.price}">${thumb(id)}<div class="shop-name">${v.name}</div>${bar('SPD', s.speed, 'spd')}${bar('HP', s.health, 'hp')}<div class="shop-price${v.price ? '' : ' free'}">${v.price ? '🪙 ' + v.price : 'FREE'}</div></div>`; }).join('');
        this.els.shopCards = this.els.shopGrid.querySelectorAll('.shop-card');
        // Shop card selection
        this.els.shopCards.forEach(card => {
            card.addEventListener('click', () => {
                if (card.classList.contains('locked')) return;
                this.els.shopCards.forEach(c => c.classList.remove('selected'));
                card.classList.add('selected');
                this.selectedShopVehicle = card.dataset.type;
                this.onShopPick?.(card.dataset.type);
            });
        });

        // Respawn button
        if (this.els.respawnBtn) {
            this.els.respawnBtn.addEventListener('click', () => {
                if (this.onRespawnCallback) {
                    this.onRespawnCallback(this.selectedShopVehicle);
                }
            });
        }
    }

    showDeath(killerName, currentCoins) {
        this.els.deathKiller.textContent = 'Eliminated by ' + killerName;
        this._fillShop(currentCoins);
        this.els.deathOverlay.classList.add('visible');
    }

    /** What we have, and what that can buy. */
    _fillShop(currentCoins) {
        // Update shop coin display
        if (this.els.shopCoinCount) {
            this.els.shopCoinCount.textContent = currentCoins || 0;
        }

        // Update locked/unlocked state based on coins
        const coins = currentCoins || 0;
        this.els.shopCards.forEach(card => {
            const cost = parseInt(card.dataset.cost) || 0;
            card.classList.remove('locked');
            if (cost > coins) {
                card.classList.add('locked');
                card.classList.remove('selected');
            }
        });

        // Auto-select the best affordable car, or keep current selection
        const currentSelected = document.querySelector('.shop-card.selected');
        if (!currentSelected || currentSelected.classList.contains('locked')) {
            // Select the first unlocked card
            const firstUnlocked = document.querySelector('.shop-card:not(.locked)');
            if (firstUnlocked) {
                firstUnlocked.classList.add('selected');
                this.selectedShopVehicle = firstUnlocked.dataset.type;
            }
        }
    }

    hideDeath() {
        this.els.deathOverlay.classList.remove('visible');
    }

    // ---- Menu ----

    showMenu() {
        this.els.menu.style.display = '';
    }

    hideMenu() {
        this.els.menu.style.display = 'none';
    }

    getPlayerName() {
        return this.els.nameInput.value.trim() || 'Player' + Math.floor(Math.random() * 900 + 100);
    }

    /** Thumbnails along the bottom, facts about the chosen one, arrows. */
    buildVehiclePicker() {
        const grid = this.els.vehicleGrid;
        grid.innerHTML = GARAGE.map(id => `<button type="button" class="vehicle-card${id === START_VEHICLE ? '' : ' locked'}" role="option" data-type="${id}" aria-label="${VEHICLES[id].name}${id === START_VEHICLE ? '' : `, costs ${VEHICLES[id].price} coins`}">${thumb(id)}${id === START_VEHICLE ? '' : `<span class="vc-lock">🔒 ${VEHICLES[id].price}</span>`}<span class="vc-name">${VEHICLES[id].name}</span></button>`).join('');
        const cards = grid.querySelectorAll('.vehicle-card'), $ = (id) => document.getElementById(id);
        const choose = (id) => {
            const v = VEHICLES[id], s = vehicleStats(id); this.selectedVehicle = id;
            cards.forEach(c => { const on = c.dataset.type === id; c.classList.toggle('selected', on); c.setAttribute('aria-selected', on);
                if (on) grid.scrollTo({ left: c.offsetLeft - (grid.clientWidth - c.offsetWidth) / 2, behavior: 'smooth' }); });
            $('vi-name').textContent = v.name; $('vi-about').textContent = v.about;
            $('vi-stats').innerHTML = bar('SPEED', s.speed, 'spd') + bar('LAUNCH', s.launch, 'acc') + bar('HEALTH', s.health, 'hp') + bar('RAM', s.ram, 'ram');
            $('vi-price').textContent = id === START_VEHICLE ? '✓ Everyone starts in this one' : `🔒 Buy it for 🪙 ${v.price} after a wreck. You start in the ${VEHICLES[START_VEHICLE].name}.`;
            this.onVehicle?.(id);
        };
        const step = (d) => choose(GARAGE[(GARAGE.indexOf(this.selectedVehicle) + d + GARAGE.length) % GARAGE.length]);
        cards.forEach(c => c.addEventListener('click', () => choose(c.dataset.type)));
        $('prev-vehicle').addEventListener('click', () => step(-1)); $('next-vehicle').addEventListener('click', () => step(1));
        document.addEventListener('keydown', (e) => {
            if (this.els.menu.style.display === 'none' || e.target === this.els.nameInput) return;
            if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
        });
        choose(START_VEHICLE);
        this.els.nameInput.value = recall(NAME_KEY) || '';
    }

    /** Map cards on the start screen. The last choice is remembered. */
    buildMapPicker() {
        const cards = [['', '🎲', 'ANY'], ...MAP_IDS.map(id => [id, MAPS[id].icon, MAPS[id].name])];
        this.els.mapGrid.innerHTML = cards.map(([id, icon, name]) => `<button type="button" class="map-card" data-map="${id}"><span class="mc-icon">${icon}</span><span class="mc-name">${name}</span></button>`).join('');
        const all = this.els.mapGrid.querySelectorAll('.map-card');
        const choose = (id) => {
            this.selectedMap = validMap(id);
            all.forEach(c => { const on = c.dataset.map === (this.selectedMap || ''); c.classList.toggle('selected', on); c.setAttribute('aria-pressed', on); });
            if (this.onMap) this.onMap(this.selectedMap); else this.setUITheme(this.selectedMap || 'city');
        };
        all.forEach(c => c.addEventListener('click', () => { choose(c.dataset.map); this._saveMap(c.dataset.map); }));
        choose(recall(MAP_KEY));
    }
    _saveMap(id) { remember(MAP_KEY, id); }

    /** Tell people that a game is on: they join it, and their pick is a vote. */
    showArena({ players, theme, learning }) {
        const note = learning ? 'The bots learn from how people drive here. No names are saved.' : '';
        this.els.arenaNote.textContent = !players || !MAPS[theme] ? note : `${players} playing in ${MAPS[theme].name} now — your pick is a vote for the next round. ${note}`;
    }

    /** The installed app is fetching a newer game, or needs a new APK (see App.js). `must`: no playing before that. */
    showUpdate({ state, part = 0, must, retry, apk }) {
        const play = this.els.playBtn, note = this.els.arenaNote, percent = `${Math.floor(part * 100)}%`;
        const failed = state === 'failed';
        if (failed && !must) { note.textContent = ''; return; }        // the old copy still plays; the next start tries again
        note.textContent = { loading: must ? 'Getting the new version. This happens by itself.' : `Getting the new version: ${percent}`,
            later: 'New version ready. It starts the next time you open the app.', failed: 'The update did not work. Is the internet on?', apk: 'There is a new version of the app.' }[state];
        if (apk) { const b = document.createElement('button'); b.type = 'button'; b.className = 'get-apk'; b.textContent = '⬇ Download the new app'; b.addEventListener('click', apk); note.append(b); }
        this._outdated = must;
        if (!must) return;
        play.disabled = !failed; play.classList.add('updating'); play.style.setProperty('--part', state === 'loading' ? percent : '0%');
        play.textContent = state === 'loading' ? `UPDATING ${percent}` : failed ? 'TRY AGAIN' : 'UPDATE NEEDED';
        play.onclick = failed ? () => { play.onclick = null; retry(); } : null;
    }

    setupMenuHandlers(onPlay) {
        let started = false;
        const play = () => {
            if (started || this._outdated) return;
            started = true; remember(NAME_KEY, this.els.nameInput.value.trim());
            onPlay(this.getPlayerName(), START_VEHICLE, this.selectedMap);
        };
        this.els.playBtn.addEventListener('click', play);
        this.els.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') play(); });
    }

    // ---- Utility ----

    _escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}
