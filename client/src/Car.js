// ============================================================================
// Car.js — 3D vehicle model + client-side physics
// ============================================================================
import * as THREE from 'three';

// Vehicle configs — physics values tuned for 3D space (arena 300×300)
export const VEHICLE_CONFIGS = {
    car: {
        maxSpeed: 80, accel: 70, brakeDecel: 85, drag: 0.97,
        turnSpeed: 2.8, maxHealth: 80,
        bodyW: 1.8, bodyH: 0.6, bodyL: 4,
        cabinW: 1.5, cabinH: 0.45, cabinL: 1.8, cabinOffZ: -0.3
    },
    pickup: {
        maxSpeed: 65, accel: 55, brakeDecel: 75, drag: 0.965,
        turnSpeed: 2.4, maxHealth: 120,
        bodyW: 2.0, bodyH: 0.7, bodyL: 4.5,
        cabinW: 1.7, cabinH: 0.5, cabinL: 1.8, cabinOffZ: 0.2
    },
    van: {
        maxSpeed: 50, accel: 42, brakeDecel: 60, drag: 0.96,
        turnSpeed: 1.9, maxHealth: 180,
        bodyW: 2.3, bodyH: 1.0, bodyL: 5.0,
        cabinW: 2.1, cabinH: 0.65, cabinL: 2.2, cabinOffZ: -0.2
    },
    tank: {
        maxSpeed: 38, accel: 32, brakeDecel: 45, drag: 0.955,
        turnSpeed: 1.4, maxHealth: 280,
        bodyW: 2.8, bodyH: 0.85, bodyL: 5.5,
        cabinW: 2.0, cabinH: 0.5, cabinL: 2.5, cabinOffZ: -0.5
    }
};

// Color palette matching server
const COLOR_PALETTE = [
    0xe74c3c, 0x3498db, 0x2ecc71, 0xf39c12, 0x9b59b6,
    0xe67e22, 0x1abc9c, 0xfd79a8, 0x00cec9, 0x6c5ce7
];

const COLOR_HEX_MAP = {
    '#e74c3c': 0, '#3498db': 1, '#2ecc71': 2, '#f39c12': 3, '#9b59b6': 4,
    '#e67e22': 5, '#1abc9c': 6, '#fd79a8': 7, '#00cec9': 8, '#6c5ce7': 9
};

export function colorHexToIndex(hex) {
    return COLOR_HEX_MAP[hex] !== undefined ? COLOR_HEX_MAP[hex] : 0;
}

export function getColor(index) {
    return COLOR_PALETTE[index % COLOR_PALETTE.length];
}

// ============================================================================
// Shared GPU resources — created once and reused by every vehicle.
// Generating the rust canvas texture is expensive (~2,500 draws) and used to
// run twice per car on every spawn; caching it (and sharing the constant
// materials) removes almost all per-spawn cost and cuts GPU state churn.
// ============================================================================

const _rustTexCache = new Map(); // base color (hex string/number) -> CanvasTexture

function _makeRustTexture(baseColorHex) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = baseColorHex;
    ctx.fillRect(0, 0, 256, 256);

    // Rust spots
    for (let i = 0; i < 2500; i++) {
        const x = Math.random() * 256;
        const y = Math.random() * 256;
        const size = Math.random() * 12 + 2;
        const r = 80 + Math.random() * 60;
        const g = 30 + Math.random() * 30;
        const b = 10 + Math.random() * 20;
        const a = Math.random() * 0.8;
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a})`;
        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fill();
    }

    // Dirt smudges
    for (let i = 0; i < 30; i++) {
        const x = Math.random() * 256;
        const y = Math.random() * 256;
        const w = Math.random() * 100 + 50;
        const h = Math.random() * 100 + 50;
        const grad = ctx.createRadialGradient(x, y, 0, x, y, w / 2);
        grad.addColorStop(0, `rgba(20, 15, 10, 0.6)`);
        grad.addColorStop(1, `rgba(20, 15, 10, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(x - w / 2, y - h / 2, w, h);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    return texture;
}

function _getRustTexture(baseColorHex) {
    let t = _rustTexCache.get(baseColorHex);
    if (!t) { t = _makeRustTexture(baseColorHex); _rustTexCache.set(baseColorHex, t); }
    return t;
}

// Mark a material as shared so Car.destroy() never disposes it (doing so would
// break every other car using it).
function _shared(mat) { mat.userData.shared = true; return mat; }

