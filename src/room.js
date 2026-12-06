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

function createSwingArc(radius, startAngle, endAngle, color = 0x2563eb) {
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
    opacity: 0.8,
  });
  const line = new THREE.Line(geo, mat);
  line.computeLineDistances();
  return line;
}

export function getWallLengthCm(wall, room) {
  return wall === 'north' || wall === 'south' ? room.width : room.length;
}

export function getWallTransform(wall, roomWidthM, roomLengthM, t = 0.12) {
  // Local space of every wall:
  // +X runs along the interior wall length [-wallLen/2 .. +wallLen/2]
  // +Z points INWARD into the room
  // +Y points UP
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
    this.doorControllers = new Map(); // doorId -> controller
    this.dimensions = { width: 4.2, length: 3.6, height: 2.6 };
    this.wallThickness = 0.12;
  }

  build(widthCm, lengthCm, heightCm, doors = []) {
    // Preserve current openProgress for smooth rebuilds while sliding
    const prevProgress = new Map();
    for (const [id, ctrl] of this.doorControllers.entries()) {
      prevProgress.set(id, ctrl.openProgress);
    }
    this.doorControllers.clear();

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

    // 4 Corner pillars so walls join cleanly at outer corners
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

    // Group doors by wall
    const doorsByWall = { north: [], south: [], west: [], east: [] };
    for (const door of doors) {
      if (doorsByWall[door.wall]) {
        doorsByWall[door.wall].push(door);
      }
    }

    // Build all 4 walls with real cutouts for doors
    this.walls = {};
    for (const wallId of ['north', 'south', 'west', 'east']) {
      this.walls[wallId] = this.buildWallWithDoors(
        wallId,
        w,
        l,
        h,
        doorsByWall[wallId],
        prevProgress
      );
    }
  }

  buildWallWithDoors(wallId, roomW, roomL, h, wallDoors, prevProgress) {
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
    const doorFloorGroup = new THREE.Group(); // Always visible even when wall is cut away!

    const bbH = 0.09;
    const bbD = 0.016;
    const curbH = 0.07;

    // Normalize and sort doors along wall [0 .. wallLen]
    const sortedDoors = [...wallDoors]
      .map((d) => {
        const dw = Math.min(wallLen - 0.1, Math.max(0.4, d.width / 100));
        const dh = Math.min(h - 0.05, Math.max(1.2, d.height / 100));
        const start = Math.max(0, Math.min(wallLen - dw, (d.offset || 0) / 100));
        return { raw: d, dw, dh, start, end: start + dw };
      })
      .sort((a, b) => a.start - b.start);

    // Helper to add a solid full-height wall segment spanning [s0, s1] in [0..wallLen]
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

      // Cutaway curb segment (leaves gap at doorway!)
      const curb = new THREE.Mesh(new THREE.BoxGeometry(segLen, curbH, t), curbMat.clone());
      curb.position.set(localX, curbH / 2, 0);
      curb.receiveShadow = true;
      curbGroup.add(curb);
    };

    let cursor = 0;
    for (const dInfo of sortedDoors) {
      const s0 = Math.max(cursor, dInfo.start);
      const s1 = Math.max(s0, dInfo.end);
      if (s0 > cursor) {
        addSolidSegment(cursor, s0);
      }

      // Header/lintel above the doorway
      const actualW = s1 - s0;
      if (actualW > 0.05) {
        const localCenterX = -wallLen / 2 + (s0 + s1) / 2;
        const headerH = h - dInfo.dh;
        if (headerH > 0.01) {
          const header = new THREE.Mesh(new THREE.BoxGeometry(actualW, headerH, t), wallMat.clone());
          header.position.set(localCenterX, dInfo.dh + headerH / 2, 0);
          header.castShadow = true;
          header.receiveShadow = true;
          fullGroup.add(header);
        }

        // Top cap continues across wall header
        const cap = new THREE.Mesh(new THREE.BoxGeometry(actualW + 0.002, 0.025, t + 0.002), wallCapMat.clone());
        cap.position.set(localCenterX, h + 0.0125, 0);
        fullGroup.add(cap);

        // Build detailed 3D door frame + animated door leaf + floor swing arc
        this.buildDoorAssembly(dInfo.raw, -wallLen / 2 + s0, actualW, dInfo.dh, fullGroup, doorFloorGroup, prevProgress);
      }

      cursor = Math.max(cursor, s1);
    }

    if (cursor < wallLen) {
      addSolidSegment(cursor, wallLen);
    }

    curbGroup.visible = false;
    container.add(fullGroup, curbGroup, doorFloorGroup);
    this.group.add(container);

    return {
      container,
      fullGroup,
      curbGroup,
      doorFloorGroup,
      inwardNormal: tf.inwardNormal,
      pos: tf.pos.clone(),
      wallId,
    };
  }

  buildDoorAssembly(door, x0, dw, dh, fullGroup, doorFloorGroup, prevProgress) {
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

    // Door frame jambs & top header (inside fullGroup so it hides cleanly on cutaway)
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

    // Animated Door Leaf (pivots around hinge edge)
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

    // Subtle recessed decorative panel accents on both sides of the door leaf
    const pW = Math.max(0.15, leafW - 0.18);
    const upperPanel = new THREE.Mesh(new THREE.BoxGeometry(pW, leafH * 0.38, leafT + 0.006), panelMat);
    upperPanel.position.set(dirX * (leafW / 2), leafH * 0.2, 0);
    const lowerPanel = new THREE.Mesh(new THREE.BoxGeometry(pW, leafH * 0.34, leafT + 0.006), panelMat);
    lowerPanel.position.set(dirX * (leafW / 2), -leafH * 0.24, 0);
    leafPivot.add(upperPanel, lowerPanel);

    // Door lever handles on both sides
    const handleX = dirX * (leafW - 0.09);
    const handleY = Math.min(0, -leafH / 2 + 1.0); // ~1.0m from floor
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

    // Floor threshold + architectural swing arc + filled sector (always visible in 2D & 3D cutaway!)
    const floorVisual = new THREE.Group();
    const threshold = new THREE.Mesh(new THREE.BoxGeometry(dw, 0.014, t + 0.02), thresholdMat);
    threshold.position.set(x0 + dw / 2, 0.007, 0);
    floorVisual.add(threshold);

    // Swing arc & translucent quarter-circle sweep on the floor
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

    const arcLine = createSwingArc(dw, startA, endA, 0x2563eb);
    arcLine.position.set(arcOriginX, 0.014, arcZ);
    floorVisual.add(arcLine);

    // Translucent quarter-disc floor sweep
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
      color: 0x2563eb,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sectorMesh = new THREE.Mesh(sectorGeo, sectorMat);
    sectorMesh.rotation.x = -Math.PI / 2;
    sectorMesh.position.set(arcOriginX, 0.011, arcZ);
    floorVisual.add(sectorMesh);

    // 2D/Cutaway floor leaf indicator line (shows door clearly in 2D and cutaway mode)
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
    doorFloorGroup.add(floorVisual);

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

  applyDoorAngle(ctrl, p) {
    const t = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    const maxAngle = (90 * Math.PI) / 180;
    // Left hinge + inward => -90deg; Left + outward => +90deg
    // Right hinge + inward => +90deg; Right + outward => -90deg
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
      ctrl.sectorMat.opacity = 0.24;
      ctrl.arcMat.color.setHex(0xdc2626);
    } else if (ctrl.isSelected) {
      ctrl.sectorMat.color.setHex(0x2563eb);
      ctrl.sectorMat.opacity = 0.2;
      ctrl.arcMat.color.setHex(0x1d4ed8);
    } else {
      ctrl.sectorMat.color.setHex(0x2563eb);
      ctrl.sectorMat.opacity = ctrl.door.isOpen ? 0.14 : 0.08;
      ctrl.arcMat.color.setHex(0x2563eb);
    }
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

  getDoorWorldCenter(door) {
    const w = this.dimensions.width;
    const l = this.dimensions.length;
    const tf = getWallTransform(door.wall, w, l, this.wallThickness);
    const dw = door.width / 100;
    const offsetM = (door.offset || 0) / 100;
    const localX = -tf.wallLenM / 2 + offsetM + dw / 2;
    const local = new THREE.Vector3(localX, (door.height / 100) * 0.55, 0.08);
    local.applyAxisAngle(new THREE.Vector3(0, 1, 0), tf.rotY);
    return local.add(tf.pos);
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

    // Show corner pillar only if at least one adjacent wall is full height
    if (this.cornerPillars && this.cornerPillars.length === 4) {
      this.cornerPillars[0].group.visible = wallVis.north || wallVis.west;
      this.cornerPillars[1].group.visible = wallVis.north || wallVis.east;
      this.cornerPillars[2].group.visible = wallVis.south || wallVis.west;
      this.cornerPillars[3].group.visible = wallVis.south || wallVis.east;
    }
  }
}
