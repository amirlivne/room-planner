import * as THREE from 'three';

function createWoodFloorTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#e5d4be';
  ctx.fillRect(0, 0, 512, 512);

  const plankRows = 8;
  const plankH = 512 / plankRows;

  for (let row = 0; row < plankRows; row++) {
    const y = row * plankH;
    const toneShift = ((row * 37) % 15) - 7;
    const r = Math.min(255, Math.max(0, 229 + toneShift));
    const g = Math.min(255, Math.max(0, 211 + toneShift));
    const b = Math.min(255, Math.max(0, 187 + toneShift));
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(0, y, 512, plankH);

    ctx.strokeStyle = 'rgba(148, 114, 78, 0.12)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 6; i++) {
      const gy = y + ((i + 0.5) * plankH) / 6;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(170, gy + ((row + i) % 2 ? 2 : -2), 340, gy - ((row + i) % 2 ? 2 : -2), 512, gy);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(120, 92, 62, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();

    const jointX = ((row * 193 + 80) % 420) + 45;
    ctx.beginPath();
    ctx.moveTo(jointX, y);
    ctx.lineTo(jointX, y + plankH);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createSwingArc(radius, startAngle, endAngle, color = 0x0d9488) {
  const segments = 28;
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const a = startAngle + (endAngle - startAngle) * t;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineDashedMaterial({
    color,
    dashSize: 0.06,
    gapSize: 0.04,
    transparent: true,
    opacity: 0.85,
  });
  const line = new THREE.Line(geo, mat);
  line.computeLineDistances();
  return line;
}

export function getWallLengthCm(wall, room) {
  return wall === 'north' || wall === 'south' ? room.width : room.length;
}

export function getWallTransform(wall, roomWidthM, roomLengthM, t = 0.12) {
  switch (wall) {
    case 'north':
      return {
        pos: new THREE.Vector3(0, 0, -(roomLengthM / 2 + t / 2)),
        rotY: 0,
        inwardNormal: new THREE.Vector3(0, 0, 1),
        wallLenM: roomWidthM,
      };
    case 'south':
      return {
        pos: new THREE.Vector3(0, 0, roomLengthM / 2 + t / 2),
        rotY: Math.PI,
        inwardNormal: new THREE.Vector3(0, 0, -1),
        wallLenM: roomWidthM,
      };
    case 'west':
      return {
        pos: new THREE.Vector3(-(roomWidthM / 2 + t / 2), 0, 0),
        rotY: Math.PI / 2,
        inwardNormal: new THREE.Vector3(1, 0, 0),
        wallLenM: roomLengthM,
      };
    case 'east':
      return {
        pos: new THREE.Vector3(roomWidthM / 2 + t / 2, 0, 0),
        rotY: -Math.PI / 2,
        inwardNormal: new THREE.Vector3(-1, 0, 0),
        wallLenM: roomLengthM,
      };
    default:
      return getWallTransform('north', roomWidthM, roomLengthM, t);
  }
}

export class RoomMesh {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'RoomGroup';
    this.floorTexture = createWoodFloorTexture();
    this.floorMesh = null;
    this.walls = {};
    this.doorControllers = new Map();
    this.windowControllers = new Map();
    this.acControllers = new Map();
    this.airFilterControllers = new Map();
    this.electricalControllers = new Map();
    this.dimensions = { width: 4.2, length: 3.6, height: 2.6 };
    this.wallThickness = 0.12;
  }

  build(widthCm, lengthCm, heightCm, doors = [], windows = [], acs = [], airFilters = [], electricals = []) {
    const prevProgress = new Map();
    for (const [id, ctrl] of this.doorControllers.entries()) {
      prevProgress.set(id, ctrl.openProgress);
    }
    this.doorControllers.clear();
    this.windowControllers.clear();
    this.acControllers.clear();
    this.airFilterControllers.clear();
    this.electricalControllers.clear();

    while (this.group.children.length > 0) {
      const child = this.group.children.pop();
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    }

    const w = widthCm / 100;
    const l = lengthCm / 100;
    const h = heightCm / 100;
    const t = this.wallThickness;
    this.dimensions = { width: w, length: l, height: h };

    // Floor
    this.floorTexture.repeat.set(Math.max(1, w / 1.4), Math.max(1, l / 1.4));
    const floorGeo = new THREE.BoxGeometry(w + t * 2, 0.08, l + t * 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.floorTexture,
      roughness: 0.72,
      metalness: 0.04,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.set(0, -0.04, 0);
    floor.receiveShadow = true;
    floor.name = 'RoomFloor';
    this.floorMesh = floor;
    this.group.add(floor);

    // Inner floor border line
    const borderGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, l));
    const borderMat = new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.5 });
    const borderLine = new THREE.LineSegments(borderGeo, borderMat);
    borderLine.rotation.x = -Math.PI / 2;
    borderLine.position.y = 0.004;
    this.group.add(borderLine);

    // 4 Corner pillars
    const cornerWallMat = new THREE.MeshStandardMaterial({ color: 0xf6f7f9, roughness: 0.88, metalness: 0.02 });
    const cornerCapMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6, metalness: 0.08 });
    const cornerCoords = [
      [-(w / 2 + t / 2), -(l / 2 + t / 2)],
      [w / 2 + t / 2, -(l / 2 + t / 2)],
      [-(w / 2 + t / 2), l / 2 + t / 2],
      [w / 2 + t / 2, l / 2 + t / 2],
    ];
    this.cornerPillars = [];
    for (const [cx, cz] of cornerCoords) {
      const colGroup = new THREE.Group();
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(t, h, t), cornerWallMat.clone());
      pillar.position.set(cx, h / 2, cz);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(t + 0.002, 0.025, t + 0.002), cornerCapMat.clone());
      cap.position.set(cx, h + 0.0125, cz);
      colGroup.add(pillar, cap);
      this.group.add(colGroup);
      this.cornerPillars.push({ group: colGroup, x: cx, z: cz });
    }

    const doorsByWall = { north: [], south: [], west: [], east: [] };
    for (const d of doors) if (doorsByWall[d.wall]) doorsByWall[d.wall].push(d);

    const windowsByWall = { north: [], south: [], west: [], east: [] };
    for (const win of windows) if (windowsByWall[win.wall]) windowsByWall[win.wall].push(win);

    const acsByWall = { north: [], south: [], west: [], east: [] };
    for (const ac of acs) if (acsByWall[ac.wall]) acsByWall[ac.wall].push(ac);

    const afsByWall = { north: [], south: [], west: [], east: [] };
    for (const af of airFilters) if (afsByWall[af.wall]) afsByWall[af.wall].push(af);

    const elecsByWall = { north: [], south: [], west: [], east: [] };
    for (const el of electricals) if (elecsByWall[el.wall]) elecsByWall[el.wall].push(el);

    this.walls = {};
    for (const wallId of ['north', 'south', 'west', 'east']) {
      this.walls[wallId] = this.buildWallWithFixtures(
        wallId,
        w,
        l,
        h,
        doorsByWall[wallId],
        windowsByWall[wallId],
        acsByWall[wallId],
        afsByWall[wallId],
        elecsByWall[wallId],
        prevProgress
      );
    }
  }

  buildWallWithFixtures(
    wallId,
    roomW,
    roomL,
    h,
    wallDoors,
    wallWindows,
    wallAcs,
    wallAirFilters,
    wallElectricals,
    prevProgress
  ) {
    const t = this.wallThickness;
    const tf = getWallTransform(wallId, roomW, roomL, t);
    const wallLen = tf.wallLenM;

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf6f7f9, roughness: 0.88, metalness: 0.02 });
    const wallCapMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6, metalness: 0.08 });
    const baseboardMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65 });
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.65 });

    const container = new THREE.Group();
    container.name = `Wall_${wallId}`;
    container.position.copy(tf.pos);
    container.rotation.y = tf.rotY;

    const fullGroup = new THREE.Group();
    const curbGroup = new THREE.Group();
    const floorAlwaysGroup = new THREE.Group();

    const bbH = 0.09;
    const bbD = 0.016;
    const curbH = 0.07;

    // Combine wall cutouts (doors + windows) and sort left-to-right along wall
    const openings = [];
    for (const d of wallDoors) {
      const dw = Math.min(wallLen - 0.1, Math.max(0.4, d.width / 100));
      const dh = Math.min(h - 0.05, Math.max(1.2, d.height / 100));
      const start = Math.max(0, Math.min(wallLen - dw, (d.offset || 0) / 100));
      openings.push({ kind: 'door', raw: d, w: dw, h: dh, sill: 0, start, end: start + dw });
    }
    for (const win of wallWindows) {
      const ww = Math.min(wallLen - 0.1, Math.max(0.4, win.width / 100));
      const wh = Math.min(h - 0.3, Math.max(0.4, win.height / 100));
      const sill = Math.max(0.15, Math.min(h - wh - 0.05, (win.sillHeight ?? 90) / 100));
      const start = Math.max(0, Math.min(wallLen - ww, (win.offset || 0) / 100));
      openings.push({ kind: 'window', raw: win, w: ww, h: wh, sill, start, end: start + ww });
    }
    openings.sort((a, b) => a.start - b.start);

    const addSolidSegment = (s0, s1) => {
      const segLen = s1 - s0;
      if (segLen < 0.005) return;
      const localX = -wallLen / 2 + (s0 + s1) / 2;

      const body = new THREE.Mesh(new THREE.BoxGeometry(segLen, h, t), wallMat.clone());
      body.position.set(localX, h / 2, 0);
      body.castShadow = true;
      body.receiveShadow = true;
      fullGroup.add(body);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.002, 0.025, t + 0.002), wallCapMat.clone());
      cap.position.set(localX, h + 0.0125, 0);
      fullGroup.add(cap);

      const bb = new THREE.Mesh(new THREE.BoxGeometry(segLen, bbH, bbD), baseboardMat.clone());
      bb.position.set(localX, bbH / 2, t / 2 + bbD / 2);
      fullGroup.add(bb);

      const curb = new THREE.Mesh(new THREE.BoxGeometry(segLen, curbH, t), curbMat.clone());
      curb.position.set(localX, curbH / 2, 0);
      curb.receiveShadow = true;
      curbGroup.add(curb);
    };

    let cursor = 0;
    for (const op of openings) {
      const s0 = Math.max(cursor, op.start);
      const s1 = Math.max(s0, op.end);
      if (s0 > cursor) {
        addSolidSegment(cursor, s0);
      }

      const actualW = s1 - s0;
      if (actualW > 0.05) {
        const localCenterX = -wallLen / 2 + (s0 + s1) / 2;

        if (op.kind === 'door') {
          const headerH = h - op.h;
          if (headerH > 0.01) {
            const header = new THREE.Mesh(new THREE.BoxGeometry(actualW, headerH, t), wallMat.clone());
            header.position.set(localCenterX, op.h + headerH / 2, 0);
            header.castShadow = true;
            header.receiveShadow = true;
            fullGroup.add(header);
          }
          const cap = new THREE.Mesh(new THREE.BoxGeometry(actualW + 0.002, 0.025, t + 0.002), wallCapMat.clone());
          cap.position.set(localCenterX, h + 0.0125, 0);
          fullGroup.add(cap);

          this.buildDoorAssembly(op.raw, -wallLen / 2 + s0, actualW, op.h, fullGroup, floorAlwaysGroup, prevProgress);
        } else if (op.kind === 'window') {
          // Wall below window sill (with baseboard)
          if (op.sill > 0.01) {
            const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(actualW, op.sill, t), wallMat.clone());
            lowerWall.position.set(localCenterX, op.sill / 2, 0);
            lowerWall.castShadow = true;
            lowerWall.receiveShadow = true;
            fullGroup.add(lowerWall);

            const bb = new THREE.Mesh(new THREE.BoxGeometry(actualW, bbH, bbD), baseboardMat.clone());
            bb.position.set(localCenterX, bbH / 2, t / 2 + bbD / 2);
            fullGroup.add(bb);
          }

          // Wall above window top
          const topY = op.sill + op.h;
          const headerH = h - topY;
          if (headerH > 0.01) {
            const header = new THREE.Mesh(new THREE.BoxGeometry(actualW, headerH, t), wallMat.clone());
            header.position.set(localCenterX, topY + headerH / 2, 0);
            header.castShadow = true;
            header.receiveShadow = true;
            fullGroup.add(header);
          }

          // Blue architectural window strip on wall top cap (clearly visible in 2D!)
          const winCapMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.45 });
          const cap = new THREE.Mesh(new THREE.BoxGeometry(actualW + 0.002, 0.032, t + 0.01), winCapMat);
          cap.position.set(localCenterX, h + 0.016, 0);
          cap.userData.windowId = op.raw.id;
          fullGroup.add(cap);

          // Curb shows subtle blue window marker in 3D cutaway mode
          const curb = new THREE.Mesh(
            new THREE.BoxGeometry(actualW, curbH, t),
            new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.5 })
          );
          curb.position.set(localCenterX, curbH / 2, 0);
          curb.userData.windowId = op.raw.id;
          curbGroup.add(curb);

          this.buildWindowAssembly(op.raw, -wallLen / 2 + s0, actualW, op.h, op.sill, fullGroup);
        }
      }

      cursor = Math.max(cursor, s1);
    }

    if (cursor < wallLen) {
      addSolidSegment(cursor, wallLen);
    }

    // Build wall-mounted ACs, Air Filters, and Electrical Switches/Outlets on this wall
    for (const ac of wallAcs) {
      this.buildACAssembly(ac, wallLen, h, fullGroup, floorAlwaysGroup);
    }
    for (const af of wallAirFilters) {
      this.buildAirFilterAssembly(af, wallLen, fullGroup, floorAlwaysGroup);
    }
    for (const el of wallElectricals) {
      this.buildElectricalAssembly(el, wallLen, h, fullGroup, floorAlwaysGroup);
    }

    curbGroup.visible = false;
    container.add(fullGroup, curbGroup, floorAlwaysGroup);
    this.group.add(container);

    return {
      container,
      fullGroup,
      curbGroup,
      floorAlwaysGroup,
      inwardNormal: tf.inwardNormal,
      pos: tf.pos.clone(),
      wallId,
    };
  }

  // =========================================================================
  // Door Assembly (Warm Wood + Unified Green Opening Zone / Red on Collision)
  // =========================================================================
  buildDoorAssembly(door, x0, dw, dh, fullGroup, floorAlwaysGroup, prevProgress) {
    const t = this.wallThickness;
    const frameT = 0.04;
    const frameDepth = t + 0.024;
    const leafT = 0.042;
    const leafW = Math.max(0.2, dw - frameT * 2);
    const leafH = Math.max(0.8, dh - frameT);

    const baseDoorColor = new THREE.Color(door.color || '#9c6644');
    const frameColor = baseDoorColor.clone().multiplyScalar(0.68);
    const panelColor = baseDoorColor.clone().lerp(new THREE.Color(0xffffff), 0.14);

    const frameMat = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.58, metalness: 0.06 });
    const leafMat = new THREE.MeshStandardMaterial({ color: baseDoorColor, roughness: 0.52, metalness: 0.05 });
    const panelMat = new THREE.MeshStandardMaterial({ color: panelColor, roughness: 0.56 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xd4a34a, roughness: 0.28, metalness: 0.85 });
    const thresholdMat = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.52 });

    const frameGroup = new THREE.Group();
    const jambL = new THREE.Mesh(new THREE.BoxGeometry(frameT, dh, frameDepth), frameMat);
    jambL.position.set(x0 + frameT / 2, dh / 2, 0);
    jambL.castShadow = true;
    const jambR = new THREE.Mesh(new THREE.BoxGeometry(frameT, dh, frameDepth), frameMat);
    jambR.position.set(x0 + dw - frameT / 2, dh / 2, 0);
    jambR.castShadow = true;
    const jambTop = new THREE.Mesh(new THREE.BoxGeometry(dw + 0.04, frameT, frameDepth), frameMat);
    jambTop.position.set(x0 + dw / 2, dh - frameT / 2, 0);
    jambTop.castShadow = true;
    frameGroup.add(jambL, jambR, jambTop);

    const isLeft = door.hinge !== 'right';
    const isInward = door.openDir !== 'outward';
    const hingeX = isLeft ? x0 + frameT : x0 + dw - frameT;
    const hingeZ = isInward ? t / 2 - leafT / 2 : -(t / 2 - leafT / 2);

    const leafPivot = new THREE.Group();
    leafPivot.position.set(hingeX, leafH / 2 + 0.004, hingeZ);

    const dirX = isLeft ? 1 : -1;
    const leafMesh = new THREE.Mesh(new THREE.BoxGeometry(leafW, leafH, leafT), leafMat);
    leafMesh.position.set(dirX * (leafW / 2), 0, 0);
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    leafPivot.add(leafMesh);

    const pW = Math.max(0.15, leafW - 0.18);
    const upperPanel = new THREE.Mesh(new THREE.BoxGeometry(pW, leafH * 0.38, leafT + 0.006), panelMat);
    upperPanel.position.set(dirX * (leafW / 2), leafH * 0.2, 0);
    const lowerPanel = new THREE.Mesh(new THREE.BoxGeometry(pW, leafH * 0.34, leafT + 0.006), panelMat);
    lowerPanel.position.set(dirX * (leafW / 2), -leafH * 0.24, 0);
    leafPivot.add(upperPanel, lowerPanel);

    const handleX = dirX * (leafW - 0.09);
    const handleY = Math.min(0, -leafH / 2 + 1.0);
    const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, leafT + 0.09, 10), handleMat);
    spindle.rotation.x = Math.PI / 2;
    spindle.position.set(handleX, handleY, 0);

    const leverIn = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.018), handleMat);
    leverIn.position.set(handleX - dirX * 0.045, handleY, leafT / 2 + 0.045);
    const leverOut = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.018), handleMat);
    leverOut.position.set(handleX - dirX * 0.045, handleY, -(leafT / 2 + 0.045));
    leafPivot.add(spindle, leverIn, leverOut);

    frameGroup.add(leafPivot);
    frameGroup.traverse((obj) => {
      obj.userData.doorId = door.id;
    });
    fullGroup.add(frameGroup);

    // Floor threshold + unified GREEN opening zone (turns RED when blocked!)
    const floorVisual = new THREE.Group();
    const threshold = new THREE.Mesh(new THREE.BoxGeometry(dw, 0.014, t + 0.02), thresholdMat);
    threshold.position.set(x0 + dw / 2, 0.007, 0);
    floorVisual.add(threshold);

    const arcZ = isInward ? t / 2 : -t / 2;
    const arcOriginX = isLeft ? x0 : x0 + dw;
    let startA, endA;
    if (isLeft && isInward) {
      startA = 0;
      endA = Math.PI / 2;
    } else if (isLeft && !isInward) {
      startA = -Math.PI / 2;
      endA = 0;
    } else if (!isLeft && isInward) {
      startA = Math.PI / 2;
      endA = Math.PI;
    } else {
      startA = Math.PI;
      endA = (3 * Math.PI) / 2;
    }

    const arcLine = createSwingArc(dw, startA, endA, 0x0d9488);
    arcLine.position.set(arcOriginX, 0.015, arcZ);
    floorVisual.add(arcLine);

    const sectorShape = new THREE.Shape();
    sectorShape.moveTo(0, 0);
    const segs = 24;
    for (let i = 0; i <= segs; i++) {
      const a = startA + ((endA - startA) * i) / segs;
      sectorShape.lineTo(Math.cos(a) * dw, -Math.sin(a) * dw);
    }
    sectorShape.lineTo(0, 0);
    const sectorGeo = new THREE.ShapeGeometry(sectorShape);
    const sectorMat = new THREE.MeshBasicMaterial({
      color: 0x0d9488,
      transparent: true,
      opacity: 0.12,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sectorMesh = new THREE.Mesh(sectorGeo, sectorMat);
    sectorMesh.rotation.x = -Math.PI / 2;
    sectorMesh.position.set(arcOriginX, 0.012, arcZ);
    floorVisual.add(sectorMesh);

    const floorLeafPivot = new THREE.Group();
    floorLeafPivot.position.set(arcOriginX, 0.018, arcZ);
    const floorLeafBar = new THREE.Mesh(
      new THREE.BoxGeometry(dw, 0.022, 0.052),
      new THREE.MeshBasicMaterial({ color: frameColor })
    );
    floorLeafBar.position.set(dirX * (dw / 2), 0, 0);
    floorLeafPivot.add(floorLeafBar);
    floorVisual.add(floorLeafPivot);

    floorVisual.traverse((obj) => {
      obj.userData.doorId = door.id;
    });
    floorAlwaysGroup.add(floorVisual);

    const openProgress = prevProgress.has(door.id) ? prevProgress.get(door.id) : door.isOpen ? 1 : 0;
    const ctrl = {
      door,
      leafPivot,
      floorLeafPivot,
      sectorMat,
      arcMat: arcLine.material,
      isLeft,
      isInward,
      openProgress,
      isSelected: false,
      isColliding: false,
    };

    this.applyDoorAngle(ctrl, openProgress);
    this.doorControllers.set(door.id, ctrl);
  }

  // =========================================================================
  // Window Assembly (Dark Aluminum Frame, Double-Pane Glass, Interior Sill)
  // =========================================================================
  buildWindowAssembly(win, x0, ww, wh, sill, fullGroup) {
    const t = this.wallThickness;
    const frameT = 0.045;
    const frameDepth = t + 0.018;
    const centerX = x0 + ww / 2;
    const centerY = sill + wh / 2;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.42,
      metalness: 0.35,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.14,
      transparent: true,
      opacity: 0.42,
      roughness: 0.1,
      metalness: 0.15,
      side: THREE.DoubleSide,
    });
    const sillMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.4,
      metalness: 0.05,
    });

    const winGroup = new THREE.Group();

    // Outer frame rails (left, right, top, bottom)
    const leftBar = new THREE.Mesh(new THREE.BoxGeometry(frameT, wh, frameDepth), frameMat);
    leftBar.position.set(x0 + frameT / 2, centerY, 0);
    const rightBar = new THREE.Mesh(new THREE.BoxGeometry(frameT, wh, frameDepth), frameMat);
    rightBar.position.set(x0 + ww - frameT / 2, centerY, 0);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(ww, frameT, frameDepth), frameMat);
    topBar.position.set(centerX, sill + wh - frameT / 2, 0);
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(ww, frameT, frameDepth), frameMat);
    botBar.position.set(centerX, sill + frameT / 2, 0);
    winGroup.add(leftBar, rightBar, topBar, botBar);

    // Center vertical mullion (double sliding window look)
    if (ww >= 0.85) {
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.036, wh - frameT * 2, frameDepth * 0.72), frameMat);
      mullion.position.set(centerX, centerY, 0);
      winGroup.add(mullion);
    }

    // Translucent tinted glass pane
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(ww - frameT * 2, wh - frameT * 2), glassMat);
    glass.position.set(centerX, centerY, 0);
    winGroup.add(glass);

    // Interior protruding window sill (אדן חלון)
    const sillShelf = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.08, 0.032, t + 0.08), sillMat);
    sillShelf.position.set(centerX, sill + 0.01, 0.025);
    sillShelf.castShadow = true;
    sillShelf.receiveShadow = true;
    winGroup.add(sillShelf);

    winGroup.traverse((obj) => {
      obj.userData.windowId = win.id;
    });
    fullGroup.add(winGroup);

    this.windowControllers.set(win.id, {
      win,
      frameMat,
      glassMat,
    });
  }

  // =========================================================================
  // Wall-Mounted Split AC Assembly (Compact White Unit + Louver + Status LED)
  // =========================================================================
  buildACAssembly(ac, wallLen, roomH, fullGroup, floorAlwaysGroup) {
    const t = this.wallThickness;
    const aw = Math.min(wallLen - 0.1, Math.max(0.5, (ac.width || 75) / 100));
    const ah = Math.max(0.18, Math.min(0.6, (ac.height || 26) / 100));
    const ad = Math.max(0.14, Math.min(0.45, (ac.depth || 20) / 100));
    const offsetM = Math.max(0, Math.min(wallLen - aw, (ac.offset || 0) / 100));
    const mountY = Math.max(1.2, Math.min(roomH - ah - 0.03, (ac.mountHeight ?? 220) / 100));

    const centerX = -wallLen / 2 + offsetM + aw / 2;
    const centerY = mountY + ah / 2;
    const centerZ = t / 2 + ad / 2;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.08,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.45,
      metalness: 0.15,
    });
    const ventMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.65,
    });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });

    const acGroup = new THREE.Group();

    // Main sleek casing
    const body = new THREE.Mesh(new THREE.BoxGeometry(aw, ah, ad), bodyMat);
    body.position.set(centerX, centerY, centerZ);
    body.castShadow = true;
    body.receiveShadow = true;
    acGroup.add(body);

    // Subtle horizontal front panel accent line
    const frontAccent = new THREE.Mesh(new THREE.BoxGeometry(aw - 0.03, 0.012, 0.008), trimMat);
    frontAccent.position.set(centerX, centerY + ah * 0.12, centerZ + ad / 2 + 0.004);
    acGroup.add(frontAccent);

    // Lower dark air discharge vent + angled white louver blade
    const vent = new THREE.Mesh(new THREE.BoxGeometry(aw - 0.08, ah * 0.22, 0.02), ventMat);
    vent.position.set(centerX, mountY + ah * 0.18, centerZ + ad / 2 - 0.004);
    acGroup.add(vent);

    const louver = new THREE.Mesh(new THREE.BoxGeometry(aw - 0.07, 0.014, 0.045), bodyMat);
    louver.position.set(centerX, mountY + ah * 0.14, centerZ + ad / 2 + 0.018);
    louver.rotation.x = 0.45;
    acGroup.add(louver);

    // Top intake grille dark strip (also makes AC crisp in 2D top-down view!)
    const topGrille = new THREE.Mesh(new THREE.BoxGeometry(aw - 0.08, 0.01, ad * 0.55), trimMat);
    topGrille.position.set(centerX, mountY + ah + 0.005, centerZ - ad * 0.05);
    acGroup.add(topGrille);

    // Tiny green power LED indicator on right side
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.012, 0.008), ledMat);
    led.position.set(centerX + aw * 0.36, centerY + ah * 0.02, centerZ + ad / 2 + 0.005);
    acGroup.add(led);

    acGroup.traverse((obj) => {
      obj.userData.acId = ac.id;
    });
    fullGroup.add(acGroup);

    // Subtle airflow indicator strip at wall edge (visible in 2D / cutaway so user always knows where AC is)
    const markerGroup = new THREE.Group();
    const acLineGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(aw, ad));
    const acLineMat = new THREE.LineBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0.65 });
    const acPlanRect = new THREE.LineSegments(acLineGeo, acLineMat);
    acPlanRect.rotation.x = -Math.PI / 2;
    acPlanRect.position.set(centerX, 0.016, centerZ);
    markerGroup.add(acPlanRect);
    markerGroup.traverse((obj) => {
      obj.userData.acId = ac.id;
    });
    floorAlwaysGroup.add(markerGroup);

    this.acControllers.set(ac.id, {
      ac,
      bodyMat,
      acLineMat,
    });
  }

  // =========================================================================
  // Wall-Mounted Air Filtration Unit (AC-like look, NO size limits in any dimension!)
  // =========================================================================
  buildAirFilterAssembly(af, wallLen, fullGroup, floorAlwaysGroup) {
    const t = this.wallThickness;
    // Unrestricted size in every dimension (only ensure strictly positive > 1 cm)
    const fw = Math.max(0.01, (Number(af.width) || 50) / 100);
    const fh = Math.max(0.01, (Number(af.height) || 36) / 100);
    const fd = Math.max(0.01, (Number(af.depth) || 24) / 100);
    const offsetM = Math.max(0, (Number(af.offset) || 0) / 100);
    const mountY = Math.max(0, (Number(af.mountHeight ?? 210)) / 100);

    const centerX = -wallLen / 2 + offsetM + fw / 2;
    const centerY = mountY + fh / 2;
    const centerZ = t / 2 + fd / 2;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.38,
      metalness: 0.14,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.45,
      metalness: 0.25,
    });
    const grilleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.65,
      metalness: 0.2,
    });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x06b6d4 });

    const afGroup = new THREE.Group();

    // Main wall-mounted filtration casing
    const body = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, fd), bodyMat);
    body.position.set(centerX, centerY, centerZ);
    body.castShadow = true;
    body.receiveShadow = true;
    afGroup.add(body);

    // Front recessed intake filter panel with horizontal louver ribs
    const frontInsetW = Math.max(0.01, fw * 0.78);
    const frontInsetH = Math.max(0.01, fh * 0.48);
    const intakePlate = new THREE.Mesh(new THREE.BoxGeometry(frontInsetW, frontInsetH, 0.012), grilleMat);
    intakePlate.position.set(centerX, centerY - fh * 0.06, centerZ + fd / 2 + 0.002);
    afGroup.add(intakePlate);

    // Clean horizontal filter bars across intake
    const ribCount = 3;
    for (let i = 0; i < ribCount; i++) {
      const frac = (i + 1) / (ribCount + 1) - 0.5;
      const rib = new THREE.Mesh(
        new THREE.BoxGeometry(frontInsetW + 0.006, Math.max(0.008, fh * 0.035), 0.018),
        trimMat
      );
      rib.position.set(centerX, centerY - fh * 0.06 + frac * frontInsetH, centerZ + fd / 2 + 0.005);
      afGroup.add(rib);
    }

    // Upper control bar + cyan status indicator
    const topStrip = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.01, fw * 0.88), Math.max(0.01, fh * 0.08), 0.01),
      trimMat
    );
    topStrip.position.set(centerX, centerY + fh * 0.34, centerZ + fd / 2 + 0.004);
    afGroup.add(topStrip);

    const led = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(0.03, fw * 0.12), Math.min(0.018, fh * 0.08), 0.012),
      ledMat
    );
    led.position.set(centerX + fw * 0.34, centerY + fh * 0.34, centerZ + fd / 2 + 0.007);
    afGroup.add(led);

    // Top cylindrical air duct collar hint (classic wall-mounted air filtration unit look!)
    const collarR = Math.min(fw * 0.18, fd * 0.32, 0.08);
    if (collarR >= 0.015) {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(collarR, collarR, 0.03, 16), trimMat);
      collar.position.set(centerX - fw * 0.22, mountY + fh + 0.015, centerZ);
      afGroup.add(collar);
    }

    afGroup.traverse((obj) => {
      obj.userData.airFilterId = af.id;
    });
    fullGroup.add(afGroup);

    // 2D / cutaway plan outline
    const markerGroup = new THREE.Group();
    const afLineGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(fw, fd));
    const afLineMat = new THREE.LineBasicMaterial({ color: 0x0891b2, transparent: true, opacity: 0.72 });
    const afPlanRect = new THREE.LineSegments(afLineGeo, afLineMat);
    afPlanRect.rotation.x = -Math.PI / 2;
    afPlanRect.position.set(centerX, 0.017, centerZ);
    markerGroup.add(afPlanRect);
    markerGroup.traverse((obj) => {
      obj.userData.airFilterId = af.id;
    });
    floorAlwaysGroup.add(markerGroup);

    this.airFilterControllers.set(af.id, {
      af,
      bodyMat,
      afLineMat,
    });
  }

  // =========================================================================
  // Electrical Fixtures: Light Switch (מתג) & Israeli Power Outlet (שקע חשמל)
  // =========================================================================
  buildElectricalAssembly(elec, wallLen, roomH, fullGroup, floorAlwaysGroup) {
    const t = this.wallThickness;
    const isSwitch = elec.kind === 'switch';
    const ew = Math.max(0.04, Math.min(0.6, (elec.width || 10) / 100));
    const eh = Math.max(0.04, Math.min(0.6, (elec.height || 10) / 100));
    const ed = 0.018;
    const offsetM = Math.max(0, Math.min(Math.max(0, wallLen - ew), (elec.offset || 0) / 100));
    const mountY = Math.max(0.05, Math.min(Math.max(0.1, roomH - eh - 0.02), (elec.mountHeight ?? (isSwitch ? 110 : 40)) / 100));

    const centerX = -wallLen / 2 + offsetM + ew / 2;
    const centerY = mountY + eh / 2;
    const centerZ = t / 2 + ed / 2;

    const borderMat = new THREE.MeshStandardMaterial({
      color: isSwitch ? 0xd97706 : 0xea580c,
      roughness: 0.45,
      metalness: 0.1,
    });
    const plateMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.04,
    });
    const detailDarkMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.5,
    });
    const socketWellMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.55,
    });

    const elGroup = new THREE.Group();

    // High-contrast colored outer trim frame so switches & outlets pop clearly on white walls
    const backFrame = new THREE.Mesh(new THREE.BoxGeometry(ew + 0.014, eh + 0.014, ed * 0.65), borderMat);
    backFrame.position.set(centerX, centerY, t / 2 + ed * 0.32);
    elGroup.add(backFrame);

    // White inner faceplate
    const plate = new THREE.Mesh(new THREE.BoxGeometry(ew, eh, ed), plateMat);
    plate.position.set(centerX, centerY, centerZ);
    plate.castShadow = true;
    elGroup.add(plate);

    if (isSwitch) {
      // Angled light switch rocker paddle
      const rocker = new THREE.Mesh(
        new THREE.BoxGeometry(ew * 0.48, eh * 0.62, 0.012),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 })
      );
      rocker.position.set(centerX, centerY, centerZ + ed / 2 + 0.004);
      rocker.rotation.x = -0.18;
      elGroup.add(rocker);

      // Small amber indicator stripe on switch
      const glow = new THREE.Mesh(
        new THREE.BoxGeometry(ew * 0.24, Math.max(0.008, eh * 0.08), 0.006),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b })
      );
      glow.position.set(centerX, centerY + eh * 0.18, centerZ + ed / 2 + 0.01);
      elGroup.add(glow);
    } else {
      // Recessed circular socket cavity + 3 Israeli Type-H pin holes
      const radius = Math.min(ew, eh) * 0.34;
      const well = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.008, 18), socketWellMat);
      well.rotation.x = Math.PI / 2;
      well.position.set(centerX, centerY, centerZ + ed / 2 + 0.001);
      elGroup.add(well);

      const pinR = Math.max(0.005, radius * 0.16);
      const pinGeo = new THREE.CylinderGeometry(pinR, pinR, 0.01, 10);
      const pinCoords = [
        [-radius * 0.42, radius * 0.22], // top-left
        [radius * 0.42, radius * 0.22],  // top-right
        [0, -radius * 0.44],             // bottom ground
      ];
      for (const [px, py] of pinCoords) {
        const pin = new THREE.Mesh(pinGeo, detailDarkMat);
        pin.rotation.x = Math.PI / 2;
        pin.position.set(centerX + px, centerY + py, centerZ + ed / 2 + 0.003);
        elGroup.add(pin);
      }
    }

    // Invisible generous click hitbox around switch/outlet so clicking is effortless from any angle!
    const hitboxMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const wallHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.3, ew + 0.18), Math.max(0.3, eh + 0.18), 0.14),
      hitboxMat
    );
    wallHitbox.position.set(centerX, centerY, t / 2 + 0.055);
    elGroup.add(wallHitbox);

    elGroup.traverse((obj) => {
      obj.userData.electricalId = elec.id;
    });
    fullGroup.add(elGroup);

    // 2D / cutaway wall-edge indicator bar + generous floor click hitbox
    const markerColor = isSwitch ? 0xd97706 : 0xea580c;
    const markerMat = new THREE.MeshBasicMaterial({ color: markerColor });
    const markerGroup = new THREE.Group();
    const markerMesh = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.1, ew), 0.022, 0.05), markerMat);
    markerMesh.position.set(centerX, 0.02, t / 2 + 0.028);
    markerGroup.add(markerMesh);

    const floorHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.26, ew + 0.14), 0.06, 0.22),
      hitboxMat.clone()
    );
    floorHitbox.position.set(centerX, 0.03, t / 2 + 0.06);
    markerGroup.add(floorHitbox);

    markerGroup.traverse((obj) => {
      obj.userData.electricalId = elec.id;
      obj.userData.isFloorMarker = true;
    });
    floorAlwaysGroup.add(markerGroup);

    this.electricalControllers.set(elec.id, {
      elec,
      borderMat,
      markerMat,
      defaultColor: markerColor,
    });
  }

  applyDoorAngle(ctrl, p) {
    const t = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    const maxAngle = (90 * Math.PI) / 180;
    let sign = 1;
    if (ctrl.isLeft && ctrl.isInward) sign = -1;
    else if (ctrl.isLeft && !ctrl.isInward) sign = 1;
    else if (!ctrl.isLeft && ctrl.isInward) sign = 1;
    else sign = -1;

    const angle = sign * maxAngle * t;
    ctrl.leafPivot.rotation.y = angle;
    ctrl.floorLeafPivot.rotation.y = angle;
  }

  setDoorHighlight(doorId, { selected, colliding }) {
    const ctrl = this.doorControllers.get(doorId);
    if (!ctrl) return;
    if (selected !== undefined) ctrl.isSelected = selected;
    if (colliding !== undefined) ctrl.isColliding = colliding;

    if (ctrl.isColliding) {
      ctrl.sectorMat.color.setHex(0xdc2626);
      ctrl.sectorMat.opacity = 0.44;
      ctrl.arcMat.color.setHex(0xdc2626);
    } else if (ctrl.isSelected) {
      ctrl.sectorMat.color.setHex(0x0d9488);
      ctrl.sectorMat.opacity = 0.24;
      ctrl.arcMat.color.setHex(0x0f766e);
    } else {
      ctrl.sectorMat.color.setHex(0x0d9488);
      ctrl.sectorMat.opacity = ctrl.door.isOpen ? 0.2 : 0.12;
      ctrl.arcMat.color.setHex(0x0d9488);
    }
  }

  setWindowSelected(windowId, selected) {
    const ctrl = this.windowControllers.get(windowId);
    if (!ctrl) return;
    ctrl.frameMat.color.setHex(selected ? 0x2563eb : 0x334155);
    ctrl.glassMat.opacity = selected ? 0.62 : 0.42;
  }

  setACSelected(acId, selected) {
    const ctrl = this.acControllers.get(acId);
    if (!ctrl) return;
    ctrl.bodyMat.color.setHex(selected ? 0xe0f2fe : 0xffffff);
    ctrl.acLineMat.color.setHex(selected ? 0x2563eb : 0x0284c7);
  }

  setAirFilterSelected(afId, selected) {
    const ctrl = this.airFilterControllers.get(afId);
    if (!ctrl) return;
    ctrl.bodyMat.color.setHex(selected ? 0xcffafe : 0xf1f5f9);
    ctrl.afLineMat.color.setHex(selected ? 0x2563eb : 0x0891b2);
  }

  setElectricalSelected(elId, selected) {
    const ctrl = this.electricalControllers.get(elId);
    if (!ctrl) return;
    const col = selected ? 0x2563eb : ctrl.defaultColor;
    ctrl.borderMat.color.setHex(col);
    ctrl.markerMat.color.setHex(col);
  }

  updateDoors(dt) {
    for (const ctrl of this.doorControllers.values()) {
      const target = ctrl.door.isOpen ? 1 : 0;
      if (Math.abs(ctrl.openProgress - target) > 0.001) {
        const speed = 4.2;
        if (ctrl.openProgress < target) {
          ctrl.openProgress = Math.min(target, ctrl.openProgress + dt * speed);
        } else {
          ctrl.openProgress = Math.max(target, ctrl.openProgress - dt * speed);
        }
        this.applyDoorAngle(ctrl, ctrl.openProgress);
      }
    }
  }

  getFixtureWorldCenter(wall, offsetCm, widthCm, yMeters, inwardZ = 0.08) {
    const w = this.dimensions.width;
    const l = this.dimensions.length;
    const tf = getWallTransform(wall, w, l, this.wallThickness);
    const localX = -tf.wallLenM / 2 + (offsetCm || 0) / 100 + widthCm / 200;
    const local = new THREE.Vector3(localX, yMeters, inwardZ);
    local.applyAxisAngle(new THREE.Vector3(0, 1, 0), tf.rotY);
    return local.add(tf.pos);
  }

  getDoorWorldCenter(door) {
    return this.getFixtureWorldCenter(door.wall, door.offset, door.width, (door.height / 100) * 0.52, 0.1);
  }

  getWindowWorldCenter(win) {
    const y = ((win.sillHeight ?? 90) + win.height / 2) / 100;
    return this.getFixtureWorldCenter(win.wall, win.offset, win.width, y, 0.12);
  }

  getACWorldCenter(ac) {
    const y = ((ac.mountHeight ?? 220) + (ac.height || 26) / 2) / 100;
    return this.getFixtureWorldCenter(ac.wall, ac.offset, ac.width, y, 0.22);
  }

  getAirFilterWorldCenter(af) {
    const y = ((af.mountHeight ?? 210) + (af.height || 36) / 2) / 100;
    const dM = Math.max(0.12, (af.depth || 24) / 100);
    return this.getFixtureWorldCenter(af.wall, af.offset, af.width, y, dM * 0.75 + 0.08);
  }

  getElectricalWorldCenter(elec) {
    // Position label slightly above switch/outlet so it doesn't cover the fixture itself
    const y = ((elec.mountHeight ?? (elec.kind === 'switch' ? 110 : 40)) + (elec.height || 10)) / 100 + 0.14;
    return this.getFixtureWorldCenter(elec.wall, elec.offset, elec.width, y, 0.12);
  }

  updateVisibility(camera, viewMode, cutawayEnabled) {
    if (viewMode === '2d' || !cutawayEnabled) {
      for (const wall of Object.values(this.walls)) {
        wall.fullGroup.visible = true;
        wall.curbGroup.visible = false;
      }
      if (this.cornerPillars) {
        for (const p of this.cornerPillars) p.group.visible = true;
      }
      return;
    }

    const wallVis = {};
    for (const [id, wall] of Object.entries(this.walls)) {
      const toCamera = new THREE.Vector3().subVectors(camera.position, wall.pos);
      toCamera.y = 0;
      const dot = toCamera.dot(wall.inwardNormal);
      const showFull = dot > -0.15;
      wall.fullGroup.visible = showFull;
      wall.curbGroup.visible = !showFull;
      wallVis[id] = showFull;
    }

    if (this.cornerPillars && this.cornerPillars.length === 4) {
      this.cornerPillars[0].group.visible = wallVis.north || wallVis.west;
      this.cornerPillars[1].group.visible = wallVis.north || wallVis.east;
      this.cornerPillars[2].group.visible = wallVis.south || wallVis.west;
      this.cornerPillars[3].group.visible = wallVis.south || wallVis.east;
    }
  }
}