// Constant, color-independent materials — one instance for the whole game.
let _sharedMats = null;
function _getSharedMaterials() {
    if (_sharedMats) return _sharedMats;
    _sharedMats = {
        dark:      _shared(new THREE.MeshStandardMaterial({ map: _getRustTexture('#333333'), metalness: 0.6, roughness: 0.9 })),
        glass:     _shared(new THREE.MeshStandardMaterial({ color: 0x88ccff, transparent: true, opacity: 0.45, metalness: 0.9, roughness: 0.1 })),
        wheel:     _shared(new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.95 })),
        headlight: _shared(new THREE.MeshStandardMaterial({ color: 0xffffcc, emissive: 0xffffaa, emissiveIntensity: 0.9 })),
        taillight: _shared(new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 0.6 })),
        exhaust:   _shared(new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.8 })),
        plow:      _shared(new THREE.MeshStandardMaterial({ color: 0x444444, metalness: 0.8, roughness: 0.2 })),
        barrel:    _shared(new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.7 })),
        // Vintage chrome trim (bumpers, grille, headlight bezels, hubcaps)
        chrome:    _shared(new THREE.MeshStandardMaterial({ color: 0xe2e5ee, metalness: 1.0, roughness: 0.18 })),
        // Cream whitewall tyre sidewalls
        whitewall: _shared(new THREE.MeshStandardMaterial({ color: 0xefe8d6, roughness: 0.55 }))
    };
    return _sharedMats;
}

// ---- Painted-body texture: shows the vehicle's actual colour with a soft
//      metallic sheen and light weathering (vintage patina, not heavy rust). ----
const _paintTexCache = new Map();
function _makePaintTexture(colorNum) {
    const hex = '#' + ((colorNum >>> 0) & 0xffffff).toString(16).padStart(6, '0');
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d');

    // Base coat — the real car colour.
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, 256, 256);

    // Vertical shading: lit at the top, shadowed at the bottom (curved-panel look).
    let grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.20)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.02)');
    grad.addColorStop(0.7, 'rgba(0,0,0,0.06)');
    grad.addColorStop(1.0, 'rgba(0,0,0,0.38)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Horizontal reflection sheen band.
    grad = ctx.createLinearGradient(0, 92, 0, 150);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.10)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 92, 256, 58);

    // Faint scratches for age.
    for (let i = 0; i < 40; i++) {
        ctx.strokeStyle = `rgba(0,0,0,${0.03 + Math.random() * 0.05})`;
        ctx.lineWidth = 0.5 + Math.random();
        const x = Math.random() * 256, y = Math.random() * 256, len = 5 + Math.random() * 22;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + len * (Math.random() - 0.5), y + len * (Math.random() - 0.5));
        ctx.stroke();
    }

    // A little rust freckling + grime near the lower edge (patina).
    for (let i = 0; i < 55; i++) {
        const y = 180 + Math.random() * 76;
        ctx.fillStyle = `rgba(${90 + Math.random() * 40 | 0},${45 + Math.random() * 20 | 0},${20 + Math.random() * 15 | 0},${Math.random() * 0.35})`;
        ctx.beginPath();
        ctx.arc(Math.random() * 256, y, 1 + Math.random() * 2.5, 0, Math.PI * 2);
        ctx.fill();
    }
    grad = ctx.createLinearGradient(0, 212, 0, 256);
    grad.addColorStop(0, 'rgba(28,20,12,0)');
    grad.addColorStop(1, 'rgba(28,20,12,0.42)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 212, 256, 44);

    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
}
function _getPaintTexture(colorNum) {
    let t = _paintTexCache.get(colorNum);
    if (!t) { t = _makePaintTexture(colorNum); _paintTexCache.set(colorNum, t); }
    return t;
}

// Body material per colour (glossy paint sharing that colour's cached texture).
const _bodyMatCache = new Map();
function _getBodyMaterial(colorHex) {
    let m = _bodyMatCache.get(colorHex);
    if (!m) {
        m = _shared(new THREE.MeshStandardMaterial({ map: _getPaintTexture(colorHex), metalness: 0.45, roughness: 0.5 }));
        _bodyMatCache.set(colorHex, m);
    }
    return m;
}


export class Car {
    /**
     * @param {THREE.Scene} scene
     * @param {number} x - 3D x position
     * @param {number} z - 3D z position
     * @param {string} type - 'car'|'pickup'|'van'|'tank'
     * @param {number} colorIndex - index into COLOR_PALETTE
     * @param {boolean} isLocal - true for the player's own car
     */
    constructor(scene, x, z, type, colorIndex, isLocal) {
        this.scene = scene;
        this.type = type;
        this.isLocal = isLocal;
        this.id = null;

        const cfg = VEHICLE_CONFIGS[type] || VEHICLE_CONFIGS.car;
        this.cfg = cfg;

        // Physics state
        this.speed = 0;
        this.angle = 0; // rotation.y in radians
        this.bounce = { x: 0, z: 0 };
        this.driftVelX = 0; // lateral slip velocity
        this.driftVelZ = 0;
        this.isDrifting = false;

        this.health = cfg.maxHealth;
        this.maxHealth = cfg.maxHealth;

        // Interpolation targets (remote players)
        this.targetX = x;
        this.targetZ = z;
        this.targetAngle = 0;

        // Snapshot buffer for time-based interpolation (remote players).
        // Each entry: { t, x, z, angle }. We render ~100ms in the past so
        // uneven packet arrival doesn't cause visible stutter/teleporting.
        this.buffer = [];

        // Build 3D model
        const color = getColor(colorIndex);
        this.group = this._buildModel(type, color, cfg);
        this.group.position.set(x, 0, z);
        scene.add(this.group);

        // Camera goal (child of car, used for smooth camera follow)
        if (isLocal) {
            this.cameraGoal = new THREE.Object3D();
            this.cameraGoal.position.set(0, 6, -12); // behind and above
            this.group.add(this.cameraGoal);

            this.cameraLookTarget = new THREE.Object3D();
            this.cameraLookTarget.position.set(0, 1.5, 8); // ahead of car
            this.group.add(this.cameraLookTarget);
        }

        // Name tag sprite
        this.nameSprite = null;
    }

