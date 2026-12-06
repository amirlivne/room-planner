import * as THREE from 'three';

function createBox(w, h, d, material) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createDashedRect(w, d, color = 0x0d9488, opacity = 0.6) {
  const hw = w / 2;
  const hd = d / 2;
  const pts = [
    new THREE.Vector3(-hw, 0, -hd),
    new THREE.Vector3(hw, 0, -hd),
    new THREE.Vector3(hw, 0, hd),
    new THREE.Vector3(-hw, 0, hd),
    new THREE.Vector3(-hw, 0, -hd),
  ];
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineDashedMaterial({
    color,
    dashSize: 0.08,
    gapSize: 0.05,
    transparent: true,
    opacity,
  });
  const line = new THREE.Line(geo, mat);
  line.computeLineDistances();
  return line;
}

function createSwingArc(radius, startAngle, endAngle, color = 0x0d9488) {
  const segments = 24;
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
    opacity: 0.7,
  });
  const line = new THREE.Line(geo, mat);
  line.computeLineDistances();
  return line;
}

export class FurnitureObject {
  constructor(data) {
    this.data = data;
    this.group = new THREE.Group();
    this.group.userData.furnitureId = data.id;
    this.openProgress = data.isOpen ? 1 : 0;
    this.isSelected = false;
    this.isColliding = false;
    this.isZoneBlocked = false;

    this.animParts = {};
    this.selectionOutline = null;
    this.collisionFloorFill = null;
    this.collisionOutline = null;
    this.clearanceGroup = null;
    this.frontIndicator = null;

    this.rebuildGeometry();
    this.syncTransform();
    this.applyOpenAnimation(this.openProgress);
  }

  disposeChildren() {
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
    this.animParts = {};
  }

  rebuildGeometry() {
    this.disposeChildren();
    const w = this.data.width / 100;
    const d = this.data.depth / 100;
    const h = this.data.height / 100;
    const opening = (this.data.openingSize || 0) / 100;

    switch (this.data.type) {
      case 'desk':
        this.buildDesk(w, d, h);
        break;
      case 'cabinet':
        this.buildCabinet(w, d, h, opening);
        break;
      case 'kids-bed':
        this.buildKidsBed(w, d, h);
        break;
      case 'sofa-bed':
        this.buildSofaBed(w, d, h, opening);
        break;
      case 'custom':
        this.buildCustom(w, d, h, opening);
        break;
    }

    this.buildOverlays(w, d, opening);

    // Tag every descendant mesh with furnitureId for raycasting
    this.group.traverse((obj) => {
      obj.userData.furnitureId = this.data.id;
    });
    if (this.clearanceGroup) {
      this.clearanceGroup.traverse((obj) => {
        obj.userData.isClearanceZone = true;
      });
    }

    this.applyOpenAnimation(this.openProgress);
    this.updateHighlightState();
  }

