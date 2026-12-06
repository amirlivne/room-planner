// 2D Oriented Bounding Box (SAT) collision & room boundary check (in cm)

function getActiveLocalBounds(item) {
  const halfW = item.width / 2;
  const halfD = item.depth / 2;
  let extraFront = 0;

  if (item.isOpen && item.openingSize > 0) {
    if (item.type === 'cabinet' || item.type === 'sofa-bed') {
      extraFront = item.openingSize;
    }
  }

  // Local coordinates: X in [-halfW, halfW], Z in [-halfD, halfD + extraFront]
  return [
    { x: -halfW, z: -halfD },
    { x: halfW, z: -halfD },
    { x: halfW, z: halfD + extraFront },
    { x: -halfW, z: halfD + extraFront },
  ];
}

export function getItemWorldCorners(item, includeOpen = true) {
  const halfW = item.width / 2;
  const halfD = item.depth / 2;
  const canOpen = item.type === 'cabinet' || item.type === 'sofa-bed' || item.type === 'custom';
  const extraFront = includeOpen && item.isOpen && canOpen ? item.openingSize || 0 : 0;

  const local = [
    { x: -halfW, z: -halfD },
    { x: halfW, z: -halfD },
    { x: halfW, z: halfD + extraFront },
    { x: -halfW, z: halfD + extraFront },
  ];

  // Three.js rotation.y = rad rotates (x, z) as:
  // x' = x * cos(r) + z * sin(r)
  // z' = -x * sin(r) + z * cos(r)
  const rad = ((item.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  return local.map((p) => ({
    x: item.x + p.x * cos + p.z * sin,
    z: item.z - p.x * sin + p.z * cos,
  }));
}

function getAxes(poly) {
  const axes = [];
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      axes.push({ x: -dz / len, z: dx / len });
    }
  }
  return axes;
}

function project(poly, axis) {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const val = p.x * axis.x + p.z * axis.z;
    if (val < min) min = val;
    if (val > max) max = val;
  }
  return { min, max };
}

function polygonsOverlap(polyA, polyB) {
  const eps = 0.8; // allow hairline touching (0.8 cm tolerance)
  const axes = [...getAxes(polyA), ...getAxes(polyB)];
  for (const axis of axes) {
    const projA = project(polyA, axis);
    const projB = project(polyB, axis);
    if (projA.max <= projB.min + eps || projB.max <= projA.min + eps) {
      return false;
    }
  }
  return true;
}

export function getDoorWorldSweepCorners(door, room) {
  // Returns the 2D floor sweep bounding box (in cm) of an inward door
  const isHorizontal = door.wall === 'north' || door.wall === 'south';
  const wallLen = isHorizontal ? room.width : room.length;
  const dw = Math.min(wallLen - 10, Math.max(40, door.width || 80));
  const offset = Math.max(0, Math.min(wallLen - dw, door.offset || 0));

  const x0 = -wallLen / 2 + offset;
  const x1 = x0 + dw;
  // In local wall space: interior wall face is at z = 0 (since we compute directly from room interior edge),
  // inward sweep extends from 0 to +dw into the room.
  const local = [
    { x: x0, z: 0 },
    { x: x1, z: 0 },
    { x: x1, z: dw },
    { x: x0, z: dw },
  ];

  const halfW = room.width / 2;
  const halfL = room.length / 2;
  let originX = 0;
  let originZ = 0;
  let rotRad = 0;

  if (door.wall === 'north') {
    originZ = -halfL;
    rotRad = 0;
  } else if (door.wall === 'south') {
    originZ = halfL;
    rotRad = Math.PI;
  } else if (door.wall === 'west') {
    originX = -halfW;
    rotRad = Math.PI / 2;
  } else if (door.wall === 'east') {
    originX = halfW;
    rotRad = -Math.PI / 2;
  }

  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);
  return local.map((p) => ({
    x: originX + p.x * cos + p.z * sin,
    z: originZ - p.x * sin + p.z * cos,
  }));
}

export function detectCollisions(items, room, doors = []) {
  const collidingIds = new Set();
  const collidingDoorIds = new Set();
  const messages = [];
  const halfRoomW = room.width / 2;
  const halfRoomL = room.length / 2;
  const eps = 1.0;

  const polys = items.map((item) => ({
    item,
    poly: getItemWorldCorners(item, true),
  }));

  // Wall boundary checks
  for (const { item, poly } of polys) {
    const outOfBounds = poly.some(
      (p) =>
        p.x < -halfRoomW - eps ||
        p.x > halfRoomW + eps ||
        p.z < -halfRoomL - eps ||
        p.z > halfRoomL + eps
    );
    if (outOfBounds) {
      collidingIds.add(item.id);
      const tag = item.isOpen ? ' (פתוח)' : '';
      messages.push(`${item.name}${tag} מתנגש בקיר`);
    }
  }

  // Pairwise furniture checks
  for (let i = 0; i < polys.length; i++) {
    for (let j = i + 1; j < polys.length; j++) {
      if (polygonsOverlap(polys[i].poly, polys[j].poly)) {
        collidingIds.add(polys[i].item.id);
        collidingIds.add(polys[j].item.id);
        const aTag = polys[i].item.isOpen ? ' (פתוח)' : '';
        const bTag = polys[j].item.isOpen ? ' (פתוח)' : '';
        messages.push(`חפיפה: ${polys[i].item.name}${aTag} ↔ ${polys[j].item.name}${bTag}`);
      }
    }
  }

  // Open inward door vs furniture checks
  for (const door of doors) {
    if (!door.isOpen || door.openDir === 'outward') continue;
    const doorPoly = getDoorWorldSweepCorners(door, room);
    for (const { item, poly } of polys) {
      if (polygonsOverlap(doorPoly, poly)) {
        collidingDoorIds.add(door.id);
        collidingIds.add(item.id);
        const itemTag = item.isOpen ? ' (פתוח)' : '';
        messages.push(`חפיפה: ${door.name || 'דלת'} (פתוחה) ↔ ${item.name}${itemTag}`);
      }
    }
  }

  return { collidingIds, collidingDoorIds, messages };
}

export function clampItemToRoom(item, room) {
  // Clamp using closed footprint so user can still test opening doors against a wall!
  const corners = getItemWorldCorners(item, false);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const c of corners) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.z < minZ) minZ = c.z;
    if (c.z > maxZ) maxZ = c.z;
  }

  const halfW = room.width / 2;
  const halfL = room.length / 2;
  let dx = 0;
  let dz = 0;

  if (minX < -halfW) dx = -halfW - minX;
  else if (maxX > halfW) dx = halfW - maxX;

  if (minZ < -halfL) dz = -halfL - minZ;
  else if (maxZ > halfL) dz = halfL - maxZ;

  return {
    x: Math.round((item.x + dx) * 10) / 10,
    z: Math.round((item.z + dz) * 10) / 10,
  };
}