    // ========================================================================
    // 3D Model Builder
    // ========================================================================

    _buildModel(type, color, cfg) {
        const group = new THREE.Group();
        this.chassis = new THREE.Group();
        group.add(this.chassis);

        // Shared/cached materials (see module-level helpers above).
        const shared       = _getSharedMaterials();
        const bodyMat      = _getBodyMaterial(color);
        const darkMat      = shared.dark;
        const glassMat     = shared.glass;
        const wheelMat     = shared.wheel;
        const headlightMat = shared.headlight;
        const taillightMat = shared.taillight;

        // ============================================================
        // 1. Vintage Body Silhouette (rounded fenders, domed roof)
        // ============================================================
        // Rounder bevel than the old modern wedge for a soft, classic edge.
        const extrudeSettings = { depth: cfg.bodyW, bevelEnabled: true, bevelSegments: 3, steps: 1, bevelSize: 0.09, bevelThickness: 0.09 };
        const bodyShape = new THREE.Shape();
        const L = cfg.bodyL, H = cfg.bodyH, CH = cfg.cabinH, CL = cfg.cabinL, CO = cfg.cabinOffZ;

        if (type === 'tank') {
            // Riveted armour box with a slightly domed top — old-school tank.
            bodyShape.moveTo(-L/2, 0);
            bodyShape.lineTo(L/2 - 0.5, 0);
            bodyShape.lineTo(L/2, H * 0.55);
            bodyShape.quadraticCurveTo(L/2, H, L/2 - 0.5, H);
            bodyShape.lineTo(-L/2 + 0.5, H);
            bodyShape.quadraticCurveTo(-L/2, H, -L/2, H * 0.55);
            bodyShape.lineTo(-L/2, 0);
        } else if (type === 'van') {
            // Classic panel van / omnibus: rounded snub nose, tall roof.
            bodyShape.moveTo(-L/2, 0);
            bodyShape.lineTo(L/2 - 0.3, 0);
            bodyShape.quadraticCurveTo(L/2, 0, L/2, H * 0.5);          // rounded lower nose
            bodyShape.quadraticCurveTo(L/2, H + CH, L/2 - 0.7, H + CH); // domed windshield/roof front
            bodyShape.lineTo(-L/2 + 0.3, H + CH);                       // long flat roof
            bodyShape.quadraticCurveTo(-L/2, H + CH, -L/2, H + CH - 0.5);
            bodyShape.lineTo(-L/2, 0);
        } else {
            // Classic car / pickup: rounded nose, long domed hood, upright
            // windshield, domed roof, rounded boat-tail rear.
            bodyShape.moveTo(-L/2, 0);
            bodyShape.lineTo(L/2 - 0.35, 0);                       // front bottom
            bodyShape.quadraticCurveTo(L/2 + 0.05, H * 0.45, L/2 - 0.15, H * 0.9); // rounded grille nose
            bodyShape.quadraticCurveTo(CO + CL/2 + 0.7, H * 1.05, CO + CL/2, H);   // long domed hood
            bodyShape.lineTo(CO + CL/2 - 0.35, H + CH * 1.15);     // upright windshield
            bodyShape.quadraticCurveTo(CO, H + CH * 1.35, CO - CL/2 + 0.25, H + CH * 1.05); // domed roof
            if (type === 'pickup') {
                bodyShape.lineTo(CO - CL/2 + 0.1, H * 0.7);        // rear cab wall
                bodyShape.lineTo(-L/2, H * 0.62);                  // flat bed
            } else {
                bodyShape.quadraticCurveTo(-L/2 + 0.5, H * 1.0, -L/2 + 0.25, H * 0.85); // rounded rear window
            }
            bodyShape.quadraticCurveTo(-L/2 - 0.05, H * 0.5, -L/2, 0); // rounded trunk to bottom
        }

        const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, extrudeSettings);
        // Center the extrusion
        bodyGeo.translate(0, 0, -cfg.bodyW / 2);
        
        const body = new THREE.Mesh(bodyGeo, bodyMat);
        // Rotate so it lies along Z axis properly. Extrusion puts 'x' and 'y' of shape into X and Y of mesh. Depth is Z.
        // Wait, Shape X maps to 3D X, Shape Y maps to 3D Y, Extrude depth is along Z.
        // If we want bodyL to be Z-axis, we must rotate the mesh!
        body.rotation.y = -Math.PI / 2;
        body.position.y = 0.5; // ground clearance
        body.castShadow = true;
        this.chassis.add(body);

