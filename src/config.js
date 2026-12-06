export const FURNITURE_PRESETS = {
  desk: {
    type: 'desk',
    label: 'שולחן מחשב',
    defaultName: 'שולחן מחשב',
    width: 120,
    depth: 60,
    height: 75,
    openingSize: 0,
    doorStyle: null,
    supportsOpening: false,
    colors: ['#c99e70', '#f1f5f9', '#8b5e3c', '#334155', '#d6c2a5'],
    defaultColor: '#c99e70',
  },
  cabinet: {
    type: 'cabinet',
    label: 'ארון',
    defaultName: 'ארון בגדים',
    width: 100,
    depth: 55,
    height: 200,
    openingSize: 50,
    doorStyle: 'double',
    supportsOpening: true,
    openingTitle: 'פתיחת דלתות הארון',
    openingFieldLabel: 'עומק פתיחה',
    colors: ['#f8fafc', '#d4b48c', '#cbd5e1', '#64748b', '#8d6e63'],
    defaultColor: '#f8fafc',
  },
  'kids-bed': {
    type: 'kids-bed',
    label: 'מיטת ילדים',
    defaultName: 'מיטת ילדים',
    width: 90,
    depth: 170,
    height: 75,
    openingSize: 0,
    doorStyle: null,
    supportsOpening: false,
    colors: ['#60a5fa', '#34d399', '#f472b6', '#fbbf24', '#a78bfa'],
    defaultColor: '#60a5fa',
  },
  'sofa-bed': {
    type: 'sofa-bed',
    label: 'מיטת ספה',
    defaultName: 'מיטת ספה',
    width: 195,
    depth: 90,
    height: 82,
    openingSize: 110,
    doorStyle: null,
    supportsOpening: true,
    openingTitle: 'פתיחת המיטה קדימה',
    openingFieldLabel: 'תוספת אורך בפתיחה',
    colors: ['#64748b', '#4f6d7a', '#a38b73', '#5f7a61', '#3b4f6b'],
    defaultColor: '#4f6d7a',
  },
  custom: {
    type: 'custom',
    label: 'רהיט מותאם',
    defaultName: 'שידה',
    width: 80,
    depth: 45,
    height: 80,
    openingSize: 0,
    doorStyle: null,
    supportsOpening: true,
    optionalOpening: true,
    openingTitle: 'פתיחה קדמית (אופציונלי — 0 אם קבוע)',
    openingFieldLabel: 'מידת פתיחה',
    colors: ['#d4a373', '#94a3b8', '#e2e8f0', '#60a5fa', '#34d399', '#f59e0b'],
    defaultColor: '#d4a373',
  },
};

export const WALL_OPTIONS = [
  { id: 'north', label: 'קיר צפוני (עליון)' },
  { id: 'south', label: 'קיר דרומי (תחתון)' },
  { id: 'west', label: 'קיר מערבי (שמאלי)' },
  { id: 'east', label: 'קיר מזרחי (ימני)' },
];

export const DEFAULT_DOOR = {
  wall: 'west',
  width: 80,
  height: 205,
  offset: 40,
  hinge: 'left',
  openDir: 'inward',
  color: '#9c6644',
  isOpen: false,
};

export function createDefaultDoors() {
  return [
    {
      id: 'demo-door-1',
      name: 'דלת כניסה',
      wall: 'west',
      width: 80,
      height: 205,
      offset: 40,
      hinge: 'left',
      openDir: 'inward',
      color: '#9c6644',
      isOpen: false,
    },
  ];
}

export function createDefaultWindows() {
  return [
    {
      id: 'demo-window-1',
      name: 'חלון ראשי',
      wall: 'north',
      width: 140,
      height: 115,
      sillHeight: 90,
      offset: 135,
    },
  ];
}

export function createDefaultACs() {
  return [
    {
      id: 'demo-ac-1',
      name: 'מזגן עילי',
      wall: 'north',
      width: 75,
      height: 26,
      depth: 20,
      mountHeight: 220,
      offset: 165,
    },
  ];
}

export function createDefaultAirFilters() {
  return [
    {
      id: 'demo-air-filter-1',
      name: 'יחידת סינון אוויר',
      wall: 'north',
      width: 50,
      height: 36,
      depth: 24,
      mountHeight: 210,
      offset: 80,
    },
  ];
}

export function createDefaultElectricals() {
  return [
    {
      id: 'demo-switch-1',
      kind: 'switch',
      name: 'מתג תאורה',
      wall: 'west',
      width: 10,
      height: 10,
      mountHeight: 110,
      offset: 132,
    },
    {
      id: 'demo-outlet-1',
      kind: 'outlet',
      name: 'שקע חשמל',
      wall: 'west',
      width: 10,
      height: 10,
      mountHeight: 40,
      offset: 132,
    },
  ];
}

export function createDefaultState() {
  return {
    version: 5,
    room: {
      width: 420,
      length: 360,
      height: 260,
    },
    grid: {
      visible: true,
      size: 50,
      snap: true,
    },
    viewMode: '3d',
    cutawayWalls: true,
    showLabels: false,
    doors: createDefaultDoors(),
    windows: createDefaultWindows(),
    acs: createDefaultACs(),
    airFilters: createDefaultAirFilters(),
    electricals: createDefaultElectricals(),
    items: [
      {
        id: 'demo-kids-bed',
        type: 'kids-bed',
        name: 'מיטת ילדים',
        width: 90,
        depth: 170,
        height: 75,
        openingSize: 0,
        doorStyle: null,
        color: '#60a5fa',
        x: -155,
        z: -85,
        rotation: 0,
        isOpen: false,
      },
      {
        id: 'demo-desk',
        type: 'desk',
        name: 'שולחן מחשב',
        width: 120,
        depth: 60,
        height: 75,
        openingSize: 0,
        doorStyle: null,
        color: '#c99e70',
        x: 10,
        z: -140,
        rotation: 0,
        isOpen: false,
      },
      {
        id: 'demo-cabinet',
        type: 'cabinet',
        name: 'ארון',
        width: 100,
        depth: 55,
        height: 200,
        openingSize: 50,
        doorStyle: 'double',
        color: '#f8fafc',
        x: 150,
        z: -142,
        rotation: 0,
        isOpen: false,
      },
      {
        id: 'demo-sofa-bed',
        type: 'sofa-bed',
        name: 'מיטת ספה',
        width: 195,
        depth: 90,
        height: 82,
        openingSize: 110,
        doorStyle: null,
        color: '#4f6d7a',
        x: 90,
        z: 125,
        rotation: 180,
        isOpen: false,
      },
    ],
  };
}
