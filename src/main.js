import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FURNITURE_PRESETS, WALL_OPTIONS, createDefaultState } from './config.js?v=6';
import { RoomMesh, getWallLengthCm } from './room.js?v=6';
import { FloorGrid } from './grid.js?v=6';
import { FurnitureObject } from './furniture.js?v=6';
import { detectCollisions, clampItemToRoom } from './collision.js?v=6';
import {
  saveAutosave,
  loadAutosave,
  listSnapshots,
  saveSnapshot,
  deleteSnapshot,
  encodeStateToHash,
  decodeStateFromHash,
  downloadStateJson,
  validateState,
} from './snapshots.js?v=6';

function itemCanOpen(item) {
  if (!item) return false;
  if (item.type === 'cabinet' || item.type === 'sofa-bed') return true;
  if (item.type === 'custom' && (item.openingSize || 0) > 0) return true;
  return false;
}

class RoomPlannerApp {
  constructor() {
    this.container = document.getElementById('canvas-container');
    this.labelOverlay = document.getElementById('label-overlay');

    // Load initial state: URL hash -> localStorage autosave -> default demo room
    const fromHash = decodeStateFromHash(window.location.hash);
    const fromStorage = loadAutosave();
    this.state = fromHash || fromStorage || createDefaultState();
    if (!Array.isArray(this.state.doors)) this.state.doors = [];
    if (!Array.isArray(this.state.windows)) this.state.windows = [];
    if (!Array.isArray(this.state.acs)) this.state.acs = [];
    if (!Array.isArray(this.state.airFilters)) this.state.airFilters = [];
    if (!Array.isArray(this.state.electricals)) this.state.electricals = [];

    this.selectedId = null;
    this.selectedDoorId = null;
    this.selectedWindowId = null;
    this.selectedACId = null;
    this.selectedAirFilterId = null;
    this.selectedElectricalId = null;
    this.furnitureMap = new Map(); // id -> FurnitureObject
    this.collidingIds = new Set();
    this.blockedZoneItemIds = new Set();
    this.collidingDoorIds = new Set();

    // Pointer interaction state
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.dragState = null;

    // Form state
    this.activeCreateType = 'desk';
    this.activeCreateColor = FURNITURE_PRESETS.desk.defaultColor;
    this.openingManuallyEdited = false;

    this.toastTimer = null;
    this.clock = new THREE.Clock();

    this.initThree();
    this.initSceneObjects();
    this.initUI();
    this.applyStateToScene(true);
    this.animate();

    if (fromHash) {
      this.showToast('נטען חדר מקישור משותף');
    }
  }

