// ============================================================================
// maps.mjs — The list of arenas, for the server (votes, grip) and the browser
// (menu, colours). What each one looks like is in client/src/World.js.
// ============================================================================

export const MAPS = {
    //            grip: how well tyres hold compared with a dry road
    wasteland: { name: 'WASTELAND',  icon: '🏜️', grip: 1,    accent: '#e6aa55', panel: '92, 74, 42' },
    toxic:     { name: 'TOXIC ZONE', icon: '☣️', grip: 1,    accent: '#6b9e38', panel: '42, 61, 30' },
    storm:     { name: 'ASH STORM',  icon: '🌪️', grip: 1,    accent: '#7777cc', panel: '42, 42, 42' },
    city:      { name: 'NEON RAIN',  icon: '🌃', grip: 0.84, accent: '#ff4fa3', panel: '34, 18, 58' },
    toy:       { name: 'TOY LAND',   icon: '🧸', grip: 1,    accent: '#ffc21a', panel: '20, 52, 110' }       // the one with power-ups
};
export const MAP_IDS = Object.keys(MAPS);

/** A map id, or null for "any map" and for junk. */
export const validMap = (id) => (typeof id === 'string' && Object.hasOwn(MAPS, id) ? id : null);
