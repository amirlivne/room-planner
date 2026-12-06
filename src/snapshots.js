import {
  createDefaultDoors,
  createDefaultWindows,
  createDefaultACs,
  createDefaultAirFilters,
  createDefaultElectricals,
} from './config.js?v=6';

const AUTOSAVE_KEY = 'room_planner_autosave_v1';
const SNAPSHOTS_KEY = 'room_planner_snapshots_v1';

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

export function validateState(raw) {
  if (!raw || typeof raw !== 'object' || !raw.room || !Array.isArray(raw.items)) {
    return null;
  }
  const ver = raw.version || 1;
  const hasExplicitDoors = Array.isArray(raw.doors) && (raw.doors.length > 0 || ver >= 2);
  const hasExplicitWindows = Array.isArray(raw.windows) && (raw.windows.length > 0 || ver >= 3);
  const hasExplicitACs = Array.isArray(raw.acs) && (raw.acs.length > 0 || ver >= 3);
  const hasExplicitAirFilters = Array.isArray(raw.airFilters) && (raw.airFilters.length > 0 || ver >= 4);
  const hasExplicitElectricals = Array.isArray(raw.electricals) && (raw.electricals.length > 0 || ver >= 4);

  return {
    version: 5,
    room: {
      width: Math.max(150, Math.min(1500, Number(raw.room.width) || 420)),
      length: Math.max(150, Math.min(1500, Number(raw.room.length) || 360)),
      height: Math.max(180, Math.min(500, Number(raw.room.height) || 260)),
    },
    grid: {
      visible: raw.grid?.visible ?? true,
      size: Math.max(10, Math.min(100, Number(raw.grid?.size) || 50)),
      snap: raw.grid?.snap ?? true,
    },
    viewMode: raw.viewMode === '2d' ? '2d' : '3d',
    cutawayWalls: raw.cutawayWalls ?? true,
    showLabels: ver >= 5 ? Boolean(raw.showLabels) : false,
    doors: hasExplicitDoors
      ? raw.doors
          .filter((d) => d && ['north', 'south', 'west', 'east'].includes(d.wall))
          .map((d, idx) => ({
            id: String(d.id || `door-${Date.now()}-${idx}`),
            name: String(d.name || 'דלת').slice(0, 36),
            wall: d.wall,
            width: Math.max(50, Math.min(240, Number(d.width) || 80)),
            height: Math.max(140, Math.min(350, Number(d.height) || 205)),
            offset: Math.max(0, Number(d.offset) || 0),
            hinge: d.hinge === 'right' ? 'right' : 'left',
            openDir: d.openDir === 'outward' ? 'outward' : 'inward',
            color: typeof d.color === 'string' ? d.color : '#9c6644',
            isOpen: Boolean(d.isOpen),
          }))
      : createDefaultDoors(),
    windows: hasExplicitWindows
      ? raw.windows
          .filter((w) => w && ['north', 'south', 'west', 'east'].includes(w.wall))
          .map((w, idx) => ({
            id: String(w.id || `win-${Date.now()}-${idx}`),
            name: String(w.name || 'חלון').slice(0, 36),
            wall: w.wall,
            width: Math.max(40, Math.min(400, Number(w.width) || 140)),
            height: Math.max(40, Math.min(260, Number(w.height) || 115)),
            sillHeight: Math.max(15, Math.min(220, Number(w.sillHeight ?? 90))),
            offset: Math.max(0, Number(w.offset) || 0),
          }))
      : createDefaultWindows(),
    acs: hasExplicitACs
      ? raw.acs
          .filter((a) => a && ['north', 'south', 'west', 'east'].includes(a.wall))
          .map((a, idx) => ({
            id: String(a.id || `ac-${Date.now()}-${idx}`),
            name: String(a.name || 'מזגן').slice(0, 36),
            wall: a.wall,
            width: Math.max(50, Math.min(180, Number(a.width) || 75)),
            height: Math.max(18, Math.min(60, Number(a.height) || 26)),
            depth: Math.max(14, Math.min(45, Number(a.depth) || 20)),
            mountHeight: Math.max(120, Math.min(450, Number(a.mountHeight ?? 220))),
            offset: Math.max(0, Number(a.offset) || 0),
          }))
      : createDefaultACs(),
    airFilters: hasExplicitAirFilters
      ? raw.airFilters
          .filter((f) => f && ['north', 'south', 'west', 'east'].includes(f.wall))
          .map((f, idx) => ({
            id: String(f.id || `af-${Date.now()}-${idx}`),
            name: String(f.name || 'יחידת סינון אוויר').slice(0, 36),
            wall: f.wall,
            width: Math.max(1, Number(f.width) || 50),
            height: Math.max(1, Number(f.height) || 36),
            depth: Math.max(1, Number(f.depth) || 24),
            mountHeight: Math.max(0, Number(f.mountHeight ?? 210)),
            offset: Math.max(0, Number(f.offset) || 0),
          }))
      : createDefaultAirFilters(),
    electricals: hasExplicitElectricals
      ? raw.electricals
          .filter((e) => e && ['north', 'south', 'west', 'east'].includes(e.wall))
          .map((e, idx) => ({
            id: String(e.id || `elec-${Date.now()}-${idx}`),
            kind: e.kind === 'switch' ? 'switch' : 'outlet',
            name: String(e.name || (e.kind === 'switch' ? 'מתג תאורה' : 'שקע חשמל')).slice(0, 36),
            wall: e.wall,
            width: Math.max(4, Math.min(60, Number(e.width) || 10)),
            height: Math.max(4, Math.min(60, Number(e.height) || 10)),
            mountHeight: Math.max(5, Math.min(450, Number(e.mountHeight ?? (e.kind === 'switch' ? 110 : 40)))),
            offset: Math.max(0, Number(e.offset) || 0),
          }))
      : createDefaultElectricals(),
    items: raw.items
      .filter((it) => it && ['desk', 'cabinet', 'kids-bed', 'sofa-bed', 'custom'].includes(it.type))
      .map((it, idx) => ({
        id: String(it.id || `item-${Date.now()}-${idx}`),
        type: it.type,
        name: String(it.name || it.type).slice(0, 40),
        width: Math.max(20, Math.min(600, Number(it.width) || 100)),
        depth: Math.max(20, Math.min(600, Number(it.depth) || 60)),
        height: Math.max(20, Math.min(400, Number(it.height) || 80)),
        openingSize: Math.max(0, Math.min(250, Number(it.openingSize) || 0)),
        doorStyle: it.doorStyle || (it.type === 'cabinet' ? 'double' : null),
        color: typeof it.color === 'string' ? it.color : '#64748b',
        x: Number(it.x) || 0,
        z: Number(it.z) || 0,
        rotation: ((Number(it.rotation) || 0) % 360 + 360) % 360,
        isOpen: Boolean(it.isOpen),
      })),
  };
}

export function saveAutosave(state) {
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAutosave() {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    return validateState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function listSnapshots() {
  try {
    const raw = localStorage.getItem(SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSnapshots(list) {
  localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(list));
}

export function saveSnapshot(name, state) {
  const list = listSnapshots();
  const cleanName = (name || '').trim() || `שמירה ${list.length + 1}`;
  const snapshot = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    createdAt: new Date().toISOString(),
    state: cloneState(state),
  };
  list.unshift(snapshot);
  writeSnapshots(list);
  return snapshot;
}

export function deleteSnapshot(id) {
  const list = listSnapshots().filter((s) => s.id !== id);
  writeSnapshots(list);
  return list;
}

export function encodeStateToHash(state) {
  const json = JSON.stringify(state);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return '#snapshot=' + encodeURIComponent(btoa(bin));
}

export function decodeStateFromHash(hash) {
  try {
    if (!hash || !hash.startsWith('#snapshot=')) return null;
    const b64 = decodeURIComponent(hash.slice('#snapshot='.length));
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    return validateState(JSON.parse(json));
  } catch {
    return null;
  }
}

export function downloadStateJson(state, filename = 'room-planner-snapshot.json') {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
