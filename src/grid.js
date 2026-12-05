import * as THREE from 'three';

export class FloorGrid {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'FloorGridGroup';
    this.visible = true;
    this.cellSizeCm = 50;
  }

  rebuild(roomWidthCm, roomLengthCm, cellSizeCm, visible = this.visible) {
    this.cellSizeCm = Math.max(10, Math.min(100, Number(cellSizeCm) || 50));
    this.visible = visible;

    while (this.group.children.length > 0) {
      const child = this.group.children.pop();
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }

    const w = roomWidthCm / 100;
    const l = roomLengthCm / 100;
    const step = this.cellSizeCm / 100;
    const halfW = w / 2;
    const halfL = l / 2;
    const y = 0.006;

    const minorVerts = [];
    const majorVerts = [];

    // Vertical lines (along Z), measured cleanly from left wall (-halfW)
    const countX = Math.floor(roomWidthCm / this.cellSizeCm);
    for (let i = 1; i <= countX; i++) {
      const x = -halfW + i * step;
      if (x >= halfW - 0.001) continue;
      const isMajor = (i * this.cellSizeCm) % 100 === 0;
      const target = isMajor ? majorVerts : minorVerts;
      target.push(x, y, -halfL, x, y, halfL);
    }

    // Horizontal lines (along X), measured cleanly from top/north wall (-halfL)
    const countZ = Math.floor(roomLengthCm / this.cellSizeCm);
    for (let j = 1; j <= countZ; j++) {
      const z = -halfL + j * step;
      if (z >= halfL - 0.001) continue;
      const isMajor = (j * this.cellSizeCm) % 100 === 0;
      const target = isMajor ? majorVerts : minorVerts;
      target.push(-halfW, y, z, halfW, y, z);
    }

    if (minorVerts.length > 0) {
      const minorGeo = new THREE.BufferGeometry();
      minorGeo.setAttribute('position', new THREE.Float32BufferAttribute(minorVerts, 3));
      const minorMat = new THREE.LineBasicMaterial({
        color: 0x3b82f6,
        transparent: true,
        opacity: 0.22,
      });
      this.group.add(new THREE.LineSegments(minorGeo, minorMat));
    }

    if (majorVerts.length > 0) {
      const majorGeo = new THREE.BufferGeometry();
      majorGeo.setAttribute('position', new THREE.Float32BufferAttribute(majorVerts, 3));
      const majorMat = new THREE.LineBasicMaterial({
        color: 0x1d4ed8,
        transparent: true,
        opacity: 0.44,
      });
      this.group.add(new THREE.LineSegments(majorGeo, majorMat));
    }

    this.group.visible = this.visible;
  }

  setVisible(visible) {
    this.visible = visible;
    this.group.visible = visible;
  }
}