  // =========================================================================
  // Three.js Setup (Renderer, Lighting, Dual 2D/3D Cameras, OrbitControls)
  // =========================================================================
  initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeef1f6);

    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    const aspect = width / height;

    // 3D Perspective Camera
    this.perspCamera = new THREE.PerspectiveCamera(42, aspect, 0.1, 100);
    this.perspCamera.position.set(4.5, 4.6, 5.2);

    // 2D Top-Down Orthographic Camera
    const frustum = 3.2;
    this.orthoCamera = new THREE.OrthographicCamera(
      -frustum * aspect,
      frustum * aspect,
      frustum,
      -frustum,
      0.1,
      100
    );
    this.orthoCamera.position.set(0, 18, 0);
    this.orthoCamera.up.set(0, 0, -1);
    this.orthoCamera.lookAt(0, 0, 0);

    this.camera = this.state.viewMode === '2d' ? this.orthoCamera : this.perspCamera;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.container.appendChild(this.renderer.domElement);

    // Studio Lighting
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xdbe2ec, 0.85);
    hemiLight.position.set(0, 10, 0);
    this.scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(0xfffaf0, 1.15);
    dirLight.position.set(5.5, 9.5, 6.0);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(2048, 2048);
    dirLight.shadow.camera.near = 1;
    dirLight.shadow.camera.far = 28;
    const d = 8;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.bias = -0.0005;
    this.scene.add(dirLight);
    this.dirLight = dirLight;

    const fillLight = new THREE.DirectionalLight(0xe0ecff, 0.35);
    fillLight.position.set(-6, 5, -5);
    this.scene.add(fillLight);

    // Controls for 3D
    this.perspControls = new OrbitControls(this.perspCamera, this.renderer.domElement);
    this.perspControls.enableDamping = true;
    this.perspControls.dampingFactor = 0.08;
    this.perspControls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.perspControls.minDistance = 1.6;
    this.perspControls.maxDistance = 24;

    // Controls for 2D (pan + zoom only, locked top-down)
    this.orthoControls = new OrbitControls(this.orthoCamera, this.renderer.domElement);
    this.orthoControls.enableRotate = false;
    this.orthoControls.enableDamping = true;
    this.orthoControls.dampingFactor = 0.1;
    this.orthoControls.screenSpacePanning = true;
    this.orthoControls.minZoom = 0.35;
    this.orthoControls.maxZoom = 4.5;
    this.orthoControls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };

    this.controls = this.state.viewMode === '2d' ? this.orthoControls : this.perspControls;
    this.perspControls.enabled = this.state.viewMode === '3d';
    this.orthoControls.enabled = this.state.viewMode === '2d';

    // Resize handling
    window.addEventListener('resize', () => this.onResize());
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.onResize()).observe(this.container);
    }

    // Canvas pointer events
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
  }

  initSceneObjects() {
    this.roomMesh = new RoomMesh();
    this.scene.add(this.roomMesh.group);

    this.floorGrid = new FloorGrid();
    this.scene.add(this.floorGrid.group);

    this.furnitureRoot = new THREE.Group();
    this.furnitureRoot.name = 'FurnitureRoot';
    this.scene.add(this.furnitureRoot);
  }

  onResize() {
    const width = this.container.clientWidth || 1;
    const height = this.container.clientHeight || 1;
    const aspect = width / height;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const frustum = this.getOrthoFrustumSize();
    this.orthoCamera.left = -frustum * aspect;
    this.orthoCamera.right = frustum * aspect;
    this.orthoCamera.top = frustum;
    this.orthoCamera.bottom = -frustum;
    this.orthoCamera.updateProjectionMatrix();

    this.renderer.setSize(width, height);
  }

  getOrthoFrustumSize() {
    const maxDim = Math.max(this.state.room.width, this.state.room.length) / 100;
    return Math.max(2.6, maxDim * 0.72);
  }

  resetCamera(mode = this.state.viewMode) {
    const rw = this.state.room.width / 100;
    const rl = this.state.room.length / 100;
    const rh = this.state.room.height / 100;
    const span = Math.max(rw, rl);

    if (mode === '2d') {
      const width = this.container.clientWidth || 1;
      const height = this.container.clientHeight || 1;
      const aspect = width / height;
      const frustum = this.getOrthoFrustumSize();
      this.orthoCamera.left = -frustum * aspect;
      this.orthoCamera.right = frustum * aspect;
      this.orthoCamera.top = frustum;
      this.orthoCamera.bottom = -frustum;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.position.set(0, 18, 0);
      this.orthoCamera.up.set(0, 0, -1);
      this.orthoCamera.lookAt(0, 0, 0);
      this.orthoCamera.updateProjectionMatrix();
      this.orthoControls.target.set(0, 0, 0);
      this.orthoControls.update();
    } else {
      this.perspCamera.position.set(span * 0.95, Math.max(rh * 1.45, span * 0.95), span * 1.15);
      this.perspControls.target.set(0, rh * 0.22, 0);
      this.perspControls.update();
    }
  }

  setViewMode(mode) {
    this.state.viewMode = mode === '2d' ? '2d' : '3d';
    const is2d = this.state.viewMode === '2d';

    this.camera = is2d ? this.orthoCamera : this.perspCamera;
    this.controls = is2d ? this.orthoControls : this.perspControls;
    this.perspControls.enabled = !is2d;
    this.orthoControls.enabled = is2d;
    this.scene.background.setHex(is2d ? 0xf6f8fb : 0xeef1f6);

    document.getElementById('btn-view-2d').classList.toggle('active', is2d);
    document.getElementById('btn-view-3d').classList.toggle('active', !is2d);

    this.resetCamera(this.state.viewMode);
    this.persistAutosave();
  }

  // =========================================================================
  // Apply State -> Three.js Scene + UI
  // =========================================================================
  applyStateToScene(resetCam = false) {
    if (!Array.isArray(this.state.doors)) this.state.doors = [];
    if (!Array.isArray(this.state.windows)) this.state.windows = [];
    if (!Array.isArray(this.state.acs)) this.state.acs = [];
    if (!Array.isArray(this.state.airFilters)) this.state.airFilters = [];
    if (!Array.isArray(this.state.electricals)) this.state.electricals = [];

    const { width, length, height } = this.state.room;
    this.clampAllFixtures();
    this.roomMesh.build(
      width,
      length,
      height,
      this.state.doors,
      this.state.windows,
      this.state.acs,
      this.state.airFilters,
      this.state.electricals
    );
    const maxM = Math.max(width, length) / 100;
    const shadowBound = Math.max(6, maxM * 1.1);
    this.dirLight.shadow.camera.left = -shadowBound;
    this.dirLight.shadow.camera.right = shadowBound;
    this.dirLight.shadow.camera.top = shadowBound;
    this.dirLight.shadow.camera.bottom = -shadowBound;
    this.dirLight.shadow.camera.updateProjectionMatrix();

    this.floorGrid.rebuild(width, length, this.state.grid.size, this.state.grid.visible);

    for (const fObj of this.furnitureMap.values()) {
      fObj.disposeChildren();
      this.furnitureRoot.remove(fObj.group);
    }
    this.furnitureMap.clear();

    for (const item of this.state.items) {
      const fObj = new FurnitureObject(item);
      this.furnitureMap.set(item.id, fObj);
      this.furnitureRoot.add(fObj.group);
    }

    if (this.selectedId && !this.furnitureMap.has(this.selectedId)) this.selectedId = null;
    if (this.selectedDoorId && !this.state.doors.some((d) => d.id === this.selectedDoorId)) this.selectedDoorId = null;
    if (this.selectedWindowId && !this.state.windows.some((w) => w.id === this.selectedWindowId)) this.selectedWindowId = null;
    if (this.selectedACId && !this.state.acs.some((a) => a.id === this.selectedACId)) this.selectedACId = null;
    if (this.selectedAirFilterId && !this.state.airFilters.some((f) => f.id === this.selectedAirFilterId)) this.selectedAirFilterId = null;
    if (this.selectedElectricalId && !this.state.electricals.some((e) => e.id === this.selectedElectricalId)) this.selectedElectricalId = null;

    this.setViewMode(this.state.viewMode);
    if (resetCam) {
      this.resetCamera(this.state.viewMode);
    }

    this.syncRoomAndGridUI();
    this.syncAllFixtureFormLimits();
    this.updateCollisions();
    this.updateFixtureHighlights();
    this.renderFurnitureList();
    this.renderDoorList();
    this.renderWindowList();
    this.renderACList();
    this.renderAirFilterList();
    this.renderElectricalList();
    this.syncInspector();
    this.syncDoorInspector();
    this.syncWindowInspector();
    this.syncACInspector();
    this.syncAirFilterInspector();
    this.syncElectricalInspector();
    this.renderSnapshotsList();
  }

  // =========================================================================
  // Pointer Interaction: Drag to Move, Click to Open/Close
  // =========================================================================
  updatePointerNDC(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  raycastFurniture() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.furnitureRoot.children, true);
    for (const hit of hits) {
      if (hit.object.userData && hit.object.userData.isClearanceZone) continue;
      let obj = hit.object;
      while (obj) {
        if (obj.userData && obj.userData.furnitureId) {
          return { id: obj.userData.furnitureId, point: hit.point, distance: hit.distance };
        }
        obj = obj.parent;
      }
    }
    return null;
  }

  raycastFixture() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.roomMesh.group.children, true);
    let bestFixture = null;
    for (const hit of hits) {
      if (!hit.object.visible) continue;
      let vis = true;
      let p = hit.object;
      let found = null;
      while (p) {
        if (!p.visible) vis = false;
        if (!found && p.userData) {
          if (p.userData.electricalId) found = { kind: 'electrical', id: p.userData.electricalId };
          else if (p.userData.airFilterId) found = { kind: 'air-filter', id: p.userData.airFilterId };
          else if (p.userData.acId) found = { kind: 'ac', id: p.userData.acId };
          else if (p.userData.windowId) found = { kind: 'window', id: p.userData.windowId };
          else if (p.userData.doorId) found = { kind: 'door', id: p.userData.doorId };
        }
        p = p.parent;
      }
      if (vis && found) {
        const isFloorMarker = Boolean(hit.object.userData && hit.object.userData.isFloorMarker);
        const candidate = { ...found, point: hit.point, distance: hit.distance, isFloorMarker };
        // Prefer direct 3D wall hits on switches/outlets over floor markers
        if (found.kind === 'electrical' && !isFloorMarker) {
          return candidate;
        }
        if (!bestFixture || (found.kind === 'electrical' && bestFixture.kind !== 'electrical')) {
          bestFixture = candidate;
        }
      }
    }
    return bestFixture;
  }

  raycastFloor() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.floorPlane, out) ? out : null;
  }

  onPointerDown(event) {
    if (event.button !== 0) return;
    this.updatePointerNDC(event);

    const furnHit = this.raycastFurniture();
    const fixHit = this.raycastFixture();

    // Pick whichever target is closer to the camera (with slight priority for small switches/outlets)
    const preferFixture =
      fixHit &&
      (!furnHit ||
        fixHit.distance < furnHit.distance + (fixHit.kind === 'electrical' ? 0.35 : 0));

    if (preferFixture) {
      if (fixHit.kind === 'door') {
        this.selectDoor(fixHit.id);
        this.toggleDoorOpen(fixHit.id);
      } else if (fixHit.kind === 'window') {
        this.selectWindow(fixHit.id);
      } else if (fixHit.kind === 'ac') {
        this.selectAC(fixHit.id);
      } else if (fixHit.kind === 'air-filter') {
        this.selectAirFilter(fixHit.id);
      } else if (fixHit.kind === 'electrical') {
        this.selectElectrical(fixHit.id);
      }
      return;
    }

    if (!furnHit) {
      this.clearAllSelections();
      return;
    }

    const hit = furnHit;

    const floorPt = this.raycastFloor();
    if (!floorPt) return;

    const item = this.state.items.find((i) => i.id === hit.id);
    if (!item) return;

    this.selectItem(item.id);
    this.controls.enabled = false;
    this.container.classList.add('dragging');

    this.dragState = {
      id: item.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      moved: false,
      offsetX: item.x - floorPt.x * 100,
      offsetZ: item.z - floorPt.z * 100,
    };
  }

  onPointerMove(event) {
    this.updatePointerNDC(event);

    if (!this.dragState) {
      const hit = this.raycastFurniture() || this.raycastFixture();
      this.container.classList.toggle('hover-item', Boolean(hit));
      return;
    }

    const distPx = Math.hypot(
      event.clientX - this.dragState.startClientX,
      event.clientY - this.dragState.startClientY
    );
    if (distPx > 5) {
      this.dragState.moved = true;
    }

    if (!this.dragState.moved) return;

    const floorPt = this.raycastFloor();
    if (!floorPt) return;

    const item = this.state.items.find((i) => i.id === this.dragState.id);
    const fObj = this.furnitureMap.get(this.dragState.id);
    if (!item || !fObj) return;

    let nx = floorPt.x * 100 + this.dragState.offsetX;
    let nz = floorPt.z * 100 + this.dragState.offsetZ;

    if (this.state.grid.snap) {
      const snapStep = Math.max(5, this.state.grid.size / 2);
      nx = Math.round(nx / snapStep) * snapStep;
      nz = Math.round(nz / snapStep) * snapStep;
    } else {
      nx = Math.round(nx);
      nz = Math.round(nz);
    }

    item.x = nx;
    item.z = nz;
    const clamped = clampItemToRoom(item, this.state.room);
    item.x = clamped.x;
    item.z = clamped.z;

    fObj.syncTransform();
    this.updateCollisions();
    this.syncInspectorPos();
  }

  onPointerUp() {
    if (!this.dragState) return;
    const { id, moved } = this.dragState;
    this.dragState = null;

    this.controls.enabled = true;
    this.container.classList.remove('dragging');

    if (!moved) {
      const item = this.state.items.find((i) => i.id === id);
      if (itemCanOpen(item)) {
        this.toggleItemOpen(id);
      }
    } else {
      this.persistAutosave();
    }
  }

  // =========================================================================
  // Item CRUD, Selection, Rotation, Open/Close, Collisions
  // =========================================================================
  clearAllSelections() {
    if (this.selectedId && this.furnitureMap.has(this.selectedId)) {
      this.furnitureMap.get(this.selectedId).setSelected(false);
    }
    this.selectedId = null;
    this.selectedDoorId = null;
    this.selectedWindowId = null;
    this.selectedACId = null;
    this.selectedAirFilterId = null;
    this.selectedElectricalId = null;
    this.updateFixtureHighlights();
    this.renderFurnitureList();
    this.renderDoorList();
    this.renderWindowList();
    this.renderACList();
    this.renderAirFilterList();
    this.renderElectricalList();
    this.syncInspector();
    this.syncDoorInspector();
    this.syncWindowInspector();
    this.syncACInspector();
    this.syncAirFilterInspector();
    this.syncElectricalInspector();
  }

  selectItem(id) {
    if (id) {
      this.selectedDoorId = null;
      this.selectedWindowId = null;
      this.selectedACId = null;
      this.selectedAirFilterId = null;
      this.selectedElectricalId = null;
      this.updateFixtureHighlights();
      this.renderDoorList();
      this.renderWindowList();
      this.renderACList();
      this.renderAirFilterList();
      this.renderElectricalList();
      this.syncDoorInspector();
      this.syncWindowInspector();
      this.syncACInspector();
      this.syncAirFilterInspector();
      this.syncElectricalInspector();
    }
    if (this.selectedId && this.furnitureMap.has(this.selectedId)) {
      this.furnitureMap.get(this.selectedId).setSelected(false);
    }
    this.selectedId = id;
    if (id && this.furnitureMap.has(id)) {
      this.furnitureMap.get(id).setSelected(true);
    }
    this.renderFurnitureList();
    this.syncInspector();
  }

  // =========================================================================
  // Wall Fixtures CRUD (Doors, Windows, ACs)
  // =========================================================================
  clampDoor(door) {
    const wallLen = getWallLengthCm(door.wall, this.state.room);
    door.width = Math.max(50, Math.min(Math.max(50, wallLen - 10), Number(door.width) || 80));
    door.height = Math.max(140, Math.min(this.state.room.height - 5, Number(door.height) || 205));
    const maxOffset = Math.max(0, wallLen - door.width);
    door.offset = Math.max(0, Math.min(maxOffset, Number(door.offset) || 0));
  }

  clampWindow(win) {
    const wallLen = getWallLengthCm(win.wall, this.state.room);
    win.width = Math.max(40, Math.min(Math.max(40, wallLen - 10), Number(win.width) || 140));
    win.height = Math.max(40, Math.min(Math.max(40, this.state.room.height - 25), Number(win.height) || 115));
    const maxSill = Math.max(15, this.state.room.height - win.height - 5);
    win.sillHeight = Math.max(15, Math.min(maxSill, Number(win.sillHeight ?? 90)));
    const maxOffset = Math.max(0, wallLen - win.width);
    win.offset = Math.max(0, Math.min(maxOffset, Number(win.offset) || 0));
  }

  clampAC(ac) {
    const wallLen = getWallLengthCm(ac.wall, this.state.room);
    ac.width = Math.max(50, Math.min(Math.max(50, wallLen - 10), Number(ac.width) || 75));
    ac.height = Math.max(18, Math.min(60, Number(ac.height) || 26));
    ac.depth = Math.max(14, Math.min(45, Number(ac.depth) || 20));
    const maxMount = Math.max(120, this.state.room.height - ac.height - 4);
    ac.mountHeight = Math.max(120, Math.min(maxMount, Number(ac.mountHeight ?? 220)));
    const maxOffset = Math.max(0, wallLen - ac.width);
    ac.offset = Math.max(0, Math.min(maxOffset, Number(ac.offset) || 0));
  }

  clampAirFilter(af) {
    // NO upper size limits in any dimension! Only ensure positive values >= 1 cm
    af.width = Math.max(1, Number(af.width) || 50);
    af.height = Math.max(1, Number(af.height) || 36);
    af.depth = Math.max(1, Number(af.depth) || 24);
    af.mountHeight = Math.max(0, Number(af.mountHeight ?? 210));
    af.offset = Math.max(0, Number(af.offset) || 0);
  }

  clampElectrical(elec) {
    const wallLen = getWallLengthCm(elec.wall, this.state.room);
    elec.width = Math.max(4, Math.min(60, Number(elec.width) || 10));
    elec.height = Math.max(4, Math.min(60, Number(elec.height) || 10));
    const maxMount = Math.max(10, this.state.room.height - elec.height - 2);
    elec.mountHeight = Math.max(5, Math.min(maxMount, Number(elec.mountHeight ?? (elec.kind === 'switch' ? 110 : 40))));
    const maxOffset = Math.max(0, wallLen - elec.width);
    elec.offset = Math.max(0, Math.min(maxOffset, Number(elec.offset) || 0));
  }

  clampAllFixtures() {
    for (const door of this.state.doors) this.clampDoor(door);
    for (const win of this.state.windows) this.clampWindow(win);
    for (const ac of this.state.acs) this.clampAC(ac);
    for (const af of this.state.airFilters) this.clampAirFilter(af);
    for (const el of this.state.electricals) this.clampElectrical(el);
  }

  rebuildRoomWithDoors() {
    this.clampAllFixtures();
    const { width, length, height } = this.state.room;
    this.roomMesh.build(
      width,
      length,
      height,
      this.state.doors,
      this.state.windows,
      this.state.acs,
      this.state.airFilters,
      this.state.electricals
    );
    this.updateFixtureHighlights();
  }

  updateFixtureHighlights() {
    for (const door of this.state.doors) {
      this.roomMesh.setDoorHighlight(door.id, {
        selected: door.id === this.selectedDoorId,
        colliding: this.collidingDoorIds.has(door.id),
      });
    }
    for (const win of this.state.windows) {
      this.roomMesh.setWindowSelected(win.id, win.id === this.selectedWindowId);
    }
    for (const ac of this.state.acs) {
      this.roomMesh.setACSelected(ac.id, ac.id === this.selectedACId);
    }
    for (const af of this.state.airFilters) {
      this.roomMesh.setAirFilterSelected(af.id, af.id === this.selectedAirFilterId);
    }
    for (const el of this.state.electricals) {
      this.roomMesh.setElectricalSelected(el.id, el.id === this.selectedElectricalId);
    }
  }

  selectDoor(id) {
    if (id) {
      this.clearAllSelections();
    }
    this.selectedDoorId = id;
    this.updateFixtureHighlights();
    this.renderDoorList();
    this.syncDoorInspector();
  }

  selectWindow(id) {
    if (id) {
      this.clearAllSelections();
    }
    this.selectedWindowId = id;
    this.updateFixtureHighlights();
    this.renderWindowList();
    this.syncWindowInspector();
  }

  selectAC(id) {
    if (id) {
      this.clearAllSelections();
    }
    this.selectedACId = id;
    this.updateFixtureHighlights();
    this.renderACList();
    this.syncACInspector();
  }

  selectAirFilter(id) {
    if (id) {
      this.clearAllSelections();
    }
    this.selectedAirFilterId = id;
    this.updateFixtureHighlights();
    this.renderAirFilterList();
    this.syncAirFilterInspector();
  }

  selectElectrical(id) {
    if (id) {
      this.clearAllSelections();
    }
    this.selectedElectricalId = id;
    this.updateFixtureHighlights();
    this.renderElectricalList();
    this.syncElectricalInspector();
  }

  addDoor(config) {
    const id = `door-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const door = {
      id,
      name: (config.name || '').trim() || `דלת ${this.state.doors.length + 1}`,
      wall: config.wall || 'west',
      width: Number(config.width) || 80,
      height: Number(config.height) || 205,
      offset: Number(config.offset) || 0,
      hinge: config.hinge === 'right' ? 'right' : 'left',
      openDir: config.openDir === 'outward' ? 'outward' : 'inward',
      color: config.color || '#9c6644',
      isOpen: false,
    };
    this.clampDoor(door);
    this.state.doors.push(door);
    this.rebuildRoomWithDoors();
    this.selectDoor(id);
    this.updateCollisions();
    this.persistAutosave();
    this.showToast(`נוספה "${door.name}" (${door.width}×${door.height} ס״מ)`);
  }

  addWindow(config) {
    const id = `win-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const win = {
      id,
      name: (config.name || '').trim() || `חלון ${this.state.windows.length + 1}`,
      wall: config.wall || 'north',
      width: Number(config.width) || 140,
      height: Number(config.height) || 115,
      sillHeight: Number(config.sillHeight ?? 90),
      offset: Number(config.offset) || 0,
    };
    this.clampWindow(win);
    this.state.windows.push(win);
    this.rebuildRoomWithDoors();
    this.selectWindow(id);
    this.persistAutosave();
    this.showToast(`נוסף "${win.name}" (${win.width}×${win.height} ס״מ)`);
  }

  addAC(config) {
    const id = `ac-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const ac = {
      id,
      name: (config.name || '').trim() || `מזגן ${this.state.acs.length + 1}`,
      wall: config.wall || 'north',
      width: Number(config.width) || 75,
      height: Number(config.height) || 26,
      depth: Number(config.depth) || 20,
      mountHeight: Number(config.mountHeight ?? 220),
      offset: Number(config.offset) || 0,
    };
    this.clampAC(ac);
    this.state.acs.push(ac);
    this.rebuildRoomWithDoors();
    this.selectAC(id);
    this.persistAutosave();
    this.showToast(`נוסף "${ac.name}" (${ac.width}×${ac.height} ס״מ)`);
  }

  addAirFilter(config) {
    const id = `af-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const af = {
      id,
      name: (config.name || '').trim() || `יחידת סינון ${this.state.airFilters.length + 1}`,
      wall: config.wall || 'north',
      width: Number(config.width) || 50,
      height: Number(config.height) || 36,
      depth: Number(config.depth) || 24,
      mountHeight: Number(config.mountHeight ?? 210),
      offset: Number(config.offset) || 0,
    };
    this.clampAirFilter(af);
    this.state.airFilters.push(af);
    this.rebuildRoomWithDoors();
    this.selectAirFilter(id);
    this.persistAutosave();
    this.showToast(`נוספה "${af.name}" (${af.width}×${af.height}×${af.depth} ס״מ)`);
  }

  addElectrical(config) {
    const id = `elec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const kind = config.kind === 'switch' ? 'switch' : 'outlet';
    const fallbackName = kind === 'switch' ? 'מתג תאורה' : 'שקע חשמל';
    const elec = {
      id,
      kind,
      name: (config.name || '').trim() || fallbackName,
      wall: config.wall || 'west',
      width: Number(config.width) || 10,
      height: Number(config.height) || 10,
      mountHeight: Number(config.mountHeight ?? (kind === 'switch' ? 110 : 40)),
      offset: Number(config.offset) || 0,
    };
    this.clampElectrical(elec);
    this.state.electricals.push(elec);
    this.rebuildRoomWithDoors();
    this.selectElectrical(id);
    this.persistAutosave();
    this.showToast(`נוסף "${elec.name}"`);
  }

  toggleDoorOpen(id) {
    const door = this.state.doors.find((d) => d.id === id);
    if (!door) return;
    door.isOpen = !door.isOpen;
    this.updateCollisions();
    this.updateFixtureHighlights();
    this.renderDoorList();
    this.syncDoorInspector();
    this.persistAutosave();
    this.showToast(door.isOpen ? `נפתחה "${door.name}"` : `נסגרה "${door.name}"`);
  }

  deleteSelectedDoor() {
    if (!this.selectedDoorId) return;
    const idx = this.state.doors.findIndex((d) => d.id === this.selectedDoorId);
    if (idx === -1) return;
    const removed = this.state.doors.splice(idx, 1)[0];
    this.selectedDoorId = null;
    this.rebuildRoomWithDoors();
    this.updateCollisions();
    this.renderDoorList();
    this.syncDoorInspector();
    this.persistAutosave();
    this.showToast(`הוסרה "${removed.name}"`);
  }

  deleteSelectedWindow() {
    if (!this.selectedWindowId) return;
    const idx = this.state.windows.findIndex((w) => w.id === this.selectedWindowId);
    if (idx === -1) return;
    const removed = this.state.windows.splice(idx, 1)[0];
    this.selectedWindowId = null;
    this.rebuildRoomWithDoors();
    this.renderWindowList();
    this.syncWindowInspector();
    this.persistAutosave();
    this.showToast(`הוסר "${removed.name}"`);
  }

  deleteSelectedAC() {
    if (!this.selectedACId) return;
    const idx = this.state.acs.findIndex((a) => a.id === this.selectedACId);
    if (idx === -1) return;
    const removed = this.state.acs.splice(idx, 1)[0];
    this.selectedACId = null;
    this.rebuildRoomWithDoors();
    this.renderACList();
    this.syncACInspector();
    this.persistAutosave();
    this.showToast(`הוסר "${removed.name}"`);
  }

  deleteSelectedAirFilter() {
    if (!this.selectedAirFilterId) return;
    const idx = this.state.airFilters.findIndex((f) => f.id === this.selectedAirFilterId);
    if (idx === -1) return;
    const removed = this.state.airFilters.splice(idx, 1)[0];
    this.selectedAirFilterId = null;
    this.rebuildRoomWithDoors();
    this.renderAirFilterList();
    this.syncAirFilterInspector();
    this.persistAutosave();
    this.showToast(`הוסרה "${removed.name}"`);
  }

  deleteSelectedElectrical() {
    if (!this.selectedElectricalId) return;
    const idx = this.state.electricals.findIndex((e) => e.id === this.selectedElectricalId);
    if (idx === -1) return;
    const removed = this.state.electricals.splice(idx, 1)[0];
    this.selectedElectricalId = null;
    this.rebuildRoomWithDoors();
    this.renderElectricalList();
    this.syncElectricalInspector();
    this.persistAutosave();
    this.showToast(`הוסר "${removed.name}"`);
  }

  addFurnitureItem(config) {
    const id = `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const offset = (this.state.items.length % 5) * 20 - 40;
    const item = {
      id,
      type: config.type,
      name: config.name,
      width: config.width,
      depth: config.depth,
      height: config.height,
      openingSize: config.openingSize || 0,
      doorStyle: config.doorStyle || null,
      color: config.color,
      x: offset,
      z: offset,
      rotation: 0,
      isOpen: false,
    };
    const clamped = clampItemToRoom(item, this.state.room);
    item.x = clamped.x;
    item.z = clamped.z;

    this.state.items.push(item);
    const fObj = new FurnitureObject(item);
    this.furnitureMap.set(id, fObj);
    this.furnitureRoot.add(fObj.group);

    this.selectItem(id);
    this.updateCollisions();
    this.persistAutosave();
    this.showToast(`נוסף "${item.name}" (${item.width}×${item.depth}×${item.height} ס״מ)`);
  }

  rotateSelected(deltaDeg) {
    if (!this.selectedId) return;
    const item = this.state.items.find((i) => i.id === this.selectedId);
    const fObj = this.furnitureMap.get(this.selectedId);
    if (!item || !fObj) return;

    item.rotation = ((item.rotation || 0) + deltaDeg + 360) % 360;
    const clamped = clampItemToRoom(item, this.state.room);
    item.x = clamped.x;
    item.z = clamped.z;

    fObj.syncTransform();
    this.updateCollisions();
    this.syncInspectorPos();
    this.persistAutosave();
  }

  toggleItemOpen(id) {
    const item = this.state.items.find((i) => i.id === id);
    const fObj = this.furnitureMap.get(id);
    if (!item || !fObj || !itemCanOpen(item)) return;

    item.isOpen = !item.isOpen;
    fObj.updateHighlightState();
    this.updateCollisions();
    this.renderFurnitureList();
    this.syncInspector();
    this.persistAutosave();

    let actionText = '';
    if (item.type === 'cabinet') {
      actionText = item.isOpen
        ? `נפתחו דלתות "${item.name}" (פתיחה ${item.openingSize} ס״מ)`
        : `נסגרו דלתות "${item.name}"`;
    } else if (item.type === 'sofa-bed') {
      actionText = item.isOpen
        ? `נפתחה "${item.name}" (+${item.openingSize} ס״מ ← סה״כ ${item.depth + item.openingSize} ס״מ)`
        : `קופלה "${item.name}" למצב ספה`;
    } else {
      actionText = item.isOpen
        ? `נפתח "${item.name}" (+${item.openingSize} ס״מ)`
        : `נסגר "${item.name}"`;
    }
    this.showToast(actionText);
  }

  duplicateSelected() {
    if (!this.selectedId) return;
    const src = this.state.items.find((i) => i.id === this.selectedId);
    if (!src) return;
    const copy = {
      ...src,
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${src.name} (2)`.slice(0, 36),
      x: src.x + 30,
      z: src.z + 30,
      isOpen: false,
    };
    const clamped = clampItemToRoom(copy, this.state.room);
    copy.x = clamped.x;
    copy.z = clamped.z;

    this.state.items.push(copy);
    const fObj = new FurnitureObject(copy);
    this.furnitureMap.set(copy.id, fObj);
    this.furnitureRoot.add(fObj.group);

    this.selectItem(copy.id);
    this.updateCollisions();
    this.persistAutosave();
    this.showToast(`שוכפל "${src.name}"`);
  }

  deleteSelected() {
    if (!this.selectedId) return;
    const id = this.selectedId;
    const idx = this.state.items.findIndex((i) => i.id === id);
    if (idx === -1) return;
    const removed = this.state.items.splice(idx, 1)[0];

    const fObj = this.furnitureMap.get(id);
    if (fObj) {
      fObj.disposeChildren();
      this.furnitureRoot.remove(fObj.group);
      this.furnitureMap.delete(id);
    }

    this.selectedId = null;
    this.updateCollisions();
    this.renderFurnitureList();
    this.syncInspector();
    this.persistAutosave();
    this.showToast(`הוסר "${removed.name}"`);
  }

  updateCollisions() {
    const { collidingIds, blockedZoneItemIds, collidingDoorIds, messages } = detectCollisions(
      this.state.items,
      this.state.room,
      this.state.doors
    );
    this.collidingIds = collidingIds;
    this.blockedZoneItemIds = blockedZoneItemIds;
    this.collidingDoorIds = collidingDoorIds;

    for (const [id, fObj] of this.furnitureMap.entries()) {
      fObj.setColliding(collidingIds.has(id), blockedZoneItemIds.has(id));
    }
    this.updateFixtureHighlights();

    const pill = document.getElementById('status-pill');
    const text = document.getElementById('status-text');
    if (messages.length === 0) {
      pill.classList.remove('status-warn');
      pill.classList.add('status-ok');
      text.textContent = 'סידור תקין';
    } else {
      pill.classList.remove('status-ok');
      pill.classList.add('status-warn');
      text.textContent =
        messages.length === 1
          ? messages[0]
          : `${messages[0]} (+${messages.length - 1} נוספות)`;
    }

    this.renderFurnitureList();
    this.renderDoorList();
  }

  // =========================================================================
  // UI Wiring
  // =========================================================================
  initUI() {
    // Sidebar collapse / expand
    const sidebar = document.getElementById('sidebar');
    const btnExpand = document.getElementById('btn-expand-sidebar');
    document.getElementById('btn-collapse-sidebar').addEventListener('click', () => {
      sidebar.classList.add('collapsed');
      btnExpand.classList.remove('hidden');
      setTimeout(() => this.onResize(), 230);
    });
    btnExpand.addEventListener('click', () => {
      sidebar.classList.remove('collapsed');
      btnExpand.classList.add('hidden');
      setTimeout(() => this.onResize(), 230);
    });

    // Sidebar Tabs
    document.querySelectorAll('.tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.tab').forEach((t) => {
          t.classList.toggle('active', t.dataset.tab === target);
          t.setAttribute('aria-selected', String(t.dataset.tab === target));
        });
        document.querySelectorAll('.tab-panel').forEach((p) => {
          p.classList.toggle('active', p.id === `tab-${target}`);
        });
      });
    });

    // Furniture Type Selector
    document.querySelectorAll('.type-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.selectCreateType(card.dataset.type);
      });
    });
    this.selectCreateType('desk');

    // Auto-update opening helper text & Cabinet default opening swing
    const addWidthEl = document.getElementById('add-width');
    const addDepthEl = document.getElementById('add-depth');
    const addOpeningEl = document.getElementById('add-opening');
    const addDoorStyleEl = document.getElementById('add-door-style');

    const updateOpeningHelper = () => {
      const infoEl = document.getElementById('opening-total-info');
      const openVal = Number(addOpeningEl.value) || 0;
      const depthVal = Number(addDepthEl.value) || 0;
      if (this.activeCreateType === 'cabinet') {
        infoEl.textContent = `מרווח פתיחה קדמי: ${openVal} ס״מ (סה״כ אורך במצב פתוח: ${depthVal + openVal} ס״מ)`;
      } else if (this.activeCreateType === 'sofa-bed') {
        infoEl.textContent = `אורך מיטה פתוחה: ${depthVal} + ${openVal} = ${depthVal + openVal} ס״מ`;
      } else if (this.activeCreateType === 'custom') {
        infoEl.textContent =
          openVal > 0
            ? `לחיצה על הרהיט תפתח מגירה/חזית בעומק ${openVal} ס״מ (סה״כ ${depthVal + openVal} ס״מ)`
            : `השאר 0 לרהיט קבוע ללא פתיחה, או הזן עומק פתיחה בס״מ`;
      }
    };

    addWidthEl.addEventListener('input', () => {
      if (this.activeCreateType === 'cabinet' && !this.openingManuallyEdited) {
        const w = Number(addWidthEl.value) || 100;
        const style = addDoorStyleEl.value;
        addOpeningEl.value = style === 'double' ? Math.round(w / 2) : w;
      }
      updateOpeningHelper();
    });
    addDoorStyleEl.addEventListener('change', () => {
      if (this.activeCreateType === 'cabinet') {
        this.openingManuallyEdited = false;
        const w = Number(addWidthEl.value) || 100;
        addOpeningEl.value = addDoorStyleEl.value === 'double' ? Math.round(w / 2) : w;
      }
      updateOpeningHelper();
    });
    addDepthEl.addEventListener('input', updateOpeningHelper);
    addOpeningEl.addEventListener('input', () => {
      this.openingManuallyEdited = true;
      updateOpeningHelper();
    });

    // Add Furniture Submit
    document.getElementById('add-furniture-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const preset = FURNITURE_PRESETS[this.activeCreateType];
      const name = document.getElementById('add-name').value.trim() || preset.defaultName;
      const width = Math.max(20, Math.min(600, Number(addWidthEl.value) || preset.width));
      const depth = Math.max(20, Math.min(600, Number(addDepthEl.value) || preset.depth));
      const height = Math.max(20, Math.min(400, Number(document.getElementById('add-height').value) || preset.height));
      let openingSize = 0;
      if (preset.supportsOpening) {
        const rawOpen = Number(addOpeningEl.value);
        if (preset.optionalOpening) {
          openingSize = Number.isFinite(rawOpen) ? Math.max(0, Math.min(250, rawOpen)) : 0;
        } else {
          openingSize = Math.max(15, Math.min(250, rawOpen || preset.openingSize));
        }
      }
      const doorStyle = this.activeCreateType === 'cabinet' ? addDoorStyleEl.value : null;

      this.addFurnitureItem({
        type: this.activeCreateType,
        name,
        width,
        depth,
        height,
        openingSize,
        doorStyle,
        color: this.activeCreateColor,
      });
    });

    // Demo & Clear buttons
    document.getElementById('btn-load-demo').addEventListener('click', () => {
      this.state = createDefaultState();
      this.selectedId = null;
      this.applyStateToScene(true);
      this.persistAutosave();
      this.showToast('נטען חדר לדוגמה');
    });

    document.getElementById('btn-clear-room').addEventListener('click', () => {
      this.state.items = [];
      this.selectedId = null;
      this.applyStateToScene(false);
      this.persistAutosave();
      this.showToast('כל הרהיטים הוסרו מהחדר');
    });

    // Room Dimensions live inputs
    const onRoomDimChange = () => {
      const w = Math.max(150, Math.min(1500, Number(document.getElementById('room-width').value) || 420));
      const l = Math.max(150, Math.min(1500, Number(document.getElementById('room-length').value) || 360));
      const h = Math.max(180, Math.min(500, Number(document.getElementById('room-height').value) || 260));
      this.state.room = { width: w, length: l, height: h };
      this.rebuildRoomWithDoors();
      this.floorGrid.rebuild(w, l, this.state.grid.size, this.state.grid.visible);

      for (const item of this.state.items) {
        const clamped = clampItemToRoom(item, this.state.room);
        item.x = clamped.x;
        item.z = clamped.z;
        const fObj = this.furnitureMap.get(item.id);
        if (fObj) fObj.syncTransform();
      }

      this.updateRoomSummary();
      this.syncAllFixtureFormLimits();
      this.syncDoorInspector();
      this.syncWindowInspector();
      this.syncACInspector();
      this.syncAirFilterInspector();
      this.syncElectricalInspector();
      this.updateCollisions();
      this.onResize();
      this.persistAutosave();
    };

    ['room-width', 'room-length', 'room-height'].forEach((id) => {
      document.getElementById(id).addEventListener('change', onRoomDimChange);
      document.getElementById(id).addEventListener('input', onRoomDimChange);
    });

    document.getElementById('toggle-cutaway').addEventListener('change', (e) => {
      this.state.cutawayWalls = e.target.checked;
      this.persistAutosave();
    });

    const setShowLabels = (show) => {
      this.state.showLabels = Boolean(show);
      document.getElementById('toggle-labels').checked = this.state.showLabels;
      const btnLabels = document.getElementById('btn-toggle-labels');
      btnLabels.classList.toggle('active', this.state.showLabels);
      btnLabels.setAttribute('aria-pressed', String(this.state.showLabels));
      this.labelOverlay.classList.toggle('hidden', !this.state.showLabels);
      if (!this.state.showLabels) {
        this.labelOverlay.innerHTML = '';
      }
      this.persistAutosave();
    };

    document.getElementById('toggle-labels').addEventListener('change', (e) => setShowLabels(e.target.checked));
    document.getElementById('btn-toggle-labels').addEventListener('click', () => setShowLabels(!this.state.showLabels));

    // Synchronized Floor Grid Controls (Sidebar + Bottom Bar Scrollbar)
    const setGridVisible = (vis) => {
      this.state.grid.visible = vis;
      this.floorGrid.setVisible(vis);
      document.getElementById('toggle-grid').checked = vis;
      document.getElementById('toggle-grid-quick').checked = vis;
      this.persistAutosave();
    };

    const setGridSnap = (snap) => {
      this.state.grid.snap = snap;
      document.getElementById('toggle-snap').checked = snap;
      document.getElementById('toggle-snap-quick').checked = snap;
      this.persistAutosave();
    };

    const setGridSize = (sizeCm) => {
      const clamped = Math.max(10, Math.min(100, Number(sizeCm) || 50));
      this.state.grid.size = clamped;
      document.getElementById('grid-scale-sidebar').value = clamped;
      document.getElementById('grid-scale-quick').value = clamped;
      document.getElementById('grid-size-label').textContent = `${clamped} ס״מ`;
      document.getElementById('grid-size-quick').textContent = `${clamped} ס״מ`;
      this.floorGrid.rebuild(this.state.room.width, this.state.room.length, clamped, this.state.grid.visible);
      this.persistAutosave();
    };

    document.getElementById('toggle-grid').addEventListener('change', (e) => setGridVisible(e.target.checked));
    document.getElementById('toggle-grid-quick').addEventListener('change', (e) => setGridVisible(e.target.checked));
    document.getElementById('toggle-snap').addEventListener('change', (e) => setGridSnap(e.target.checked));
    document.getElementById('toggle-snap-quick').addEventListener('change', (e) => setGridSnap(e.target.checked));
    document.getElementById('grid-scale-sidebar').addEventListener('input', (e) => setGridSize(e.target.value));
    document.getElementById('grid-scale-quick').addEventListener('input', (e) => setGridSize(e.target.value));

    // Top Toolbar Controls
    document.getElementById('btn-view-2d').addEventListener('click', () => this.setViewMode('2d'));
    document.getElementById('btn-view-3d').addEventListener('click', () => this.setViewMode('3d'));
    document.getElementById('btn-reset-camera').addEventListener('click', () => this.resetCamera());
    document.getElementById('btn-quick-snapshot').addEventListener('click', () => {
      const snap = saveSnapshot('', this.state);
      this.renderSnapshotsList();
      this.showToast(`נשמר מצב "${snap.name}"`);
    });

    // Inspector Controls
    document.getElementById('btn-close-inspector').addEventListener('click', () => this.selectItem(null));
    document.getElementById('btn-rotate-ccw').addEventListener('click', () => this.rotateSelected(90));
    document.getElementById('btn-rotate-cw').addEventListener('click', () => this.rotateSelected(-90));
    document.getElementById('btn-toggle-open').addEventListener('click', () => {
      if (this.selectedId) this.toggleItemOpen(this.selectedId);
    });
    document.getElementById('btn-duplicate-item').addEventListener('click', () => this.duplicateSelected());
    document.getElementById('btn-delete-item').addEventListener('click', () => this.deleteSelected());

    // Live rename in Inspector
    document.getElementById('insp-name-input').addEventListener('input', (e) => {
      if (!this.selectedId) return;
      const item = this.state.items.find((i) => i.id === this.selectedId);
      if (!item) return;
      item.name = e.target.value.trim() || FURNITURE_PRESETS[item.type].label;
      this.renderFurnitureList();
      this.updateCollisions();
      this.persistAutosave();
    });

    const onInspectorDimEdit = () => {
      if (!this.selectedId) return;
      const item = this.state.items.find((i) => i.id === this.selectedId);
      const fObj = this.furnitureMap.get(this.selectedId);
      if (!item || !fObj) return;

      item.width = Math.max(20, Math.min(600, Number(document.getElementById('insp-width').value) || item.width));
      item.depth = Math.max(20, Math.min(600, Number(document.getElementById('insp-depth').value) || item.depth));
      item.height = Math.max(20, Math.min(400, Number(document.getElementById('insp-height').value) || item.height));
      if (item.type === 'cabinet' || item.type === 'sofa-bed' || item.type === 'custom') {
        const rawOpen = Number(document.getElementById('insp-opening').value);
        if (item.type === 'custom') {
          item.openingSize = Number.isFinite(rawOpen) ? Math.max(0, Math.min(250, rawOpen)) : 0;
          if (item.openingSize === 0) item.isOpen = false;
        } else {
          item.openingSize = Math.max(15, Math.min(250, rawOpen || item.openingSize));
        }
      }

      const clamped = clampItemToRoom(item, this.state.room);
      item.x = clamped.x;
      item.z = clamped.z;
      fObj.rebuildGeometry();
      fObj.syncTransform();
      this.updateCollisions();
      this.syncInspector();
      this.persistAutosave();
    };

    ['insp-width', 'insp-depth', 'insp-height', 'insp-opening'].forEach((id) => {
      document.getElementById(id).addEventListener('change', onInspectorDimEdit);
    });

    // Doors Tab Form
    const doorWallEl = document.getElementById('door-wall');
    const doorWidthEl = document.getElementById('door-width');
    const doorHeightEl = document.getElementById('door-height');
    const doorOffsetEl = document.getElementById('door-offset');
    const doorOffsetSliderEl = document.getElementById('door-offset-slider');

    doorWallEl.addEventListener('change', () => this.syncDoorFormLimits());
    doorWidthEl.addEventListener('input', () => this.syncDoorFormLimits());
    doorOffsetEl.addEventListener('input', () => {
      const val = Math.max(0, Number(doorOffsetEl.value) || 0);
      doorOffsetSliderEl.value = val;
    });
    doorOffsetSliderEl.addEventListener('input', () => {
      doorOffsetEl.value = doorOffsetSliderEl.value;
    });

    document.getElementById('add-door-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.addDoor({
        name: document.getElementById('door-name').value,
        wall: doorWallEl.value,
        width: Number(doorWidthEl.value) || 80,
        height: Number(doorHeightEl.value) || 205,
        offset: Number(doorOffsetEl.value) || 0,
        openDir: document.getElementById('door-open-dir').value,
        hinge: document.getElementById('door-hinge').value,
      });
    });

    // Door Inspector Controls
    document.getElementById('btn-close-door-inspector').addEventListener('click', () => this.selectDoor(null));
    document.getElementById('btn-door-toggle-open').addEventListener('click', () => {
      if (this.selectedDoorId) this.toggleDoorOpen(this.selectedDoorId);
    });
    document.getElementById('btn-delete-door').addEventListener('click', () => this.deleteSelectedDoor());

    document.getElementById('door-insp-name').addEventListener('input', (e) => {
      const door = this.state.doors.find((d) => d.id === this.selectedDoorId);
      if (!door) return;
      door.name = e.target.value.trim() || 'דלת';
      this.renderDoorList();
      this.updateCollisions();
      this.persistAutosave();
    });

    const onDoorInspectorEdit = () => {
      const door = this.state.doors.find((d) => d.id === this.selectedDoorId);
      if (!door) return;
      door.wall = document.getElementById('door-insp-wall').value;
      door.width = Number(document.getElementById('door-insp-width').value) || door.width;
      door.height = Number(document.getElementById('door-insp-height').value) || door.height;
      door.offset = Number(document.getElementById('door-insp-offset-slider').value) || 0;
      door.openDir = document.getElementById('door-insp-open-dir').value;
      door.hinge = document.getElementById('door-insp-hinge').value;

      this.rebuildRoomWithDoors();
      this.syncDoorInspector();
      this.updateCollisions();
      this.persistAutosave();
    };

    ['door-insp-wall', 'door-insp-width', 'door-insp-height', 'door-insp-open-dir', 'door-insp-hinge'].forEach(
      (id) => document.getElementById(id).addEventListener('change', onDoorInspectorEdit)
    );
    document.getElementById('door-insp-offset-slider').addEventListener('input', onDoorInspectorEdit);

    // Wall Fixtures Sub-tabs (Door / Window / AC)
    document.querySelectorAll('.sub-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.fixture;
        document.querySelectorAll('.sub-tab').forEach((t) => t.classList.toggle('active', t.dataset.fixture === target));
        document.querySelectorAll('.fixture-panel').forEach((p) => {
          p.classList.toggle('active', p.id === `fixture-panel-${target}`);
        });
      });
    });

    // Window Form
    const winWallEl = document.getElementById('win-wall');
    const winWidthEl = document.getElementById('win-width');
    const winHeightEl = document.getElementById('win-height');
    const winSillEl = document.getElementById('win-sill');
    const winOffsetEl = document.getElementById('win-offset');
    const winOffsetSliderEl = document.getElementById('win-offset-slider');

    winWallEl.addEventListener('change', () => this.syncWindowFormLimits());
    winWidthEl.addEventListener('input', () => this.syncWindowFormLimits());
    winOffsetEl.addEventListener('input', () => {
      winOffsetSliderEl.value = Math.max(0, Number(winOffsetEl.value) || 0);
    });
    winOffsetSliderEl.addEventListener('input', () => {
      winOffsetEl.value = winOffsetSliderEl.value;
    });

    document.getElementById('add-window-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.addWindow({
        name: document.getElementById('win-name').value,
        wall: winWallEl.value,
        width: Number(winWidthEl.value) || 140,
        height: Number(winHeightEl.value) || 115,
        sillHeight: Number(winSillEl.value ?? 90),
        offset: Number(winOffsetEl.value) || 0,
      });
    });

    // Window Inspector
    document.getElementById('btn-close-win-inspector').addEventListener('click', () => this.selectWindow(null));
    document.getElementById('btn-delete-window').addEventListener('click', () => this.deleteSelectedWindow());

    document.getElementById('win-insp-name').addEventListener('input', (e) => {
      const win = this.state.windows.find((w) => w.id === this.selectedWindowId);
      if (!win) return;
      win.name = e.target.value.trim() || 'חלון';
      this.renderWindowList();
      this.persistAutosave();
    });

    const onWindowInspectorEdit = () => {
      const win = this.state.windows.find((w) => w.id === this.selectedWindowId);
      if (!win) return;
      win.wall = document.getElementById('win-insp-wall').value;
      win.width = Number(document.getElementById('win-insp-width').value) || win.width;
      win.height = Number(document.getElementById('win-insp-height').value) || win.height;
      win.sillHeight = Number(document.getElementById('win-insp-sill').value ?? win.sillHeight);
      win.offset = Number(document.getElementById('win-insp-offset-slider').value) || 0;

      this.rebuildRoomWithDoors();
      this.syncWindowInspector();
      this.renderWindowList();
      this.persistAutosave();
    };

    ['win-insp-wall', 'win-insp-width', 'win-insp-height', 'win-insp-sill'].forEach((id) =>
      document.getElementById(id).addEventListener('change', onWindowInspectorEdit)
    );
    document.getElementById('win-insp-offset-slider').addEventListener('input', onWindowInspectorEdit);

    // AC Form
    const acWallEl = document.getElementById('ac-wall');
    const acWidthEl = document.getElementById('ac-width');
    const acHeightEl = document.getElementById('ac-height');
    const acDepthEl = document.getElementById('ac-depth');
    const acMountEl = document.getElementById('ac-mount-height');
    const acOffsetEl = document.getElementById('ac-offset');
    const acOffsetSliderEl = document.getElementById('ac-offset-slider');

    acWallEl.addEventListener('change', () => this.syncACFormLimits());
    acWidthEl.addEventListener('input', () => this.syncACFormLimits());
    acOffsetEl.addEventListener('input', () => {
      acOffsetSliderEl.value = Math.max(0, Number(acOffsetEl.value) || 0);
    });
    acOffsetSliderEl.addEventListener('input', () => {
      acOffsetEl.value = acOffsetSliderEl.value;
    });

    document.getElementById('add-ac-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.addAC({
        name: document.getElementById('ac-name').value,
        wall: acWallEl.value,
        width: Number(acWidthEl.value) || 75,
        height: Number(acHeightEl.value) || 26,
        depth: Number(acDepthEl.value) || 20,
        mountHeight: Number(acMountEl.value ?? 220),
        offset: Number(acOffsetEl.value) || 0,
      });
    });

    // AC Inspector
    document.getElementById('btn-close-ac-inspector').addEventListener('click', () => this.selectAC(null));
    document.getElementById('btn-delete-ac').addEventListener('click', () => this.deleteSelectedAC());

    document.getElementById('ac-insp-name').addEventListener('input', (e) => {
      const ac = this.state.acs.find((a) => a.id === this.selectedACId);
      if (!ac) return;
      ac.name = e.target.value.trim() || 'מזגן';
      this.renderACList();
      this.persistAutosave();
    });

    const onACInspectorEdit = () => {
      const ac = this.state.acs.find((a) => a.id === this.selectedACId);
      if (!ac) return;
      ac.wall = document.getElementById('ac-insp-wall').value;
      ac.width = Number(document.getElementById('ac-insp-width').value) || ac.width;
      ac.height = Number(document.getElementById('ac-insp-height').value) || ac.height;
      ac.depth = Number(document.getElementById('ac-insp-depth').value) || ac.depth;
      ac.mountHeight = Number(document.getElementById('ac-insp-mount').value ?? ac.mountHeight);
      ac.offset = Number(document.getElementById('ac-insp-offset-slider').value) || 0;

      this.rebuildRoomWithDoors();
      this.syncACInspector();
      this.renderACList();
      this.persistAutosave();
    };

    ['ac-insp-wall', 'ac-insp-width', 'ac-insp-height', 'ac-insp-depth', 'ac-insp-mount'].forEach((id) =>
      document.getElementById(id).addEventListener('change', onACInspectorEdit)
    );
    document.getElementById('ac-insp-offset-slider').addEventListener('input', onACInspectorEdit);

    // Air Filter Form (Unrestricted Size)
    const afWallEl = document.getElementById('af-wall');
    const afWidthEl = document.getElementById('af-width');
    const afHeightEl = document.getElementById('af-height');
    const afDepthEl = document.getElementById('af-depth');
    const afMountEl = document.getElementById('af-mount-height');
    const afOffsetEl = document.getElementById('af-offset');
    const afOffsetSliderEl = document.getElementById('af-offset-slider');

    afWallEl.addEventListener('change', () => this.syncAirFilterFormLimits());
    afWidthEl.addEventListener('input', () => this.syncAirFilterFormLimits());
    afOffsetEl.addEventListener('input', () => {
      afOffsetSliderEl.value = Math.max(0, Number(afOffsetEl.value) || 0);
    });
    afOffsetSliderEl.addEventListener('input', () => {
      afOffsetEl.value = afOffsetSliderEl.value;
    });

    document.getElementById('add-air-filter-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.addAirFilter({
        name: document.getElementById('af-name').value,
        wall: afWallEl.value,
        width: Number(afWidthEl.value) || 50,
        height: Number(afHeightEl.value) || 36,
        depth: Number(afDepthEl.value) || 24,
        mountHeight: Number(afMountEl.value ?? 210),
        offset: Number(afOffsetEl.value) || 0,
      });
    });

    // Air Filter Inspector
    document.getElementById('btn-close-af-inspector').addEventListener('click', () => this.selectAirFilter(null));
    document.getElementById('btn-delete-af').addEventListener('click', () => this.deleteSelectedAirFilter());

    document.getElementById('af-insp-name').addEventListener('input', (e) => {
      const af = this.state.airFilters.find((f) => f.id === this.selectedAirFilterId);
      if (!af) return;
      af.name = e.target.value.trim() || 'יחידת סינון אוויר';
      this.renderAirFilterList();
      this.persistAutosave();
    });

    const onAirFilterInspectorEdit = () => {
      const af = this.state.airFilters.find((f) => f.id === this.selectedAirFilterId);
      if (!af) return;
      af.wall = document.getElementById('af-insp-wall').value;
      af.width = Number(document.getElementById('af-insp-width').value) || af.width;
      af.height = Number(document.getElementById('af-insp-height').value) || af.height;
      af.depth = Number(document.getElementById('af-insp-depth').value) || af.depth;
      af.mountHeight = Number(document.getElementById('af-insp-mount').value ?? af.mountHeight);
      af.offset = Number(document.getElementById('af-insp-offset-slider').value) || 0;

      this.rebuildRoomWithDoors();
      this.syncAirFilterInspector();
      this.renderAirFilterList();
      this.persistAutosave();
    };

    ['af-insp-wall', 'af-insp-width', 'af-insp-height', 'af-insp-depth', 'af-insp-mount'].forEach((id) =>
      document.getElementById(id).addEventListener('change', onAirFilterInspectorEdit)
    );
    document.getElementById('af-insp-offset-slider').addEventListener('input', onAirFilterInspectorEdit);

    // Electrical Form (Switches & Power Outlets)
    const elecKindEl = document.getElementById('elec-kind');
    const elecNameEl = document.getElementById('elec-name');
    const elecWallEl = document.getElementById('elec-wall');
    const elecWidthEl = document.getElementById('elec-width');
    const elecHeightEl = document.getElementById('elec-height');
    const elecMountEl = document.getElementById('elec-mount-height');
    const elecOffsetEl = document.getElementById('elec-offset');
    const elecOffsetSliderEl = document.getElementById('elec-offset-slider');

    elecKindEl.addEventListener('change', () => {
      const isSw = elecKindEl.value === 'switch';
      if (elecNameEl.value === 'מתג תאורה' || elecNameEl.value === 'שקע חשמל' || !elecNameEl.value.trim()) {
        elecNameEl.value = isSw ? 'מתג תאורה' : 'שקע חשמל';
      }
      elecMountEl.value = isSw ? '110' : '40';
    });

    elecWallEl.addEventListener('change', () => this.syncElectricalFormLimits());
    elecWidthEl.addEventListener('input', () => this.syncElectricalFormLimits());
    elecOffsetEl.addEventListener('input', () => {
      elecOffsetSliderEl.value = Math.max(0, Number(elecOffsetEl.value) || 0);
    });
    elecOffsetSliderEl.addEventListener('input', () => {
      elecOffsetEl.value = elecOffsetSliderEl.value;
    });

    document.getElementById('add-electrical-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.addElectrical({
        kind: elecKindEl.value,
        name: elecNameEl.value,
        wall: elecWallEl.value,
        width: Number(elecWidthEl.value) || 10,
        height: Number(elecHeightEl.value) || 10,
        mountHeight: Number(elecMountEl.value ?? 110),
        offset: Number(elecOffsetEl.value) || 0,
      });
    });

    // Electrical Inspector
    document.getElementById('btn-close-elec-inspector').addEventListener('click', () => this.selectElectrical(null));
    document.getElementById('btn-delete-elec').addEventListener('click', () => this.deleteSelectedElectrical());

    document.getElementById('elec-insp-name').addEventListener('input', (e) => {
      const el = this.state.electricals.find((x) => x.id === this.selectedElectricalId);
      if (!el) return;
      el.name = e.target.value.trim() || (el.kind === 'switch' ? 'מתג תאורה' : 'שקע חשמל');
      this.renderElectricalList();
      this.persistAutosave();
    });

    const onElectricalInspectorEdit = (source = 'field') => {
      const el = this.state.electricals.find((x) => x.id === this.selectedElectricalId);
      if (!el) return;
      el.kind = document.getElementById('elec-insp-kind').value === 'switch' ? 'switch' : 'outlet';
      el.wall = document.getElementById('elec-insp-wall').value;

      const wVal = Number(document.getElementById('elec-insp-width').value);
      const hVal = Number(document.getElementById('elec-insp-height').value);
      if (Number.isFinite(wVal) && wVal >= 4) el.width = wVal;
      if (Number.isFinite(hVal) && hVal >= 4) el.height = hVal;

      if (source === 'mount-slider') {
        el.mountHeight = Number(document.getElementById('elec-insp-mount-slider').value) || el.mountHeight;
        document.getElementById('elec-insp-mount').value = el.mountHeight;
      } else {
        const mVal = Number(document.getElementById('elec-insp-mount').value);
        if (Number.isFinite(mVal) && mVal >= 5) el.mountHeight = mVal;
      }

      if (source === 'offset-slider') {
        el.offset = Number(document.getElementById('elec-insp-offset-slider').value) || 0;
        document.getElementById('elec-insp-offset').value = el.offset;
      } else {
        const oVal = Number(document.getElementById('elec-insp-offset').value);
        if (Number.isFinite(oVal) && oVal >= 0) el.offset = oVal;
      }

      this.rebuildRoomWithDoors();
      this.syncElectricalInspector(source);
      this.renderElectricalList();
      this.persistAutosave();
    };

    ['elec-insp-kind', 'elec-insp-wall'].forEach((id) =>
      document.getElementById(id).addEventListener('change', () => onElectricalInspectorEdit('select'))
    );
    ['elec-insp-width', 'elec-insp-height', 'elec-insp-mount', 'elec-insp-offset'].forEach((id) => {
      document.getElementById(id).addEventListener('input', () => onElectricalInspectorEdit('number'));
      document.getElementById(id).addEventListener('change', () => onElectricalInspectorEdit('field'));
    });
    document.getElementById('elec-insp-mount-slider').addEventListener('input', () => onElectricalInspectorEdit('mount-slider'));
    document.getElementById('elec-insp-offset-slider').addEventListener('input', () => onElectricalInspectorEdit('offset-slider'));

    // Snapshots Tab
    document.getElementById('snapshot-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('snapshot-name');
      const snap = saveSnapshot(input.value, this.state);
      input.value = '';
      this.renderSnapshotsList();
      this.showToast(`נשמר מצב "${snap.name}"`);
    });

    document.getElementById('btn-export-json').addEventListener('click', () => {
      const dateStr = new Date().toISOString().slice(0, 10);
      downloadStateJson(this.state, `room-plan-${dateStr}.json`);
      this.showToast('קובץ השמירה יוצא בהצלחה');
    });

    const importInput = document.getElementById('import-file-input');
    document.getElementById('btn-import-json').addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = validateState(JSON.parse(text));
        if (!parsed) throw new Error('Invalid snapshot');
        this.state = parsed;
        this.selectedId = null;
        this.applyStateToScene(true);
        this.persistAutosave();
        this.showToast(`נטען הקובץ "${file.name}"`);
      } catch {
        this.showToast('לא ניתן לייבא את הקובץ — פורמט JSON לא תקין');
      } finally {
        importInput.value = '';
      }
    });

    document.getElementById('btn-copy-link').addEventListener('click', async () => {
      const hash = encodeStateToHash(this.state);
      const url = `${window.location.origin}${window.location.pathname}${hash}`;
      window.history.replaceState(null, '', hash);
      try {
        await navigator.clipboard.writeText(url);
        this.showToast('הקישור לשיתוף הועתק ללוח!');
      } catch {
        this.showToast('הקישור עודכן בשורת הכתובת — ניתן להעתיק אותו');
      }
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'r' || e.key === 'R' || e.key === 'ר') {
        e.preventDefault();
        this.rotateSelected(e.shiftKey ? 90 : -90);
      } else if (e.key === 'v' || e.key === 'V' || e.key === 'ה') {
        e.preventDefault();
        this.setViewMode(this.state.viewMode === '2d' ? '3d' : '2d');
      } else if (e.key === ' ' && this.selectedId) {
        const item = this.state.items.find((i) => i.id === this.selectedId);
        if (itemCanOpen(item)) {
          e.preventDefault();
          this.toggleItemOpen(this.selectedId);
        }
      } else if (e.key === ' ' && this.selectedDoorId) {
        e.preventDefault();
        this.toggleDoorOpen(this.selectedDoorId);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (this.selectedId) {
          e.preventDefault();
          this.deleteSelected();
        } else if (this.selectedDoorId) {
          e.preventDefault();
          this.deleteSelectedDoor();
        } else if (this.selectedWindowId) {
          e.preventDefault();
          this.deleteSelectedWindow();
        } else if (this.selectedACId) {
          e.preventDefault();
          this.deleteSelectedAC();
        } else if (this.selectedAirFilterId) {
          e.preventDefault();
          this.deleteSelectedAirFilter();
        } else if (this.selectedElectricalId) {
          e.preventDefault();
          this.deleteSelectedElectrical();
        }
      } else if (e.key === 'Escape') {
        this.clearAllSelections();
      }
    });
  }

  selectCreateType(type) {
    const preset = FURNITURE_PRESETS[type];
    if (!preset) return;
    this.activeCreateType = type;
    this.activeCreateColor = preset.defaultColor;
    this.openingManuallyEdited = false;

    document.querySelectorAll('.type-card').forEach((c) => {
      c.classList.toggle('active', c.dataset.type === type);
    });

    const nameInput = document.getElementById('add-name');
    nameInput.value = preset.defaultName;
    if (type === 'custom') {
      nameInput.focus();
      nameInput.select();
    }

    document.getElementById('add-width').value = preset.width;
    document.getElementById('add-depth').value = preset.depth;
    document.getElementById('add-height').value = preset.height;

    const openingBox = document.getElementById('opening-settings');
    const doorStyleWrap = document.getElementById('door-style-wrap');
    const openingInput = document.getElementById('add-opening');

    if (preset.supportsOpening) {
      openingBox.classList.remove('hidden');
      document.getElementById('opening-label').textContent = preset.openingTitle;
      document.getElementById('add-opening-field-label').innerHTML = `${preset.openingFieldLabel} <span class="unit">ס״מ</span>`;
      openingInput.value = preset.openingSize;
      openingInput.min = preset.optionalOpening ? '0' : '15';
      doorStyleWrap.classList.toggle('hidden', type !== 'cabinet');

      if (type === 'cabinet') {
        document.getElementById('add-door-style').value = preset.doorStyle;
        document.getElementById('opening-total-info').textContent =
          `מרווח פתיחה קדמי: ${preset.openingSize} ס״מ (סה״כ אורך במצב פתוח: ${preset.depth + preset.openingSize} ס״מ)`;
      } else if (type === 'sofa-bed') {
        document.getElementById('opening-total-info').textContent =
          `אורך מיטה פתוחה: ${preset.depth} + ${preset.openingSize} = ${preset.depth + preset.openingSize} ס״מ`;
      } else {
        document.getElementById('opening-total-info').textContent =
          `השאר 0 לרהיט קבוע ללא פתיחה, או הזן עומק פתיחה בס״מ`;
      }
    } else {
      openingBox.classList.add('hidden');
    }

    // Color swatches
    const swatchContainer = document.getElementById('add-color-swatches');
    swatchContainer.innerHTML = '';
    for (const color of preset.colors) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `swatch ${color === this.activeCreateColor ? 'active' : ''}`;
      btn.style.backgroundColor = color;
      btn.title = color;
      btn.addEventListener('click', () => {
        this.activeCreateColor = color;
        swatchContainer.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
        btn.classList.add('active');
      });
      swatchContainer.appendChild(btn);
    }
  }

  syncRoomAndGridUI() {
    document.getElementById('room-width').value = this.state.room.width;
    document.getElementById('room-length').value = this.state.room.length;
    document.getElementById('room-height').value = this.state.room.height;
    document.getElementById('toggle-cutaway').checked = this.state.cutawayWalls;
    document.getElementById('toggle-labels').checked = this.state.showLabels;
    const btnLabels = document.getElementById('btn-toggle-labels');
    btnLabels.classList.toggle('active', this.state.showLabels);
    btnLabels.setAttribute('aria-pressed', String(this.state.showLabels));
    this.labelOverlay.classList.toggle('hidden', !this.state.showLabels);
    if (!this.state.showLabels) {
      this.labelOverlay.innerHTML = '';
    }

    document.getElementById('toggle-grid').checked = this.state.grid.visible;
    document.getElementById('toggle-grid-quick').checked = this.state.grid.visible;
    document.getElementById('toggle-snap').checked = this.state.grid.snap;
    document.getElementById('toggle-snap-quick').checked = this.state.grid.snap;
    document.getElementById('grid-scale-sidebar').value = this.state.grid.size;
    document.getElementById('grid-scale-quick').value = this.state.grid.size;
    document.getElementById('grid-size-label').textContent = `${this.state.grid.size} ס״מ`;
    document.getElementById('grid-size-quick').textContent = `${this.state.grid.size} ס״מ`;

    this.updateRoomSummary();
  }

  updateRoomSummary() {
    const { width, length, height } = this.state.room;
    const area = ((width / 100) * (length / 100)).toFixed(1);
    document.getElementById('room-summary').textContent =
      `רוחב ${(width / 100).toFixed(2)} מ׳ × אורך ${(length / 100).toFixed(2)} מ׳ × גובה ${(height / 100).toFixed(2)} מ׳ • ${area} מ״ר`;
  }

  renderFurnitureList() {
    const listEl = document.getElementById('furniture-list');
    document.getElementById('item-count').textContent = String(this.state.items.length);

    if (this.state.items.length === 0) {
      listEl.innerHTML = `<div class="empty-state">אין עדיין רהיטים בחדר.<br/>בחר רהיט למעלה ולחץ על ״הוסף לחדר״.</div>`;
      return;
    }

    listEl.innerHTML = '';
    for (const item of this.state.items) {
      const row = document.createElement('div');
      row.className = 'item-row';
      if (item.id === this.selectedId) row.classList.add('selected');
      if (this.collidingIds.has(item.id) || this.blockedZoneItemIds.has(item.id)) row.classList.add('colliding');

      const openTag =
        item.isOpen && itemCanOpen(item)
          ? `<span class="item-badge-open">פתוח</span>`
          : '';

      row.innerHTML = `
        <div class="item-row-left">
          <span class="item-color-dot" style="background:${item.color}"></span>
          <div class="item-meta">
            <div class="item-name">${this.escapeHtml(item.name)}</div>
            <div class="item-dims">${item.width}×${item.depth}×${item.height} ס״מ${item.openingSize ? ` • פתיחה ${item.openingSize}+` : ''}</div>
          </div>
        </div>
        ${openTag}
      `;
      row.addEventListener('click', () => this.selectItem(item.id));
      listEl.appendChild(row);
    }
  }

  syncInspector() {
    const insp = document.getElementById('inspector');
    const item = this.state.items.find((i) => i.id === this.selectedId);
    if (!item) {
      insp.classList.add('hidden');
      return;
    }

    insp.classList.remove('hidden');
    const preset = FURNITURE_PRESETS[item.type] || FURNITURE_PRESETS.custom;
    document.getElementById('insp-type').textContent = preset.label;
    const nameInput = document.getElementById('insp-name-input');
    if (document.activeElement !== nameInput) {
      nameInput.value = item.name;
    }
    document.getElementById('insp-width').value = item.width;
    document.getElementById('insp-depth').value = item.depth;
    document.getElementById('insp-height').value = item.height;

    const btnOpen = document.getElementById('btn-toggle-open');
    const openingWrap = document.getElementById('insp-opening-wrap');
    const openingInput = document.getElementById('insp-opening');

    if (itemCanOpen(item)) {
      btnOpen.classList.remove('hidden');
      if (item.type === 'cabinet') {
        btnOpen.textContent = item.isOpen ? 'סגור דלתות' : 'פתח דלתות';
      } else if (item.type === 'sofa-bed') {
        btnOpen.textContent = item.isOpen ? 'קפל לספה' : 'פתח למיטה';
      } else {
        btnOpen.textContent = item.isOpen ? 'סגור' : 'פתח';
      }
    } else {
      btnOpen.classList.add('hidden');
    }

    if (preset.supportsOpening) {
      openingWrap.classList.remove('hidden');
      document.getElementById('insp-opening-label').textContent = `${preset.openingFieldLabel} (ס״מ)`;
      openingInput.min = preset.optionalOpening ? '0' : '15';
      openingInput.value = item.openingSize || 0;
    } else {
      openingWrap.classList.add('hidden');
    }

    this.syncInspectorPos();
  }

  syncInspectorPos() {
    const item = this.state.items.find((i) => i.id === this.selectedId);
    if (!item) return;
    const fromLeft = Math.round(item.x + this.state.room.width / 2);
    const fromTop = Math.round(item.z + this.state.room.length / 2);
    document.getElementById('insp-pos').textContent = `מיקום: X ${fromLeft} ס״מ, Z ${fromTop} ס״מ • ${item.rotation}°`;
  }

  syncAllFixtureFormLimits() {
    this.syncDoorFormLimits();
    this.syncWindowFormLimits();
    this.syncACFormLimits();
    this.syncAirFilterFormLimits();
    this.syncElectricalFormLimits();
  }

  syncDoorFormLimits() {
    const wall = document.getElementById('door-wall').value;
    const wallLen = getWallLengthCm(wall, this.state.room);
    const widthInput = document.getElementById('door-width');
    const heightInput = document.getElementById('door-height');
    const offsetInput = document.getElementById('door-offset');
    const offsetSlider = document.getElementById('door-offset-slider');

    const dw = Math.max(50, Math.min(wallLen - 10, Number(widthInput.value) || 80));
    const maxOffset = Math.max(0, wallLen - dw);
    const maxHeight = Math.max(140, this.state.room.height - 5);

    heightInput.max = String(maxHeight);
    offsetInput.max = String(maxOffset);
    offsetSlider.max = String(maxOffset);
    document.getElementById('door-offset-max-label').textContent = `עד ${maxOffset} ס״מ`;

    const clampedOffset = Math.max(0, Math.min(maxOffset, Number(offsetInput.value) || 0));
    offsetInput.value = String(clampedOffset);
    offsetSlider.value = String(clampedOffset);
  }

  syncWindowFormLimits() {
    const wall = document.getElementById('win-wall').value;
    const wallLen = getWallLengthCm(wall, this.state.room);
    const widthInput = document.getElementById('win-width');
    const offsetInput = document.getElementById('win-offset');
    const offsetSlider = document.getElementById('win-offset-slider');

    const ww = Math.max(40, Math.min(wallLen - 10, Number(widthInput.value) || 140));
    const maxOffset = Math.max(0, wallLen - ww);

    offsetInput.max = String(maxOffset);
    offsetSlider.max = String(maxOffset);
    document.getElementById('win-offset-max-label').textContent = `עד ${maxOffset} ס״מ`;

    const clampedOffset = Math.max(0, Math.min(maxOffset, Number(offsetInput.value) || 0));
    offsetInput.value = String(clampedOffset);
    offsetSlider.value = String(clampedOffset);
  }

  syncACFormLimits() {
    const wall = document.getElementById('ac-wall').value;
    const wallLen = getWallLengthCm(wall, this.state.room);
    const widthInput = document.getElementById('ac-width');
    const offsetInput = document.getElementById('ac-offset');
    const offsetSlider = document.getElementById('ac-offset-slider');

    const aw = Math.max(50, Math.min(wallLen - 10, Number(widthInput.value) || 75));
    const maxOffset = Math.max(0, wallLen - aw);

    offsetInput.max = String(maxOffset);
    offsetSlider.max = String(maxOffset);
    document.getElementById('ac-offset-max-label').textContent = `עד ${maxOffset} ס״מ`;

    const clampedOffset = Math.max(0, Math.min(maxOffset, Number(offsetInput.value) || 0));
    offsetInput.value = String(clampedOffset);
    offsetSlider.value = String(clampedOffset);
  }

  renderWindowList() {
    const listEl = document.getElementById('window-list');
    document.getElementById('window-count').textContent = String(this.state.windows.length);

    if (this.state.windows.length === 0) {
      listEl.innerHTML = `<div class="empty-state">אין עדיין חלונות בחדר.<br/>בחר קיר ומידות למעלה ולחץ על ״הוסף חלון״.</div>`;
      return;
    }

    const wallLabelMap = Object.fromEntries(WALL_OPTIONS.map((w) => [w.id, w.label]));
    listEl.innerHTML = '';
    for (const win of this.state.windows) {
      const row = document.createElement('div');
      row.className = 'item-row';
      if (win.id === this.selectedWindowId) row.classList.add('selected');
      const wallName = wallLabelMap[win.wall] || win.wall;

      row.innerHTML = `
        <div class="item-row-left">
          <span class="item-color-dot" style="background:#38bdf8"></span>
          <div class="item-meta">
            <div class="item-name">${this.escapeHtml(win.name || 'חלון')}</div>
            <div class="item-dims">${wallName} • ${win.width}×${win.height} ס״מ • מיקום ${win.offset} ס״מ</div>
          </div>
        </div>
      `;
      row.addEventListener('click', () => this.selectWindow(win.id));
      listEl.appendChild(row);
    }
  }

  syncWindowInspector() {
    const insp = document.getElementById('window-inspector');
    const win = this.state.windows.find((w) => w.id === this.selectedWindowId);
    if (!win) {
      insp.classList.add('hidden');
      return;
    }

    insp.classList.remove('hidden');
    const nameInput = document.getElementById('win-insp-name');
    if (document.activeElement !== nameInput) nameInput.value = win.name || 'חלון';
    document.getElementById('win-insp-wall').value = win.wall;
    document.getElementById('win-insp-width').value = win.width;
    document.getElementById('win-insp-height').value = win.height;
    document.getElementById('win-insp-sill').value = win.sillHeight ?? 90;

    const wallLen = getWallLengthCm(win.wall, this.state.room);
    const maxOffset = Math.max(0, wallLen - win.width);
    const slider = document.getElementById('win-insp-offset-slider');
    slider.max = String(maxOffset);
    slider.value = String(win.offset);
    document.getElementById('win-insp-offset-badge').textContent = `${win.offset} ס״מ`;
  }

  renderACList() {
    const listEl = document.getElementById('ac-list');
    document.getElementById('ac-count').textContent = String(this.state.acs.length);

    if (this.state.acs.length === 0) {
      listEl.innerHTML = `<div class="empty-state">אין עדיין מזגנים בחדר.<br/>בחר קיר ומידות למעלה ולחץ על ״הוסף מזגן״.</div>`;
      return;
    }

    const wallLabelMap = Object.fromEntries(WALL_OPTIONS.map((w) => [w.id, w.label]));
    listEl.innerHTML = '';
    for (const ac of this.state.acs) {
      const row = document.createElement('div');
      row.className = 'item-row';
      if (ac.id === this.selectedACId) row.classList.add('selected');
      const wallName = wallLabelMap[ac.wall] || ac.wall;

      row.innerHTML = `
        <div class="item-row-left">
          <span class="item-color-dot" style="background:#0284c7"></span>
          <div class="item-meta">
            <div class="item-name">${this.escapeHtml(ac.name || 'מזגן')}</div>
            <div class="item-dims">${wallName} • ${ac.width}×${ac.height} ס״מ • גובה ${ac.mountHeight} ס״מ</div>
          </div>
        </div>
      `;
      row.addEventListener('click', () => this.selectAC(ac.id));
      listEl.appendChild(row);
    }
  }

  syncACInspector() {
    const insp = document.getElementById('ac-inspector');
    const ac = this.state.acs.find((a) => a.id === this.selectedACId);
    if (!ac) {
      insp.classList.add('hidden');
      return;
    }

    insp.classList.remove('hidden');
    const nameInput = document.getElementById('ac-insp-name');
    if (document.activeElement !== nameInput) nameInput.value = ac.name || 'מזגן';
    document.getElementById('ac-insp-wall').value = ac.wall;
    document.getElementById('ac-insp-width').value = ac.width;
    document.getElementById('ac-insp-height').value = ac.height;
    document.getElementById('ac-insp-depth').value = ac.depth;
    document.getElementById('ac-insp-mount').value = ac.mountHeight ?? 220;

    const wallLen = getWallLengthCm(ac.wall, this.state.room);
    const maxOffset = Math.max(0, wallLen - ac.width);
    const slider = document.getElementById('ac-insp-offset-slider');
    slider.max = String(maxOffset);
    slider.value = String(ac.offset);
    document.getElementById('ac-insp-offset-badge').textContent = `${ac.offset} ס״מ`;
  }

  syncAirFilterFormLimits() {
    const wall = document.getElementById('af-wall').value;
    const wallLen = getWallLengthCm(wall, this.state.room);
    const widthInput = document.getElementById('af-width');
    const offsetInput = document.getElementById('af-offset');
    const offsetSlider = document.getElementById('af-offset-slider');

    const fw = Math.max(1, Number(widthInput.value) || 50);
    const maxOffset = Math.max(0, wallLen - Math.min(wallLen, fw));

    offsetSlider.max = String(Math.max(maxOffset, wallLen));
    document.getElementById('af-offset-max-label').textContent = `עד ${Math.max(maxOffset, wallLen)} ס״מ`;
    const cur = Math.max(0, Number(offsetInput.value) || 0);
    offsetSlider.value = String(Math.min(Number(offsetSlider.max), cur));
  }

  renderAirFilterList() {
    const listEl = document.getElementById('air-filter-list');
    document.getElementById('air-filter-count').textContent = String(this.state.airFilters.length);

    if (this.state.airFilters.length === 0) {
      listEl.innerHTML = `<div class="empty-state">אין עדיין יחידות סינון אוויר בחדר.<br/>הגדר מידות למעלה ולחץ על ״הוסף יחידת סינון אוויר״.</div>`;
      return;
    }

    const wallLabelMap = Object.fromEntries(WALL_OPTIONS.map((w) => [w.id, w.label]));
    listEl.innerHTML = '';
    for (const af of this.state.airFilters) {
      const row = document.createElement('div');
      row.className = 'item-row';
      if (af.id === this.selectedAirFilterId) row.classList.add('selected');
      const wallName = wallLabelMap[af.wall] || af.wall;

      row.innerHTML = `
        <div class="item-row-left">
          <span class="item-color-dot" style="background:#0891b2"></span>
          <div class="item-meta">
            <div class="item-name">${this.escapeHtml(af.name || 'יחידת סינון אוויר')}</div>
            <div class="item-dims">${wallName} • ${af.width}×${af.height}×${af.depth} ס״מ • גובה ${af.mountHeight} ס״מ</div>
          </div>
        </div>
      `;
      row.addEventListener('click', () => this.selectAirFilter(af.id));
      listEl.appendChild(row);
    }
  }

  syncAirFilterInspector() {
    const insp = document.getElementById('air-filter-inspector');
    const af = this.state.airFilters.find((f) => f.id === this.selectedAirFilterId);
    if (!af) {
      insp.classList.add('hidden');
      return;
    }

    insp.classList.remove('hidden');
    const nameInput = document.getElementById('af-insp-name');
    if (document.activeElement !== nameInput) nameInput.value = af.name || 'יחידת סינון אוויר';
    document.getElementById('af-insp-wall').value = af.wall;
    document.getElementById('af-insp-width').value = af.width;
    document.getElementById('af-insp-height').value = af.height;
    document.getElementById('af-insp-depth').value = af.depth;
    document.getElementById('af-insp-mount').value = af.mountHeight ?? 210;

    const wallLen = getWallLengthCm(af.wall, this.state.room);
    const maxOffset = Math.max(wallLen, af.offset);
    const slider = document.getElementById('af-insp-offset-slider');
    slider.max = String(maxOffset);
    slider.value = String(af.offset);
    document.getElementById('af-insp-offset-badge').textContent = `${af.offset} ס״מ`;
  }

  syncElectricalFormLimits() {
    const wall = document.getElementById('elec-wall').value;
    const wallLen = getWallLengthCm(wall, this.state.room);
    const widthInput = document.getElementById('elec-width');
    const offsetInput = document.getElementById('elec-offset');
    const offsetSlider = document.getElementById('elec-offset-slider');

    const ew = Math.max(4, Math.min(60, Number(widthInput.value) || 10));
    const maxOffset = Math.max(0, wallLen - ew);

    offsetInput.max = String(maxOffset);
    offsetSlider.max = String(maxOffset);
    document.getElementById('elec-offset-max-label').textContent = `עד ${maxOffset} ס״מ`;

    const clampedOffset = Math.max(0, Math.min(maxOffset, Number(offsetInput.value) || 0));
    offsetInput.value = String(clampedOffset);
    offsetSlider.value = String(clampedOffset);
  }

  renderElectricalList() {
    const listEl = document.getElementById('electrical-list');
    document.getElementById('electrical-count').textContent = String(this.state.electricals.length);

    if (this.state.electricals.length === 0) {
      listEl.innerHTML = `<div class="empty-state">אין עדיין מתגים או שקעים בחדר.<br/>בחר סוג ומיקום למעלה ולחץ על ״הוסף לקיר״.</div>`;
      return;
    }

    const wallLabelMap = Object.fromEntries(WALL_OPTIONS.map((w) => [w.id, w.label]));
    listEl.innerHTML = '';
    for (const el of this.state.electricals) {
      const row = document.createElement('div');
      row.className = 'item-row';
      if (el.id === this.selectedElectricalId) row.classList.add('selected');
      const wallName = wallLabelMap[el.wall] || el.wall;
      const dotColor = el.kind === 'switch' ? '#d97706' : '#ea580c';
      const icon = el.kind === 'switch' ? '💡' : '🔌';

      row.innerHTML = `
        <div class="item-row-left">
          <span class="item-color-dot" style="background:${dotColor}"></span>
          <div class="item-meta">
            <div class="item-name">${icon} ${this.escapeHtml(el.name)}</div>
            <div class="item-dims">${wallName} • גובה ${el.mountHeight} ס״מ • מיקום ${el.offset} ס״מ</div>
          </div>
        </div>
      `;
      row.addEventListener('click', () => this.selectElectrical(el.id));
      listEl.appendChild(row);
    }
  }

  syncElectricalInspector(source = null) {
    const insp = document.getElementById('electrical-inspector');
    const el = this.state.electricals.find((x) => x.id === this.selectedElectricalId);
    if (!el) {
      insp.classList.add('hidden');
      return;
    }

    insp.classList.remove('hidden');
    document.getElementById('elec-insp-type').textContent = el.kind === 'switch' ? 'מתג תאורה' : 'שקע חשמל';
    const nameInput = document.getElementById('elec-insp-name');
    if (document.activeElement !== nameInput) nameInput.value = el.name;
    document.getElementById('elec-insp-kind').value = el.kind;
    document.getElementById('elec-insp-wall').value = el.wall;

    if (source !== 'number') {
      document.getElementById('elec-insp-width').value = el.width;
      document.getElementById('elec-insp-height').value = el.height;
      document.getElementById('elec-insp-mount').value = el.mountHeight;
      document.getElementById('elec-insp-offset').value = el.offset;
    }

    const maxMount = Math.max(10, this.state.room.height - el.height - 2);
    const mountSlider = document.getElementById('elec-insp-mount-slider');
    mountSlider.max = String(maxMount);
    mountSlider.value = String(el.mountHeight);

    const wallLen = getWallLengthCm(el.wall, this.state.room);
    const maxOffset = Math.max(0, wallLen - el.width);
    const offsetSlider = document.getElementById('elec-insp-offset-slider');
    offsetSlider.max = String(maxOffset);
    offsetSlider.value = String(el.offset);
    document.getElementById('elec-insp-offset').max = String(maxOffset);
  }

  renderDoorList() {
    const listEl = document.getElementById('door-list');
    document.getElementById('door-count').textContent = String(this.state.doors.length);

    if (this.state.doors.length === 0) {
      listEl.innerHTML = `<div class="empty-state">אין עדיין דלתות בחדר.<br/>בחר קיר ומידות למעלה ולחץ על ״הוסף דלת״.</div>`;
      return;
    }

    const wallLabelMap = Object.fromEntries(WALL_OPTIONS.map((w) => [w.id, w.label]));
    listEl.innerHTML = '';
    for (const door of this.state.doors) {
      const row = document.createElement('div');
      row.className = 'item-row';
      if (door.id === this.selectedDoorId) row.classList.add('selected');
      if (this.collidingDoorIds.has(door.id)) row.classList.add('colliding');

      const openTag = door.isOpen ? `<span class="item-badge-open">פתוחה</span>` : '';
      const wallName = wallLabelMap[door.wall] || door.wall;

      row.innerHTML = `
        <div class="item-row-left">
          <span class="item-color-dot" style="background:${door.color || '#9c6644'}"></span>
          <div class="item-meta">
            <div class="item-name">${this.escapeHtml(door.name || 'דלת')}</div>
            <div class="item-dims">${wallName} • ${door.width}×${door.height} ס״מ • מיקום ${door.offset} ס״מ</div>
          </div>
        </div>
        ${openTag}
      `;
      row.addEventListener('click', () => this.selectDoor(door.id));
      listEl.appendChild(row);
    }
  }

  syncDoorInspector() {
    const insp = document.getElementById('door-inspector');
    const door = this.state.doors.find((d) => d.id === this.selectedDoorId);
    if (!door) {
      insp.classList.add('hidden');
      return;
    }

    insp.classList.remove('hidden');
    const nameInput = document.getElementById('door-insp-name');
    if (document.activeElement !== nameInput) {
      nameInput.value = door.name || 'דלת';
    }
    document.getElementById('door-insp-wall').value = door.wall;
    document.getElementById('door-insp-width').value = door.width;
    document.getElementById('door-insp-height').value = door.height;
    document.getElementById('door-insp-open-dir').value = door.openDir;
    document.getElementById('door-insp-hinge').value = door.hinge;

    const wallLen = getWallLengthCm(door.wall, this.state.room);
    const maxOffset = Math.max(0, wallLen - door.width);
    const slider = document.getElementById('door-insp-offset-slider');
    slider.max = String(maxOffset);
    slider.value = String(door.offset);
    document.getElementById('door-insp-offset-badge').textContent = `${door.offset} ס״מ`;

    document.getElementById('btn-door-toggle-open').textContent = door.isOpen ? 'סגור דלת' : 'פתח דלת';
  }

  renderSnapshotsList() {
    const listEl = document.getElementById('snapshot-list');
    const snaps = listSnapshots();

    if (snaps.length === 0) {
      listEl.innerHTML = `<div class="empty-state">אין עדיין מצבים שמורים.<br/>שמור את הסידור הנוכחי למעלה כדי לטעון אותו בכל עת.</div>`;
      return;
    }

    listEl.innerHTML = '';
    for (const snap of snaps) {
      const card = document.createElement('div');
      card.className = 'snapshot-card';
      const dateLabel = new Date(snap.createdAt).toLocaleString('he-IL', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      const r = snap.state?.room;
      const count = snap.state?.items?.length ?? 0;

      card.innerHTML = `
        <div class="snapshot-card-top">
          <div>
            <div class="snapshot-title">${this.escapeHtml(snap.name)}</div>
            <div class="snapshot-info">${r ? `${r.width}×${r.length} ס״מ` : ''} • ${count} רהיטים • ${dateLabel}</div>
          </div>
        </div>
        <div class="snapshot-actions">
          <button class="btn-primary btn-sm" data-action="load" style="flex:1">טען מצב</button>
          <button class="btn-danger btn-sm" data-action="delete">מחק</button>
        </div>
      `;

      card.querySelector('[data-action="load"]').addEventListener('click', () => {
        const validated = validateState(snap.state);
        if (!validated) return;
        this.state = validated;
        this.selectedId = null;
        this.applyStateToScene(true);
        this.persistAutosave();
        this.showToast(`נטען המצב "${snap.name}"`);
      });

      card.querySelector('[data-action="delete"]').addEventListener('click', () => {
        deleteSnapshot(snap.id);
        this.renderSnapshotsList();
        this.showToast(`נמחק המצב "${snap.name}"`);
      });

      listEl.appendChild(card);
    }
  }

  // =========================================================================
  // Projected 2D / 3D Labels (Furniture & Room Dimensions)
  // =========================================================================
  updateLabels() {
    if (!this.state.showLabels) return;

    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;

    const neededIds = new Set();
    const projectToScreen = (worldVec) => {
      const v = worldVec.clone().project(this.camera);
      if (v.z > 1) return null;
      return {
        x: (v.x * 0.5 + 0.5) * width,
        y: (-v.y * 0.5 + 0.5) * height,
      };
    };

    const upsertLabel = (key, className, html, pos) => {
      neededIds.add(key);
      let el = this.labelOverlay.querySelector(`[data-label-key="${key}"]`);
      if (!el) {
        el = document.createElement('div');
        el.dataset.labelKey = key;
        this.labelOverlay.appendChild(el);
      }
      el.className = className;
      if (el.innerHTML !== html) el.innerHTML = html;
      el.style.left = `${pos.x}px`;
      el.style.top = `${pos.y}px`;
      el.style.display = 'flex';
    };

    // Room outer dimension badges
    const rw = this.state.room.width / 100;
    const rl = this.state.room.length / 100;
    const widthPos = projectToScreen(new THREE.Vector3(0, 0.05, -rl / 2 - 0.34));
    if (widthPos) {
      upsertLabel('room-w', 'room-dim-label', `רוחב: ${this.state.room.width} ס״מ`, widthPos);
    }
    const lenPos = projectToScreen(new THREE.Vector3(-rw / 2 - 0.42, 0.05, 0));
    if (lenPos) {
      upsertLabel('room-l', 'room-dim-label', `אורך: ${this.state.room.length} ס״מ`, lenPos);
    }

    // Furniture labels
    for (const item of this.state.items) {
      const y = this.state.viewMode === '2d' ? item.height / 100 + 0.15 : item.height / 100 + 0.24;
      const pos = projectToScreen(new THREE.Vector3(item.x / 100, y, item.z / 100));
      if (!pos) continue;

      const isSelected = item.id === this.selectedId;
      const isColliding = this.collidingIds.has(item.id) || this.blockedZoneItemIds.has(item.id);
      let cls = 'scene-label';
      if (isSelected) cls += ' selected';
      if (isColliding) cls += ' colliding';

      const sub =
        item.isOpen && itemCanOpen(item)
          ? `${item.width}×${item.depth + item.openingSize} ס״מ (פתוח)`
          : `${item.width}×${item.depth} ס״מ`;

      const html = `<span>${this.escapeHtml(item.name)}</span><span class="scene-label-sub">${sub}</span>`;
      upsertLabel(`item-${item.id}`, cls, html, pos);
    }

    // Door labels
    for (const door of this.state.doors) {
      const worldCenter = this.roomMesh.getDoorWorldCenter(door);
      if (this.state.viewMode === '2d') {
        worldCenter.y = 0.2;
      }
      const pos = projectToScreen(worldCenter);
      if (!pos) continue;

      let cls = 'scene-label';
      if (door.id === this.selectedDoorId) cls += ' selected';
      if (this.collidingDoorIds.has(door.id)) cls += ' colliding';

      const sub = `${door.width}×${door.height} ס״מ${door.isOpen ? ' (פתוחה)' : ''}`;
      const html = `<span>🚪 ${this.escapeHtml(door.name || 'דלת')}</span><span class="scene-label-sub">${sub}</span>`;
      upsertLabel(`door-${door.id}`, cls, html, pos);
    }

    // Window labels
    for (const win of this.state.windows) {
      const worldCenter = this.roomMesh.getWindowWorldCenter(win);
      if (this.state.viewMode === '2d') worldCenter.y = 0.25;
      const pos = projectToScreen(worldCenter);
      if (!pos) continue;

      let cls = 'scene-label';
      if (win.id === this.selectedWindowId) cls += ' selected';
      const html = `<span>🪟 ${this.escapeHtml(win.name || 'חלון')}</span><span class="scene-label-sub">${win.width}×${win.height} ס״מ</span>`;
      upsertLabel(`win-${win.id}`, cls, html, pos);
    }

    // AC labels
    for (const ac of this.state.acs) {
      const worldCenter = this.roomMesh.getACWorldCenter(ac);
      if (this.state.viewMode === '2d') worldCenter.y = 0.3;
      const pos = projectToScreen(worldCenter);
      if (!pos) continue;

      let cls = 'scene-label';
      if (ac.id === this.selectedACId) cls += ' selected';
      const html = `<span>❄️ ${this.escapeHtml(ac.name || 'מזגן')}</span><span class="scene-label-sub">${ac.width}×${ac.height} ס״מ</span>`;
      upsertLabel(`ac-${ac.id}`, cls, html, pos);
    }

    // Air Filter labels
    for (const af of this.state.airFilters) {
      const worldCenter = this.roomMesh.getAirFilterWorldCenter(af);
      if (this.state.viewMode === '2d') worldCenter.y = 0.32;
      const pos = projectToScreen(worldCenter);
      if (!pos) continue;

      let cls = 'scene-label';
      if (af.id === this.selectedAirFilterId) cls += ' selected';
      const html = `<span>🌬️ ${this.escapeHtml(af.name || 'סינון אוויר')}</span><span class="scene-label-sub">${af.width}×${af.height}×${af.depth} ס״מ</span>`;
      upsertLabel(`af-${af.id}`, cls, html, pos);
    }

    // Electrical labels (switches & outlets)
    for (const el of this.state.electricals) {
      const worldCenter = this.roomMesh.getElectricalWorldCenter(el);
      if (this.state.viewMode === '2d') worldCenter.y = 0.22;
      const pos = projectToScreen(worldCenter);
      if (!pos) continue;

      let cls = 'scene-label';
      if (el.id === this.selectedElectricalId) cls += ' selected';
      const icon = el.kind === 'switch' ? '💡' : '🔌';
      const html = `<span>${icon} ${this.escapeHtml(el.name)}</span><span class="scene-label-sub">גובה ${el.mountHeight} ס״מ</span>`;
      upsertLabel(`elec-${el.id}`, cls, html, pos);
    }

    // Clean up stale labels
    for (const child of Array.from(this.labelOverlay.children)) {
      if (!neededIds.has(child.dataset.labelKey)) {
        child.remove();
      }
    }
  }

  // =========================================================================
  // Helpers & Render Loop
  // =========================================================================
  persistAutosave() {
    saveAutosave(this.state);
  }

  showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 2800);
  }

  escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  animate() {
    requestAnimationFrame(() => this.animate());
    const dt = Math.min(0.05, this.clock.getDelta());

    for (const fObj of this.furnitureMap.values()) {
      fObj.update(dt);
    }
    this.roomMesh.updateDoors(dt);

    this.controls.update();
    this.roomMesh.updateVisibility(this.camera, this.state.viewMode, this.state.cutawayWalls);
    this.renderer.render(this.scene, this.camera);
    this.updateLabels();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.roomPlanner = new RoomPlannerApp();
});