        const chrome = shared.chrome;
        const frontZ = L / 2;
        const rearZ  = -L / 2;

        // ---- Vintage vertical grille (chrome surround + dark bars) ----
        if (type !== 'tank') {
            const grilleH = H * 0.6, grilleW = cfg.bodyW * 0.5;
            const surround = new THREE.Mesh(
                new THREE.BoxGeometry(grilleW + 0.14, grilleH + 0.14, 0.1), chrome);
            surround.position.set(0, 0.5 + H * 0.5, frontZ + 0.02);
            this.chassis.add(surround);
            // vertical chrome bars
            const barCount = 5;
            for (let b = 0; b < barCount; b++) {
                const bar = new THREE.Mesh(
                    new THREE.BoxGeometry(0.05, grilleH, 0.06), chrome);
                bar.position.set((-0.5 + b / (barCount - 1)) * grilleW, 0.5 + H * 0.5, frontZ + 0.08);
                this.chassis.add(bar);
            }
        }

        // ---- Chrome bumpers (front & rear) ----
        [frontZ + 0.18, rearZ - 0.18].forEach(bz => {
            const bumper = new THREE.Mesh(
                new THREE.CylinderGeometry(0.09, 0.09, cfg.bodyW + 0.5, 10), chrome);
            bumper.rotation.z = Math.PI / 2;
            bumper.position.set(0, 0.5 + H * 0.18, bz);
            bumper.castShadow = false;
            this.chassis.add(bumper);
        });

        // ---- Running boards along each side ----
        [-1, 1].forEach(side => {
            const board = new THREE.Mesh(
                new THREE.BoxGeometry(0.22, 0.06, L * 0.5), darkMat);
            board.position.set(side * (cfg.bodyW / 2 + 0.06), 0.5 + 0.02, 0);
            this.chassis.add(board);
        });