  // =========================================================================
  // 1. DESK — tabletop, pedestal drawers, legs, monitor, keyboard, chair zone
  // =========================================================================
  buildDesk(w, d, h) {
    const topMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.data.color || '#c99e70'),
      roughness: 0.55,
      metalness: 0.05,
    });
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.35,
    });
    const drawerFaceMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.6,
      metalness: 0.04,
    });
    const handleMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.3,
      metalness: 0.7,
    });

    const topThick = Math.min(0.045, h * 0.08);
    const legH = h - topThick;

    // Desktop
    const top = createBox(w, topThick, d, topMat);
    top.position.set(0, h - topThick / 2, 0);
    this.group.add(top);

    const hasPedestal = w >= 0.85;
    const pedW = hasPedestal ? Math.min(0.42, w * 0.34) : 0;

    // Left frame legs (front + back + connecting rails)
    const legT = 0.04;
    const insetX = w / 2 - legT / 2 - 0.03;
    const insetZ = d / 2 - legT / 2 - 0.03;

    const legFL = createBox(legT, legH, legT, frameMat);
    legFL.position.set(-insetX, legH / 2, insetZ);
    const legBL = createBox(legT, legH, legT, frameMat);
    legBL.position.set(-insetX, legH / 2, -insetZ);
    this.group.add(legFL, legBL);

    // Side rail on left
    const railL = createBox(legT * 0.7, 0.04, d - 0.08, frameMat);
    railL.position.set(-insetX, legH - 0.05, 0);
    this.group.add(railL);

    // Back modesty bar
    const backRail = createBox(w - 0.1, 0.08, 0.025, frameMat);
    backRail.position.set(0, legH - 0.06, -insetZ);
    this.group.add(backRail);

    if (hasPedestal) {
      // Right 3-drawer pedestal
      const pedD = d - 0.06;
      const pedH = legH - 0.03;
      const pedX = w / 2 - pedW / 2 - 0.03;
      const pedBody = createBox(pedW, pedH, pedD, topMat);
      pedBody.position.set(pedX, 0.03 + pedH / 2, 0);
      this.group.add(pedBody);

      const drawerCount = 3;
      const dH = (pedH - 0.04) / drawerCount;
      for (let i = 0; i < drawerCount; i++) {
        const dy = 0.05 + i * dH + dH / 2;
        const face = createBox(pedW - 0.025, dH - 0.015, 0.016, drawerFaceMat);
        face.position.set(pedX, dy, pedD / 2 + 0.008);
        this.group.add(face);

        const pull = createBox(Math.min(0.11, pedW * 0.4), 0.012, 0.016, handleMat);
        pull.position.set(pedX, dy, pedD / 2 + 0.022);
        this.group.add(pull);
      }
    } else {
      const legFR = createBox(legT, legH, legT, frameMat);
      legFR.position.set(insetX, legH / 2, insetZ);
      const legBR = createBox(legT, legH, legT, frameMat);
      legBR.position.set(insetX, legH / 2, -insetZ);
      this.group.add(legFR, legBR);
    }

    // Functional usage cues on desktop: Monitor, Keyboard, Mouse Pad, Notebook
    const screenW = Math.min(0.56, w * 0.48);
    const screenH = Math.min(0.33, screenW * 0.6);
    const monitorCenterX = hasPedestal ? -pedW * 0.35 : 0;

    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.25 });
    const screenMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.22,
      roughness: 0.2,
    });

    // Stand base + neck
    const standBase = createBox(Math.min(0.2, screenW * 0.42), 0.012, 0.12, darkMat);
    standBase.position.set(monitorCenterX, h + 0.006, -d / 2 + 0.12);
    const standNeck = createBox(0.035, 0.11, 0.025, darkMat);
    standNeck.position.set(monitorCenterX, h + 0.06, -d / 2 + 0.1);
    const bezel = createBox(screenW, screenH, 0.022, darkMat);
    bezel.position.set(monitorCenterX, h + 0.11 + screenH / 2, -d / 2 + 0.12);
    const display = createBox(screenW - 0.024, screenH - 0.024, 0.005, screenMat);
    display.position.set(monitorCenterX, h + 0.11 + screenH / 2, -d / 2 + 0.132);
    this.group.add(standBase, standNeck, bezel, display);

    // Keyboard & mouse
    const kbW = Math.min(0.36, w * 0.36);
    const kb = createBox(kbW, 0.012, 0.12, drawerFaceMat);
    kb.position.set(monitorCenterX - 0.03, h + 0.006, d * 0.16);
    this.group.add(kb);

    const mouse = createBox(0.055, 0.014, 0.09, darkMat);
    mouse.position.set(monitorCenterX + kbW / 2 + 0.05, h + 0.007, d * 0.16);
    this.group.add(mouse);

    // Subtle chair seating zone indicator on the floor in front (+Z)
    const chairZoneDepth = 0.55;
    const chairZoneW = Math.min(0.55, w * 0.65);
    const chairOutline = createDashedRect(chairZoneW, chairZoneDepth, 0x64748b, 0.38);
    chairOutline.position.set(monitorCenterX, 0.009, d / 2 + chairZoneDepth / 2);
    this.group.add(chairOutline);
  }

  // =========================================================================
  // 2. CABINET — hollow carcass, interior shelves, animated hinged doors + arc
  // =========================================================================
  buildCabinet(w, d, h, opening) {
    const bodyColor = new THREE.Color(this.data.color || '#f8fafc');
    const bodyMat = new THREE.MeshStandardMaterial({
      color: bodyColor,
      roughness: 0.55,
      metalness: 0.05,
    });
    const interiorMat = new THREE.MeshStandardMaterial({
      color: bodyColor.clone().multiplyScalar(0.88),
      roughness: 0.72,
    });
    const doorMat = new THREE.MeshStandardMaterial({
      color: bodyColor.clone().lerp(new THREE.Color(0xffffff), 0.12),
      roughness: 0.45,
      metalness: 0.06,
    });
    const handleMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.3,
      metalness: 0.75,
    });

    const wallT = 0.028;
    const doorT = 0.022;
    const plinthH = Math.min(0.08, h * 0.06);
    const carcassD = Math.max(0.12, d - doorT);
    const carcassZ = -doorT / 2;
    const innerW = Math.max(0.08, w - wallT * 2);
    const innerH = Math.max(0.1, h - plinthH - wallT * 2);

    // Plinth / kickboard
    const plinth = createBox(w - 0.02, plinthH, carcassD - 0.03, interiorMat);
    plinth.position.set(0, plinthH / 2, carcassZ - 0.01);
    this.group.add(plinth);

    // Back, Left, Right, Bottom, Top panels
    const back = createBox(w, h - plinthH, wallT, interiorMat);
    back.position.set(0, plinthH + (h - plinthH) / 2, carcassZ - carcassD / 2 + wallT / 2);

    const sideL = createBox(wallT, h - plinthH, carcassD, bodyMat);
    sideL.position.set(-w / 2 + wallT / 2, plinthH + (h - plinthH) / 2, carcassZ);

    const sideR = createBox(wallT, h - plinthH, carcassD, bodyMat);
    sideR.position.set(w / 2 - wallT / 2, plinthH + (h - plinthH) / 2, carcassZ);

    const bottom = createBox(innerW, wallT, carcassD, interiorMat);
    bottom.position.set(0, plinthH + wallT / 2, carcassZ);

    const top = createBox(w, wallT, d, bodyMat);
    top.position.set(0, h - wallT / 2, 0);

    this.group.add(back, sideL, sideR, bottom, top);

    // Interior shelves (visible when opened!)
    const shelfCount = Math.max(1, Math.min(5, Math.floor(innerH / 0.36)));
    for (let i = 1; i <= shelfCount; i++) {
      const sy = plinthH + wallT + (innerH * i) / (shelfCount + 1);
      const shelf = createBox(innerW - 0.004, 0.02, carcassD - wallT - 0.02, interiorMat);
      shelf.position.set(0, sy, carcassZ + wallT / 2 - 0.005);
      this.group.add(shelf);
    }

    // Clothes hanging rod near top if tall wardrobe
    if (h >= 1.55) {
      const rodGeo = new THREE.CylinderGeometry(0.012, 0.012, innerW - 0.02, 12);
      const rod = new THREE.Mesh(rodGeo, handleMat);
      rod.rotation.z = Math.PI / 2;
      rod.position.set(0, h - wallT - 0.14, carcassZ);
      this.group.add(rod);
    }

    // Animated Hinged Doors
    const doorStyle = this.data.doorStyle || 'double';
    const doorH = h - plinthH - wallT - 0.01;
    const doorCenterY = plinthH + doorH / 2 + 0.005;
    const hingeZ = d / 2 - doorT / 2;
    const gap = 0.008;

    const doors = [];

    const makeDoorLeaf = (leafW, sideSign) => {
      // sideSign = -1 for left-hinged door (pivots at -w/2), +1 for right-hinged door (pivots at +w/2)
      const pivot = new THREE.Group();
      pivot.position.set(sideSign * (w / 2 - 0.006), doorCenterY, hingeZ);

      const leaf = createBox(leafW, doorH, doorT, doorMat);
      leaf.position.set(-sideSign * (leafW / 2), 0, 0);
      pivot.add(leaf);

      // Subtle framed panel groove
      const trim = createBox(leafW - 0.06, doorH - 0.08, 0.006, interiorMat);
      trim.position.set(-sideSign * (leafW / 2), 0, doorT / 2 + 0.002);
      pivot.add(trim);

      // Vertical bar handle near opening edge
      const handleH = Math.min(0.24, doorH * 0.22);
      const handle = createBox(0.016, handleH, 0.028, handleMat);
      const handleOffsetX = -sideSign * (leafW - 0.045);
      const handleY = Math.min(0.1, doorH * 0.06);
      handle.position.set(handleOffsetX, handleY, doorT / 2 + 0.016);
      pivot.add(handle);

      this.group.add(pivot);
      return { pivot, sideSign, leafW };
    };

    if (doorStyle === 'single-left') {
      doors.push(makeDoorLeaf(w - 0.014, -1));
    } else if (doorStyle === 'single-right') {
      doors.push(makeDoorLeaf(w - 0.014, 1));
    } else {
      const leafW = w / 2 - gap;
      doors.push(makeDoorLeaf(leafW, -1));
      doors.push(makeDoorLeaf(leafW, 1));
    }

    // Floor clearance zone & architectural swing arcs matching exact openingSize
    const effectiveOpen = Math.max(0.15, opening || (doorStyle === 'double' ? w / 2 : w));
    const clearanceGroup = new THREE.Group();
    clearanceGroup.position.y = 0.012;

    const zoneFillGeo = new THREE.PlaneGeometry(w, effectiveOpen);
    const zoneFillMat = new THREE.MeshBasicMaterial({
      color: 0x0d9488,
      transparent: true,
      opacity: 0.12,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const zoneFill = new THREE.Mesh(zoneFillGeo, zoneFillMat);
    zoneFill.rotation.x = -Math.PI / 2;
    zoneFill.position.set(0, 0, d / 2 + effectiveOpen / 2);
    clearanceGroup.add(zoneFill);

    const zoneOutline = createDashedRect(w, effectiveOpen, 0x0d9488, 0.72);
    zoneOutline.position.set(0, 0.002, d / 2 + effectiveOpen / 2);
    clearanceGroup.add(zoneOutline);

    // Architectural door swing quarter-arcs
    const arcLines = [];
    if (doorStyle === 'single-left') {
      const arc = createSwingArc(effectiveOpen, 0, Math.PI / 2, 0x0d9488);
      arc.position.set(-w / 2, 0.003, d / 2);
      clearanceGroup.add(arc);
      arcLines.push(arc);
    } else if (doorStyle === 'single-right') {
      const arc = createSwingArc(effectiveOpen, Math.PI / 2, Math.PI, 0x0d9488);
      arc.position.set(w / 2, 0.003, d / 2);
      clearanceGroup.add(arc);
      arcLines.push(arc);
    } else {
      const arcL = createSwingArc(effectiveOpen, 0, Math.PI / 2, 0x0d9488);
      arcL.position.set(-w / 2, 0.003, d / 2);
      const arcR = createSwingArc(effectiveOpen, Math.PI / 2, Math.PI, 0x0d9488);
      arcR.position.set(w / 2, 0.003, d / 2);
      clearanceGroup.add(arcL, arcR);
      arcLines.push(arcL, arcR);
    }

    this.group.add(clearanceGroup);
    this.clearanceGroup = clearanceGroup;
    this.animParts = {
      type: 'cabinet',
      doors,
      zoneFillMat,
      zoneLines: [zoneOutline, ...arcLines],
      effectiveOpen,
    };
  }

  // =========================================================================
  // 3. KIDS BED — wooden slatted frame, safety guard rail, mattress, pillow, duvet
  // =========================================================================
  buildKidsBed(w, d, h) {
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0xe6ccb2,
      roughness: 0.62,
      metalness: 0.02,
    });
    const mattressMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.85,
    });
    const duvetMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.data.color || '#60a5fa'),
      roughness: 0.82,
    });
    const sheetCuffMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.8,
    });
    const pillowMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(this.data.color || '#60a5fa').lerp(new THREE.Color(0xffffff), 0.55),
      roughness: 0.8,
    });

    const postT = 0.05;
    const baseH = Math.min(0.24, h * 0.34);
    const frameRailH = 0.12;
    const headH = h;
    const footH = Math.max(baseH + 0.16, h * 0.65);

    // 4 Corner Posts
    const postPositions = [
      [-w / 2 + postT / 2, -d / 2 + postT / 2, headH],
      [w / 2 - postT / 2, -d / 2 + postT / 2, headH],
      [-w / 2 + postT / 2, d / 2 - postT / 2, footH],
      [w / 2 - postT / 2, d / 2 - postT / 2, footH],
    ];
    for (const [px, pz, ph] of postPositions) {
      const post = createBox(postT, ph, postT, woodMat);
      post.position.set(px, ph / 2, pz);
      this.group.add(post);
    }

    // Side rails & front/back rails
    const sideRailL = createBox(0.03, frameRailH, d - postT * 2, woodMat);
    sideRailL.position.set(-w / 2 + 0.02, baseH, 0);
    const sideRailR = createBox(0.03, frameRailH, d - postT * 2, woodMat);
    sideRailR.position.set(w / 2 - 0.02, baseH, 0);
    const footRail = createBox(w - postT * 2, frameRailH, 0.03, woodMat);
    footRail.position.set(0, baseH, d / 2 - 0.02);
    const headRail = createBox(w - postT * 2, frameRailH, 0.03, woodMat);
    headRail.position.set(0, baseH, -d / 2 + 0.02);
    this.group.add(sideRailL, sideRailR, footRail, headRail);

    // Slatted Headboard (-Z)
    const headTopBar = createBox(w - postT * 2, 0.055, 0.035, woodMat);
    headTopBar.position.set(0, headH - 0.04, -d / 2 + postT / 2);
    this.group.add(headTopBar);

    const slatSpan = w - postT * 2 - 0.08;
    const slatCount = Math.max(3, Math.floor(slatSpan / 0.11));
    const slatH = headH - baseH - 0.08;
    for (let i = 0; i < slatCount; i++) {
      const t = slatCount === 1 ? 0.5 : i / (slatCount - 1);
      const sx = -slatSpan / 2 + t * slatSpan;
      const slat = createBox(0.03, slatH, 0.02, woodMat);
      slat.position.set(sx, baseH + slatH / 2 + 0.02, -d / 2 + postT / 2);
      this.group.add(slat);
    }

    // Footboard top bar (+Z)
    const footTopBar = createBox(w - postT * 2, 0.05, 0.035, woodMat);
    footTopBar.position.set(0, footH - 0.04, d / 2 - postT / 2);
    this.group.add(footTopBar);

    // Kids Safety Guard Rail along left side (half-length from headboard)
    const guardLen = d * 0.56;
    const guardH = Math.min(0.24, (headH - baseH) * 0.55);
    const guardZ = -d / 2 + postT + guardLen / 2;
    const guardTopY = baseH + frameRailH / 2 + guardH;

    const guardTopBar = createBox(0.028, 0.035, guardLen, woodMat);
    guardTopBar.position.set(-w / 2 + 0.02, guardTopY, guardZ);
    this.group.add(guardTopBar);

    const guardEndPost = createBox(0.032, guardH + 0.02, 0.032, woodMat);
    guardEndPost.position.set(-w / 2 + 0.02, baseH + frameRailH / 2 + guardH / 2, -d / 2 + postT + guardLen);
    this.group.add(guardEndPost);

    const guardSpindles = Math.max(3, Math.floor(guardLen / 0.14));
    for (let i = 1; i < guardSpindles; i++) {
      const sz = -d / 2 + postT + (guardLen * i) / guardSpindles;
      const spindle = createBox(0.018, guardH, 0.018, woodMat);
      spindle.position.set(-w / 2 + 0.02, baseH + frameRailH / 2 + guardH / 2, sz);
      this.group.add(spindle);
    }

    // Mattress
    const matW = w - 0.08;
    const matD = d - 0.08;
    const matH = 0.14;
    const mattressY = baseH + matH / 2;
    const mattress = createBox(matW, matH, matD, mattressMat);
    mattress.position.set(0, mattressY, 0);
    this.group.add(mattress);

    // Pillow near headboard (-Z)
    const pillowW = Math.min(0.58, matW * 0.72);
    const pillowD = Math.min(0.34, matD * 0.22);
    const pillow = createBox(pillowW, 0.09, pillowD, pillowMat);
    pillow.position.set(0, baseH + matH + 0.042, -matD / 2 + pillowD / 2 + 0.05);
    pillow.rotation.x = 0.08;
    this.group.add(pillow);

    // Cozy Duvet / Blanket covering lower 64% of bed
    const duvetD = matD * 0.64;
    const duvet = createBox(matW + 0.015, 0.05, duvetD, duvetMat);
    duvet.position.set(0, baseH + matH + 0.02, matD / 2 - duvetD / 2 + 0.005);
    this.group.add(duvet);

    // Folded white top sheet cuff
    const cuff = createBox(matW + 0.018, 0.054, 0.09, sheetCuffMat);
    cuff.position.set(0, baseH + matH + 0.022, matD / 2 - duvetD + 0.045);
    this.group.add(cuff);
  }

  // =========================================================================
  // 4. SOFA BED — sofa cushions + animated pull-out unfolding bed + pillows
  // =========================================================================
  buildSofaBed(w, d, h, opening) {
    const fabricColor = new THREE.Color(this.data.color || '#4f6d7a');
    const fabricMat = new THREE.MeshStandardMaterial({
      color: fabricColor,
      roughness: 0.84,
      metalness: 0.02,
    });
    const cushionMat = new THREE.MeshStandardMaterial({
      color: fabricColor.clone().lerp(new THREE.Color(0xffffff), 0.12),
      roughness: 0.86,
    });
    const legMat = new THREE.MeshStandardMaterial({
      color: 0x3b2f2f,
      roughness: 0.55,
    });
    const frameMetalMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.45,
      metalness: 0.5,
    });
    const mattressMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.85,
    });
    const bedBlanketMat = new THREE.MeshStandardMaterial({
      color: fabricColor.clone().lerp(new THREE.Color(0xfef3c7), 0.58),
      roughness: 0.86,
    });
    const accentPillowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.8,
    });
    const sleepPillowMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
    });

    const armW = Math.min(0.18, w * 0.11);
    const backT = Math.min(0.2, d * 0.24);
    const legH = 0.08;
    const baseH = Math.min(0.22, h * 0.28);
    const seatTopY = legH + baseH;
    const cushionH = Math.min(0.15, h * 0.18);
    const armH = Math.max(seatTopY + cushionH + 0.14, h * 0.72);
    const innerW = Math.max(0.3, w - armW * 2);
    const seatD = Math.max(0.3, d - backT);

    // 4 Short Wooden Feet
    const footOffsets = [
      [-w / 2 + 0.08, -d / 2 + 0.08],
      [w / 2 - 0.08, -d / 2 + 0.08],
      [-w / 2 + 0.08, d / 2 - 0.08],
      [w / 2 - 0.08, d / 2 - 0.08],
    ];
    for (const [fx, fz] of footOffsets) {
      const foot = createBox(0.05, legH, 0.05, legMat);
      foot.position.set(fx, legH / 2, fz);
      this.group.add(foot);
    }

    // Base box
    const base = createBox(innerW, baseH, d, fabricMat);
    base.position.set(0, legH + baseH / 2, 0);
    this.group.add(base);

    // Left & Right Padded Armrests
    const armL = createBox(armW, armH - legH, d, fabricMat);
    armL.position.set(-w / 2 + armW / 2, legH + (armH - legH) / 2, 0);
    const armR = createBox(armW, armH - legH, d, fabricMat);
    armR.position.set(w / 2 - armW / 2, legH + (armH - legH) / 2, 0);
    this.group.add(armL, armR);

    // Backrest Frame
    const backH = h - legH;
    const backFrame = createBox(innerW, backH, backT, fabricMat);
    backFrame.position.set(0, legH + backH / 2, -d / 2 + backT / 2);
    this.group.add(backFrame);

    // Sofa-state Back Cushions & Throw Pillows (tuck/fade slightly when opened)
    const sofaBackGroup = new THREE.Group();
    const cushionCount = w >= 1.7 ? 3 : 2;
    const singleCushW = (innerW - 0.04) / cushionCount;
    const backCushH = Math.max(0.24, h - seatTopY - cushionH + 0.04);

    for (let i = 0; i < cushionCount; i++) {
      const cx = -innerW / 2 + 0.02 + singleCushW * (i + 0.5);
      const backCush = createBox(singleCushW - 0.02, backCushH, 0.14, cushionMat);
      backCush.position.set(cx, seatTopY + cushionH + backCushH / 2 - 0.04, -d / 2 + backT + 0.06);
      backCush.rotation.x = -0.14;
      sofaBackGroup.add(backCush);

      // Seat cushions
      const seatCush = createBox(singleCushW - 0.015, cushionH, seatD - 0.02, cushionMat);
      seatCush.position.set(cx, seatTopY + cushionH / 2, backT / 2);
      sofaBackGroup.add(seatCush);
    }

    // Two cozy throw pillows on left & right ends
    const throwL = createBox(0.26, 0.26, 0.09, accentPillowMat);
    throwL.position.set(-innerW / 2 + 0.18, seatTopY + cushionH + 0.13, -d / 2 + backT + 0.18);
    throwL.rotation.set(-0.2, 0.45, 0.08);
    const throwR = createBox(0.26, 0.26, 0.09, accentPillowMat);
    throwR.position.set(innerW / 2 - 0.18, seatTopY + cushionH + 0.13, -d / 2 + backT + 0.18);
    throwR.rotation.set(-0.2, -0.45, -0.08);
    sofaBackGroup.add(throwL, throwR);

    this.group.add(sofaBackGroup);

    // Pull-Out Unfolding Bed Assembly anchored at backrest front edge (z = -d/2 + backT)
    const ext = Math.max(0.4, opening || 1.1);
    const fullSleepD = seatD + ext;
    const bedAnchorZ = -d / 2 + backT;
    const bedAssembly = new THREE.Group();
    bedAssembly.position.set(0, 0, bedAnchorZ);

    // Metal pull-out frame + front support legs (local z from 0 to fullSleepD)
    const bedY = seatTopY + cushionH * 0.42;
    const pullFrame = createBox(innerW - 0.04, 0.05, ext + 0.14, frameMetalMat);
    pullFrame.position.set(0, bedY - 0.045, seatD + ext / 2 - 0.06);
    bedAssembly.add(pullFrame);

    const frontLegL = createBox(0.035, bedY - 0.05, 0.035, frameMetalMat);
    frontLegL.position.set(-innerW / 2 + 0.08, (bedY - 0.05) / 2, fullSleepD - 0.06);
    const frontLegR = createBox(0.035, bedY - 0.05, 0.035, frameMetalMat);
    frontLegR.position.set(innerW / 2 - 0.08, (bedY - 0.05) / 2, fullSleepD - 0.06);
    bedAssembly.add(frontLegL, frontLegR);

    // Continuous quilted sleeping mattress spanning from backrest (0) to fullSleepD
    const sleepMat = createBox(innerW - 0.03, 0.12, fullSleepD - 0.02, mattressMat);
    sleepMat.position.set(0, bedY + 0.04, fullSleepD / 2);
    bedAssembly.add(sleepMat);

    // Unfolded cozy duvet/blanket on lower 62% of the bed
    const blanketD = fullSleepD * 0.62;
    const blanket = createBox(innerW - 0.01, 0.04, blanketD, bedBlanketMat);
    blanket.position.set(0, bedY + 0.115, fullSleepD - blanketD / 2);
    bedAssembly.add(blanket);

    // Two sleeping pillows at the head of the unfolded bed
    const spW = Math.min(0.55, (innerW - 0.18) / 2);
    const sp1 = createBox(spW, 0.09, 0.34, sleepPillowMat);
    sp1.position.set(-spW / 2 - 0.04, bedY + 0.14, 0.22);
    const sp2 = createBox(spW, 0.09, 0.34, sleepPillowMat);
    sp2.position.set(spW / 2 + 0.04, bedY + 0.14, 0.22);
    bedAssembly.add(sp1, sp2);

    this.group.add(bedAssembly);

    // Floor clearance zone showing exact unfolded extension
    const clearanceGroup = new THREE.Group();
    clearanceGroup.position.y = 0.012;

    const zoneFillGeo = new THREE.PlaneGeometry(w, ext);
    const zoneFillMat = new THREE.MeshBasicMaterial({
      color: 0x0d9488,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const zoneFill = new THREE.Mesh(zoneFillGeo, zoneFillMat);
    zoneFill.rotation.x = -Math.PI / 2;
    zoneFill.position.set(0, 0, d / 2 + ext / 2);
    clearanceGroup.add(zoneFill);

    const zoneOutline = createDashedRect(w, ext, 0x0d9488, 0.62);
    zoneOutline.position.set(0, 0.002, d / 2 + ext / 2);
    clearanceGroup.add(zoneOutline);

    this.group.add(clearanceGroup);
    this.clearanceGroup = clearanceGroup;

    this.animParts = {
      type: 'sofa-bed',
      sofaBackGroup,
      bedAssembly,
      ext,
      zoneFillMat,
      zoneLines: [zoneOutline],
    };
  }

  // =========================================================================
  // 5. CUSTOM FURNITURE — clean modern furniture block with optional opening drawer
  // =========================================================================
  buildCustom(w, d, h, opening) {
    const mainColor = new THREE.Color(this.data.color || '#d4a373');
    const bodyMat = new THREE.MeshStandardMaterial({
      color: mainColor,
      roughness: 0.58,
      metalness: 0.06,
    });
    const topMat = new THREE.MeshStandardMaterial({
      color: mainColor.clone().lerp(new THREE.Color(0xffffff), 0.16),
      roughness: 0.45,
      metalness: 0.06,
    });
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.6,
    });
    const handleMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.3,
      metalness: 0.72,
    });

    const plinthH = Math.min(0.06, h * 0.1);
    const topT = Math.min(0.035, h * 0.08);
    const bodyH = Math.max(0.1, h - plinthH - topT);

    // Plinth / base
    const plinth = createBox(w - 0.04, plinthH, d - 0.04, baseMat);
    plinth.position.set(0, plinthH / 2, 0);
    this.group.add(plinth);

    // Main body
    const body = createBox(w - 0.01, bodyH, d - 0.01, bodyMat);
    body.position.set(0, plinthH + bodyH / 2, 0);
    this.group.add(body);

    // Clean top surface cap
    const cap = createBox(w, topT, d, topMat);
    cap.position.set(0, h - topT / 2, 0);
    this.group.add(cap);

    // Subtle front accent groove & handle cue on +Z face so orientation is obvious
    const handleW = Math.min(0.24, w * 0.35);
    const handle = createBox(handleW, 0.018, 0.022, handleMat);
    handle.position.set(0, plinthH + bodyH * 0.75, d / 2 + 0.008);
    this.group.add(handle);

    if (opening > 0.05) {
      // Animated front pull-out tray / drawer extending by exact openingSize
      const drawerGroup = new THREE.Group();
      const drawerH = Math.min(bodyH * 0.5, 0.28);
      const drawerBox = createBox(w - 0.06, drawerH, opening, topMat);
      drawerBox.position.set(0, plinthH + bodyH * 0.45, d / 2 + opening / 2);
      drawerGroup.add(drawerBox);

      const drawerFront = createBox(w - 0.04, drawerH + 0.02, 0.02, bodyMat);
      drawerFront.position.set(0, plinthH + bodyH * 0.45, d / 2 + opening + 0.01);
      drawerGroup.add(drawerFront);
      this.group.add(drawerGroup);

      // Floor clearance zone
      const clearanceGroup = new THREE.Group();
      clearanceGroup.position.y = 0.012;
      const zoneFillGeo = new THREE.PlaneGeometry(w, opening);
      const zoneFillMat = new THREE.MeshBasicMaterial({
        color: 0x0d9488,
        transparent: true,
        opacity: 0.1,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const zoneFill = new THREE.Mesh(zoneFillGeo, zoneFillMat);
      zoneFill.rotation.x = -Math.PI / 2;
      zoneFill.position.set(0, 0, d / 2 + opening / 2);
      clearanceGroup.add(zoneFill);

      const zoneOutline = createDashedRect(w, opening, 0x0d9488, 0.62);
      zoneOutline.position.set(0, 0.002, d / 2 + opening / 2);
      clearanceGroup.add(zoneOutline);

      this.group.add(clearanceGroup);
      this.clearanceGroup = clearanceGroup;
      this.animParts = {
        type: 'custom',
        drawerGroup,
        opening,
        zoneFillMat,
        zoneLines: [zoneOutline],
      };
    }
  }

  // =========================================================================
  // Selection, Collision, and Front-Direction Overlays
  // =========================================================================
  buildOverlays(w, d, opening) {
    const pad = 0.04;
    const makeRectLoop = (rw, rd, color, zOffset = 0) => {
      const hw = rw / 2;
      const hd = rd / 2;
      const pts = [
        new THREE.Vector3(-hw, 0, -hd + zOffset),
        new THREE.Vector3(hw, 0, -hd + zOffset),
        new THREE.Vector3(hw, 0, hd + zOffset),
        new THREE.Vector3(-hw, 0, hd + zOffset),
        new THREE.Vector3(-hw, 0, -hd + zOffset),
      ];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color });
      const line = new THREE.Line(geo, mat);
      line.position.y = 0.018;
      return line;
    };

    // Selection outline (blue)
    this.selectionOutline = makeRectLoop(w + pad * 2, d + pad * 2, 0x2563eb);
    this.selectionOutline.visible = false;
    this.group.add(this.selectionOutline);

    // Front orientation arrow chevron on floor (+Z)
    const arrowPts = [
      new THREE.Vector3(-0.08, 0, d / 2 + 0.05),
      new THREE.Vector3(0, 0, d / 2 + 0.14),
      new THREE.Vector3(0.08, 0, d / 2 + 0.05),
    ];
    const arrowGeo = new THREE.BufferGeometry().setFromPoints(arrowPts);
    const arrowMat = new THREE.LineBasicMaterial({ color: 0x2563eb });
    this.frontIndicator = new THREE.Line(arrowGeo, arrowMat);
    this.frontIndicator.position.y = 0.02;
    this.frontIndicator.visible = false;
    this.group.add(this.frontIndicator);

    // Semi-opaque RED floor fill under colliding furniture (just like the green opening zones!)
    const redFloorGeo = new THREE.PlaneGeometry(w + pad * 2.2, d + pad * 2.2);
    const redFloorMat = new THREE.MeshBasicMaterial({
      color: 0xdc2626,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.collisionFloorFill = new THREE.Mesh(redFloorGeo, redFloorMat);
    this.collisionFloorFill.rotation.x = -Math.PI / 2;
    this.collisionFloorFill.position.y = 0.015;
    this.collisionFloorFill.visible = false;
    this.group.add(this.collisionFloorFill);

    // Collision outline (red — adapts to active open state in updateHighlightState)
    this.collisionClosedOutline = makeRectLoop(w + pad * 2.4, d + pad * 2.4, 0xdc2626);
    this.collisionClosedOutline.position.y = 0.022;
    this.collisionClosedOutline.visible = false;
    this.group.add(this.collisionClosedOutline);

    const openExtra =
      (this.data.type === 'cabinet' || this.data.type === 'sofa-bed' || this.data.type === 'custom') && opening > 0
        ? opening
        : 0;
    this.collisionOpenOutline = makeRectLoop(
      w + pad * 2.4,
      d + openExtra + pad * 2.4,
      0xdc2626,
      openExtra / 2
    );
    this.collisionOpenOutline.position.y = 0.022;
    this.collisionOpenOutline.visible = false;
    this.group.add(this.collisionOpenOutline);
  }

  syncTransform() {
    this.group.position.set(this.data.x / 100, 0, this.data.z / 100);
    this.group.rotation.y = ((this.data.rotation || 0) * Math.PI) / 180;
  }

  setSelected(selected) {
    this.isSelected = selected;
    this.updateHighlightState();
  }

  setColliding(colliding, zoneBlocked = false) {
    this.isColliding = colliding;
    this.isZoneBlocked = zoneBlocked;
    this.updateHighlightState();
  }

  updateHighlightState() {
    const anyAlert = this.isColliding || this.isZoneBlocked;
    if (this.selectionOutline) {
      this.selectionOutline.visible = this.isSelected && !anyAlert;
    }
    if (this.frontIndicator) {
      this.frontIndicator.visible = this.isSelected;
    }
    if (this.collisionFloorFill) {
      this.collisionFloorFill.visible = this.isColliding;
    }
    if (this.collisionClosedOutline && this.collisionOpenOutline) {
      this.collisionClosedOutline.visible = this.isColliding && !this.isZoneBlocked;
      this.collisionOpenOutline.visible = this.isZoneBlocked;
    }
    if (this.animParts.zoneFillMat) {
      if (this.isZoneBlocked) {
        this.animParts.zoneFillMat.color.setHex(0xdc2626);
        this.animParts.zoneFillMat.opacity = 0.44;
      } else {
        this.animParts.zoneFillMat.color.setHex(0x0d9488);
        this.animParts.zoneFillMat.opacity = this.data.isOpen ? 0.2 : 0.12;
      }
    }
    if (this.animParts.zoneLines) {
      const lineColor = this.isZoneBlocked ? 0xdc2626 : 0x0d9488;
      for (const line of this.animParts.zoneLines) {
        if (line.material) line.material.color.setHex(lineColor);
      }
    }
  }

  applyOpenAnimation(p) {
    // Ease cubic
    const t = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;

    if (this.animParts.type === 'cabinet') {
      const { doors, effectiveOpen } = this.animParts;
      for (const { pivot, sideSign, leafW } of doors) {
        // Swing open up to 96° (or proportional angle if user set smaller opening than door leaf)
        const maxAngle =
          effectiveOpen < leafW
            ? Math.asin(Math.max(0.25, Math.min(1, effectiveOpen / leafW)))
            : (96 * Math.PI) / 180;
        // Left-hinged (sideSign = -1) opens counter-clockwise around Y (negative Y rotation swings +X toward +Z)
        // Wait: in Three.js right-handed coords, +Y rotation moves +X toward -Z, so -Y rotation moves +X toward +Z!
        // For left hinge (sideSign = -1), leaf extends along +X, so rotating by -angle swings it forward (+Z)!
        // For right hinge (sideSign = +1), leaf extends along -X, so rotating by +angle swings it forward (+Z)!
        pivot.rotation.y = sideSign * maxAngle * t;
      }
    } else if (this.animParts.type === 'sofa-bed') {
      const { sofaBackGroup, bedAssembly } = this.animParts;
      if (t <= 0.01) {
        bedAssembly.visible = false;
        sofaBackGroup.visible = true;
      } else {
        bedAssembly.visible = true;
        sofaBackGroup.visible = t < 0.35;
        // Scale smoothly forward along +Z from the backrest anchor (never pokes out back!)
        bedAssembly.scale.z = Math.max(0.25, t);
      }
    } else if (this.animParts.type === 'custom') {
      const { drawerGroup, opening } = this.animParts;
      if (t <= 0.01) {
        drawerGroup.visible = false;
      } else {
        drawerGroup.visible = true;
        drawerGroup.position.z = -(1 - t) * opening;
      }
    }
  }

  update(dt) {
    const target = this.data.isOpen ? 1 : 0;
    if (Math.abs(this.openProgress - target) > 0.001) {
      const speed = 3.8;
      if (this.openProgress < target) {
        this.openProgress = Math.min(target, this.openProgress + dt * speed);
      } else {
        this.openProgress = Math.max(target, this.openProgress - dt * speed);
      }
      this.applyOpenAnimation(this.openProgress);
      return true;
    }
    return false;
  }
}
