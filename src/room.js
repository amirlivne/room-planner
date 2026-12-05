import * as THREE from 'three';

function createWoodFloorTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  // Warm light oak base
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

    // Subtle wood grain lines
    ctx.strokeStyle = 'rgba(148, 114, 78, 0.12)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 6; i++) {
      const gy = y + ((i + 0.5) * plankH) / 6;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(170, gy + ((row + i) % 2 ? 2 : -2), 340, gy - ((row + i) % 2 ? 2 : -2), 512, gy);
      ctx.stroke();
    }

    // Plank horizontal seam
    ctx.strokeStyle = 'rgba(120, 92, 62, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();

    // Vertical staggered butt joint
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

export class RoomMesh {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'RoomGroup';
    this.floorTexture = createWoodFloorTexture();
    this.floorMesh = null;
    this.walls = {};
    this.dimensions = { width: 4.2, length: 3.6, height: 2.6 };
    this.wallThickness = 0.12;
  }

  build(widthCm, lengthCm, heightCm) {
    // Dispose existing children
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

    // Floor repeat proportional to meters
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

    // Subtle crisp inner floor border line
    const borderGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, l));
    const borderMat = new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.5 });
    const borderLine = new THREE.LineSegments(borderGeo, borderMat);
    borderLine.rotation.x = -Math.PI / 2;
    borderLine.position.y = 0.004;
    this.group.add(borderLine);

    // Wall builder (full wall + low cutaway curb + 2D dark top cap)
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xf6f7f9,
      roughness: 0.88,
      metalness: 0.02,
    });
    const wallTopCapMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.6,
      metalness: 0.08,
    });
    const baseboardMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
    });

    const createWall = (name, sizeX, sizeZ, posX, posZ, inwardNormal) => {
      const container = new THREE.Group();
      container.name = `Wall_${name}`;
      container.userData.inwardNormal = inwardNormal;

      // Full height wall body
      const fullGroup = new THREE.Group();
      const bodyGeo = new THREE.BoxGeometry(sizeX, h, sizeZ);
      const bodyMesh = new THREE.Mesh(bodyGeo, wallMat.clone());
      bodyMesh.position.set(posX, h / 2, posZ);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      fullGroup.add(bodyMesh);

      // Top architectural dark cap
      const capGeo = new THREE.BoxGeometry(sizeX + 0.002, 0.025, sizeZ + 0.002);
      const capMesh = new THREE.Mesh(capGeo, wallTopCapMat.clone());
      capMesh.position.set(posX, h + 0.0125, posZ);
      fullGroup.add(capMesh);

      // Baseboard trim on inward side
      const bbH = 0.09;
      const bbD = 0.016;
      const isHorizontal = sizeX > sizeZ;
      const bbGeo = isHorizontal
        ? new THREE.BoxGeometry(w, bbH, bbD)
        : new THREE.BoxGeometry(bbD, bbH, l);
      const bbMesh = new THREE.Mesh(bbGeo, baseboardMat.clone());
      bbMesh.position.set(
        posX + inwardNormal.x * (t / 2 + bbD / 2),
        bbH / 2,
        posZ + inwardNormal.z * (t / 2 + bbD / 2)
      );
      fullGroup.add(bbMesh);

      // Low cutaway curb (shown when camera is on the outside of this wall in 3D cutaway mode)
      const curbH = 0.07;
      const curbGroup = new THREE.Group();
      const curbGeo = new THREE.BoxGeometry(sizeX, curbH, sizeZ);
      const curbMesh = new THREE.Mesh(curbGeo, wallTopCapMat.clone());
      curbMesh.material.color.setHex(0x94a3b8);
      curbMesh.position.set(posX, curbH / 2, posZ);
      curbMesh.receiveShadow = true;
      curbGroup.add(curbMesh);
      curbGroup.visible = false;

      container.add(fullGroup);
      container.add(curbGroup);
      this.group.add(container);

      return { container, fullGroup, curbGroup, inwardNormal, pos: new THREE.Vector3(posX, 0, posZ) };
    };

    this.walls = {
      north: createWall('north', w + t * 2, t, 0, -(l / 2 + t / 2), new THREE.Vector3(0, 0, 1)),
      south: createWall('south', w + t * 2, t, 0, l / 2 + t / 2, new THREE.Vector3(0, 0, -1)),
      west: createWall('west', t, l, -(w / 2 + t / 2), 0, new THREE.Vector3(1, 0, 0)),
      east: createWall('east', t, l, w / 2 + t / 2, 0, new THREE.Vector3(-1, 0, 0)),
    };
  }

  updateVisibility(camera, viewMode, cutawayEnabled) {
    if (viewMode === '2d' || !cutawayEnabled) {
      for (const wall of Object.values(this.walls)) {
        wall.fullGroup.visible = true;
        wall.curbGroup.visible = false;
      }
      return;
    }

    // In 3D cutaway mode, hide walls whose inward normal points away from camera
    for (const wall of Object.values(this.walls)) {
      const toCamera = new THREE.Vector3().subVectors(camera.position, wall.pos);
      toCamera.y = 0;
      const dot = toCamera.dot(wall.inwardNormal);
      const showFull = dot > -0.15;
      wall.fullGroup.visible = showFull;
      wall.curbGroup.visible = !showFull;
    }
  }
}