        // ---- Doors + chrome side trim (non-tank) ----
        if (type !== 'tank') {
            const beltY = 0.5 + H * 0.72;
            [-1, 1].forEach(side => {
                const sx = side * (cfg.bodyW / 2 + 0.015);
                // Chrome belt-line trim down the flank
                const belt = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.07, L * 0.66), chrome);
                belt.position.set(sx, beltY, 0);
                this.chassis.add(belt);
                // Door seams (recessed dark lines at the door edges)
                [CO + CL * 0.42, CO - CL * 0.5].forEach(sz => {
                    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.045, H * 0.72, 0.035), darkMat);
                    seam.position.set(sx, 0.5 + H * 0.42, sz);
                    this.chassis.add(seam);
                });
                // Chrome door handle
                const handle = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 0.24), chrome);
                handle.position.set(sx, beltY - 0.14, CO - CL * 0.02);
                this.chassis.add(handle);
            });
        }

        // Windows — a proper glasshouse: windshield, side windows, rear window
        if (type !== 'tank') {
            const cabinMidY = 0.5 + H + CH * 0.55;

            // Windshield (angled)
            const windshield = new THREE.Mesh(new THREE.PlaneGeometry(cfg.bodyW - 0.18, CH * 0.85), glassMat);
            windshield.position.set(0, cabinMidY, CO + CL / 2 - 0.3);
            windshield.rotation.x = -Math.PI / 4;
            this.chassis.add(windshield);

            // Side windows (one per side), split by a slim dark B-pillar
            const sideWinLen = (type === 'pickup' ? CL * 0.55 : CL * 0.82);
            [-1, 1].forEach(side => {
                const glass = new THREE.Mesh(new THREE.PlaneGeometry(sideWinLen, CH * 0.7), glassMat);
                glass.position.set(side * (cfg.bodyW / 2 - 0.02), cabinMidY, CO + (type === 'pickup' ? 0.2 : 0));
                glass.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
                this.chassis.add(glass);

                const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.05, CH * 0.75, 0.06), darkMat);
                pillar.position.set(side * (cfg.bodyW / 2 - 0.01), cabinMidY, CO + (type === 'pickup' ? 0.2 : 0));
                this.chassis.add(pillar);
            });

            // Rear window (sedans/vans only — pickups have a cab back panel)
            if (type !== 'pickup') {
                const rearWin = new THREE.Mesh(new THREE.PlaneGeometry(cfg.bodyW - 0.22, CH * 0.7), glassMat);
                rearWin.position.set(0, cabinMidY, CO - CL / 2 + 0.28);
                rearWin.rotation.x = Math.PI / 4;
                this.chassis.add(rearWin);
            }
        }

        // Turret for tank
        if (type === 'tank') {
            const turretGeo = new THREE.CylinderGeometry(0.8, 0.9, 0.5, 8);
            const turret = new THREE.Mesh(turretGeo, darkMat);
            turret.position.set(0, 0.5 + cfg.bodyH + 0.25, -0.3);
            turret.castShadow = false;
            this.chassis.add(turret);

            const barrelGeo = new THREE.CylinderGeometry(0.12, 0.12, 2.5, 8);
            const barrel = new THREE.Mesh(barrelGeo, shared.barrel);
            barrel.rotation.x = Math.PI / 2;
            barrel.position.set(0, 0.5 + cfg.bodyH + 0.25, 1.6);
            barrel.castShadow = false;
            this.chassis.add(barrel);
        }

        // ============================================================
        // 2. Wheel Suspensions and Steering Pivots
        // ============================================================
        // Tall, narrow vintage tyres
        const wheelR = type === 'tank' ? 0.55 : 0.52;
        const wheelW = type === 'tank' ? 0.42 : 0.30;
        const wheelGeo = new THREE.CylinderGeometry(wheelR, wheelR, wheelW, 16);

        const wheelOffX = cfg.bodyW / 2 + wheelW / 2 + 0.05;
        const wheelZ1 = cfg.bodyL * 0.35;
        const wheelZ2 = -cfg.bodyL * 0.35;

        // Visual Axles
        const axleGeo = new THREE.CylinderGeometry(0.08, 0.08, cfg.bodyW + 0.4, 6);
        [wheelZ1, wheelZ2].forEach(wz => {
            const axle = new THREE.Mesh(axleGeo, darkMat);
            axle.position.set(0, wheelR, wz);
            axle.rotation.z = Math.PI / 2;
            this.chassis.add(axle); // axles stay with chassis
        });

        // Shared per-wheel trim geometries (whitewall ring + chrome hubcap + fender)
        const whitewallGeo = new THREE.TorusGeometry(wheelR * 0.66, 0.06, 8, 20);
        const hubcapGeo     = new THREE.SphereGeometry(wheelR * 0.34, 12, 8);
        const fenderGeo     = new THREE.TorusGeometry(wheelR + 0.16, 0.15, 8, 14, Math.PI);

        // Wheel meshes
        this.wheels = [];
        this.frontWheels = [];
        this.rearWheels = [];
        const spokeMat = type === 'tank' ? darkMat : chrome;

        [
            [-wheelOffX, wheelR, wheelZ1, true],
            [wheelOffX, wheelR, wheelZ1, true],
            [-wheelOffX, wheelR, wheelZ2, false],
            [wheelOffX, wheelR, wheelZ2, false]
        ].forEach(([wx, wy, wz, isFront]) => {
            const pivot = new THREE.Group();
            pivot.position.set(wx, wy, wz);
            const outer = wx < 0 ? -1 : 1;

            const wheel = new THREE.Mesh(wheelGeo, wheelMat);
            wheel.rotation.z = Math.PI / 2;
            wheel.castShadow = true;
            pivot.add(wheel);

            // Cream whitewall on the outer sidewall
            if (type !== 'tank') {
                const ww = new THREE.Mesh(whitewallGeo, shared.whitewall);
                ww.rotation.y = Math.PI / 2;
                ww.position.x = outer * (wheelW / 2 + 0.01);
                pivot.add(ww);
            }

            // Chrome hubcap dome
            const hub = new THREE.Mesh(hubcapGeo, spokeMat);
            hub.scale.x = 0.5;
            hub.position.x = outer * (wheelW / 2 + 0.03);
            pivot.add(hub);

            group.add(pivot); // Pivots stay in root group so they don't lean with chassis

            // Rounded fender arch over the wheel (body colour, part of the shell)
            const fender = new THREE.Mesh(fenderGeo, bodyMat);
            fender.rotation.y = Math.PI / 2;
            fender.position.set(wx, wheelR, wz);
            fender.castShadow = true;
            this.chassis.add(fender);

            this.wheels.push(wheel);
            if (isFront) {
                this.frontWheels.push(pivot);
            } else {
                this.rearWheels.push(pivot);
            }
        });

        // ============================================================
        // 3. Advanced Lighting (Headlights & Underglow)
        // ============================================================
        // Big round vintage headlamps with chrome bezels, mounted on the fenders
        const hlGeo    = new THREE.SphereGeometry(0.2, 12, 10);
        const bezelGeo = new THREE.TorusGeometry(0.22, 0.055, 8, 16);
        [-cfg.bodyW * 0.5, cfg.bodyW * 0.5].forEach(hx => {
            const hl = new THREE.Mesh(hlGeo, headlightMat);
            hl.position.set(hx, 0.5 + H * 0.62, frontZ - 0.05);
            this.chassis.add(hl);

            const bezel = new THREE.Mesh(bezelGeo, chrome);
            bezel.position.set(hx, 0.5 + H * 0.62, frontZ);
            this.chassis.add(bezel);

            // True SpotLight — warm vintage glow
            const spot = new THREE.SpotLight(0xffeecc, 2.0, 50, Math.PI / 5, 0.5, 1);
            spot.position.copy(hl.position);

            const target = new THREE.Object3D();
            target.position.set(hx, 0.5, frontZ + 20);
            this.chassis.add(target);
            spot.target = target;

            // Shadows from multiple spotlights are incredibly expensive on mobile. Disabled.
            if (this.isLocal) {
                spot.castShadow = false;
            }
            this.chassis.add(spot);
        });

        // Round taillights
        const tlGeo = new THREE.SphereGeometry(0.1, 8, 8);
        [-cfg.bodyW * 0.38, cfg.bodyW * 0.38].forEach(tx => {
            const tl = new THREE.Mesh(tlGeo, taillightMat);
            tl.position.set(tx, 0.5 + H * 0.45, rearZ);
            this.chassis.add(tl);
        });

        // Subtle warm underglow (keeps the car readable at distance; no neon)
        const underglow = new THREE.PointLight(color, 1.0, 7);
        underglow.position.set(0, 0.3, 0);
        this.chassis.add(underglow);

        // ============================================================
        // 4. Attachments & Exhaust
        // ============================================================
        this.exhaustPipes = [];
        const exCount = type === 'tank' ? 1 : 2;
        const exPositions = exCount === 1 ? [0] : [-cfg.bodyW * 0.32, cfg.bodyW * 0.32];
        exPositions.forEach(ex => {
            // Low horizontal chrome tailpipes poking out the back — classic.
            const pipeGeo = new THREE.CylinderGeometry(0.07, 0.08, 0.7, 8);
            const pipe = new THREE.Mesh(pipeGeo, chrome);
            pipe.rotation.x = Math.PI / 2;
            pipe.position.set(ex, 0.5 + 0.1, rearZ - 0.3);
            pipe.castShadow = false;
            this.chassis.add(pipe);
            this.exhaustPipes.push(pipe);
        });

        // Chrome bull-bar / ram
        const plowMat = shared.chrome;
        const plowGeo = new THREE.CylinderGeometry(0.8, 0.8, cfg.bodyW + 0.4, 3);
        const plow = new THREE.Mesh(plowGeo, plowMat);
        plow.rotation.z = Math.PI / 2;
        plow.rotation.x = Math.PI / 5;
        plow.position.set(0, 0.35, frontZ + 0.6);
        plow.castShadow = false;
        this.chassis.add(plow);

        const spikeLen = 1.4;
        const spikeGeo = new THREE.ConeGeometry(0.12, spikeLen, 6);
        for (let s = 0; s < 3; s++) {
            const spike = new THREE.Mesh(spikeGeo, darkMat);
            spike.rotation.x = Math.PI / 2;
            spike.position.set(-cfg.bodyW * 0.4 + s * (cfg.bodyW * 0.4), 0.35, frontZ + 0.6 + spikeLen / 2);
            spike.castShadow = true;
            this.chassis.add(spike);
        }

        return group;
    }

    // ========================================================================
    // Name Tag
    // ========================================================================

    setNameTag(name) {
        if (this.nameSprite) {
            this.group.remove(this.nameSprite);
            this.nameSprite.material.map.dispose();
            this.nameSprite.material.dispose();
        }

        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.fillRect(8, 8, 240, 48);

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 28px system-ui, "Segoe UI", Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(name, 128, 32);

        const texture = new THREE.CanvasTexture(canvas);
        const mat = new THREE.SpriteMaterial({ map: texture, transparent: true });
        this.nameSprite = new THREE.Sprite(mat);
        this.nameSprite.scale.set(4, 1, 1);
        this.nameSprite.position.set(0, this.cfg.bodyH + (this.type === 'tank' ? 3.2 : 2.5), 0);
        this.group.add(this.nameSprite);
    }

    // ========================================================================
    // Physics (local car only)
    // ========================================================================

    updatePhysics(input, delta) {
        const cfg = this.cfg;
        const dt = Math.min(delta, 0.05); // cap at 50ms

        const drifting = !!input.drift;
        this.isDrifting = drifting;

        // ---- Smooth steering input (interpolated, not instant snap) ----
        const targetSteer = input.left ? 1 : input.right ? -1 : 0;
        const steerRate = 8; // how fast steering responds (higher = snappier)
        const currentSteer = this._smoothSteer || 0;
        this._smoothSteer = currentSteer + (targetSteer - currentSteer) * Math.min(1, steerRate * dt);

        // ---- Acceleration with a punchy feel ----
        // Use a stronger initial kick that tapers as speed builds (like a real engine)
        const speedRatio = Math.abs(this.speed) / cfg.maxSpeed;
        const accelMultiplier = 1.0 + (1 - speedRatio) * 0.6; // extra torque at low speed

        if (input.forward) {
            this.speed += cfg.accel * accelMultiplier * dt;
        } else if (input.backward) {
            // Braking is instant; reversing is slower
            if (this.speed > 0.5) {
                this.speed -= cfg.brakeDecel * dt; // braking
            } else {
                this.speed -= cfg.accel * 0.5 * dt; // reversing
            }
        }

        // ---- Drag — drifting keeps momentum, coasting slows smoothly ----
        const activeDrag = drifting ? Math.pow(0.998, dt * 60) : Math.pow(cfg.drag, dt * 60);
        this.speed *= activeDrag;

        // Clamp speed
        this.speed = Math.max(-cfg.maxSpeed * 0.35, Math.min(cfg.maxSpeed, this.speed));

        // Kill tiny speed at standstill
        if (!input.forward && !input.backward && Math.abs(this.speed) < 0.5 && !drifting) {
            this.speed = 0;
        }

        // ---- Turning: full response at low speed, reduced at high speed ----
        // This prevents the car from overpivoting at top speed (more realistic)
        let steerInput = 0;
        if (Math.abs(this.speed) > 0.5) {
            const turnDir = this.speed > 0 ? 1 : -1;
            // Turn ramp: full turning starts at speed 5 (was 15), reduces above maxSpeed*0.6
            const absSpeed = Math.abs(this.speed);
            const lowFactor  = Math.min(1, absSpeed / 5);                          // ramps up quickly
            const highReduce = Math.max(0.45, 1 - (absSpeed / cfg.maxSpeed) * 0.5); // reduces at top speed
            const driftBoost = drifting ? 1.6 : 1.0;
            const turnAmount = cfg.turnSpeed * driftBoost * turnDir * lowFactor * highReduce * dt;

            this.angle += this._smoothSteer * turnAmount;
            steerInput = this._smoothSteer; // pass smooth value for visuals
        }

        // ---- Drift physics ----
        if (drifting && Math.abs(this.speed) > 8) {
            const fwdX = Math.sin(this.angle);
            const fwdZ = Math.cos(this.angle);
            const velX = fwdX * this.speed + this.driftVelX;
            const velZ = fwdZ * this.speed + this.driftVelZ;
            const forwardComp = velX * fwdX + velZ * fwdZ;
            const latX = velX - fwdX * forwardComp;
            const latZ = velZ - fwdZ * forwardComp;
            this.driftVelX = this.driftVelX * 0.85 + latX * 0.5;
            this.driftVelZ = this.driftVelZ * 0.85 + latZ * 0.5;
            this.speed = forwardComp * 0.98;
        } else {
            this.driftVelX *= Math.pow(0.01, dt);
            this.driftVelZ *= Math.pow(0.01, dt);
        }

        // ---- Position update ----
        this.group.position.x += (Math.sin(this.angle) * this.speed + this.driftVelX) * dt;
        this.group.position.z += (Math.cos(this.angle) * this.speed + this.driftVelZ) * dt;
        this.group.rotation.y = this.angle;

        // Apply bounce from collisions
        if (Math.abs(this.bounce.x) > 0.1 || Math.abs(this.bounce.z) > 0.1) {
            this.group.position.x += this.bounce.x * dt;
            this.group.position.z += this.bounce.z * dt;
            this.bounce.x *= Math.pow(0.005, dt);
            this.bounce.z *= Math.pow(0.005, dt);
        }

        this._animateCarVisuals(this.speed, steerInput, input.forward, input.backward, dt, drifting);
    }

    // ========================================================================
    // Interpolation (remote cars)
    // ========================================================================

    /** pushSnapshot — Record a server position update into the interp buffer. */
    pushSnapshot(x, z, angle) {
        const now = performance.now();
        this.buffer.push({ t: now, x, z, angle });
        // Prune anything older than 1s — we never interpolate that far back.
        const cutoff = now - 1000;
        while (this.buffer.length > 2 && this.buffer[0].t < cutoff) {
            this.buffer.shift();
        }
        // Keep compat fields for any legacy readers.
        this.targetX = x; this.targetZ = z; this.targetAngle = angle;
    }

    /** resetTo — Snap to a position and clear the buffer (spawn/teleport). */
    resetTo(x, z, angle = 0) {
        this.group.position.x = x;
        this.group.position.z = z;
        this.group.rotation.y = angle;
        this.targetX = x; this.targetZ = z; this.targetAngle = angle;
        this.buffer = [{ t: performance.now(), x, z, angle }];
    }

    /**
     * interpolateBuffered — Place the car where it was `delayMs` ago by
     * interpolating between the two bracketing snapshots. Smooth even when
     * packets arrive unevenly. Only touches x/z and yaw; y is owned by the
     * ramp/air-physics in the game loop.
     */
    interpolateBuffered(delayMs = 100) {
        const buf = this.buffer;
        if (buf.length === 0) return;

        const renderT = performance.now() - delayMs;

        // Older than everything we have (or single sample) → use the oldest.
        if (buf.length === 1 || renderT <= buf[0].t) {
            this._applySnap(buf[0].x, buf[0].z, buf[0].angle);
            this._animateCarVisuals(0, 0, false, false, 0.016);
            return;
        }

        // Find the pair bracketing renderT.
        let i = -1;
        for (let k = 0; k < buf.length - 1; k++) {
            if (buf[k].t <= renderT && renderT <= buf[k + 1].t) { i = k; break; }
        }

        // Buffer starved (renderT newer than newest) → hold at the newest.
        if (i === -1) {
            const s = buf[buf.length - 1];
            this._applySnap(s.x, s.z, s.angle);
            this._animateCarVisuals(0, 0, false, false, 0.016);
            return;
        }

        const a = buf[i], b = buf[i + 1];
        const span  = (b.t - a.t) || 1;
        const alpha = Math.min(1, Math.max(0, (renderT - a.t) / span));

        const nx = a.x + (b.x - a.x) * alpha;
        const nz = a.z + (b.z - a.z) * alpha;

        // Estimate speed from how far it moved, for wheel spin / lean.
        const dist    = Math.hypot(nx - this.group.position.x, nz - this.group.position.z);
        const estSpeed = dist / 0.016;

        this.group.position.x = nx;
        this.group.position.z = nz;

        // Shortest-path yaw interpolation.
        let d = b.angle - a.angle;
        while (d > Math.PI)  d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        this.group.rotation.y = a.angle + d * alpha;

        this._animateCarVisuals(estSpeed, 0, estSpeed > 5, false, 0.016);
    }

    _applySnap(x, z, angle) {
        this.group.position.x = x;
        this.group.position.z = z;
        this.group.rotation.y = angle;
    }

    _animateCarVisuals(speed, steerInput, isAccel, isBraking, dt, isDrifting) {
        // Spin wheels
        const wheelSpin = speed * dt * 1.5;
        this.wheels.forEach(w => { w.rotation.x += wheelSpin; });

        // Steer front wheels
        const maxSteer = isDrifting ? Math.PI / 3.5 : Math.PI / 5;
        this.frontWheels.forEach(fw => {
            fw.rotation.y += (steerInput * maxSteer - fw.rotation.y) * 0.15;
        });

        // Chassis tilt/lean
        if (this.chassis) {
            let targetPitch = 0;
            if (isAccel) targetPitch = -0.05;
            if (isBraking) targetPitch = 0.08;
            this.chassis.rotation.x += (targetPitch - this.chassis.rotation.x) * 0.1;

            // Extra lean during drift
            const driftRollBoost = isDrifting ? 2.0 : 1.0;
            const targetRoll = steerInput * (speed / this.cfg.maxSpeed) * 0.12 * driftRollBoost;
            this.chassis.rotation.z += (targetRoll - this.chassis.rotation.z) * 0.1;
        }

        // Particle Emission
        if (window.particleSystem) {
            if (Math.abs(speed) > 10) {
                const intensity = Math.abs(speed) / this.cfg.maxSpeed;
                // During drift: heavy smoke from ALL four wheels
                const dustChance = isDrifting ? 1.0 : intensity * 0.6;
                if (Math.random() < dustChance) {
                    const wheels = isDrifting ? [...this.wheels] : [...this.rearWheels];
                    wheels.forEach(rw => {
                        const wPos = new THREE.Vector3();
                        rw.getWorldPosition(wPos);
                        wPos.y = 0.2;
                        window.particleSystem.spawnDust(wPos, null, isDrifting ? this.cfg.maxSpeed : Math.abs(speed));
                    });
                }
            }

            // Exhaust smoke
            if (this.exhaustPipes && isAccel && Math.random() < 0.4) {
                this.exhaustPipes.forEach(ep => {
                    const exPos = new THREE.Vector3();
                    ep.getWorldPosition(exPos);
                    exPos.y += 0.15;
                    window.particleSystem.spawnExhaustSmoke(exPos, 1);
                });
            }
        }
    }

    // ========================================================================
    // Damage & Respawn
    // ========================================================================

    takeDamage(amount) {
        this.health -= amount;
        if (this.health < 0) this.health = 0;
        return this.health <= 0;
    }

    respawn(x, z) {
        this.health = this.maxHealth;
        this.speed = 0;
        this.velocityY = 0;
        this.group.position.set(x, 0, z);
        this.group.rotation.set(0, 0, 0);
        this.angle = 0;
        // Undo any blast tumble applied to the body.
        if (this.chassis) this.chassis.rotation.set(0, 0, 0);
    }

    getPosition() {
        return this.group.position;
    }

    getSpeed() {
        return this.speed;
    }

    getRadius() {
        return this.cfg.bodyL / 2;
    }

    // ========================================================================
    // Cleanup
    // ========================================================================

    destroy() {
        this.scene.remove(this.group);
        this.group.traverse(child => {
            // Geometries are per-car — always dispose.
            if (child.geometry) child.geometry.dispose();
            // Materials/textures may be shared across every car; only dispose
            // the per-instance ones (name tag, underglow) — never shared ones.
            const mat = child.material;
            if (mat && !mat.userData.shared) {
                if (mat.map) mat.map.dispose();
                mat.dispose();
            }
        });
    }
}
