// 2D Oriented Bounding Box (SAT) collision & opening-zone detection (in cm)

function transformLocalPoly(local, x, z, rotationDeg) {
  const rad = ((rotationDeg || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return local.map((p) => ({
    x: x + p.x * cos + p.z * sin,
    z: z - p.x * sin + p.z * cos,
  }));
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

  return transformLocalPoly(local, item.x, item.z, item.rotation);
}

export function getItemOpeningZoneCorners(item) {
  const canOpen = item.type === 'cabinet' || item.type === 'sofa-bed' || item.type === 'custom';
  const opening = canOpen ? item.openingSize || 0 : 0;
  if (opening <= 0) return null;

  const halfW = item.width / 2;
  const halfD = item.depth / 2;
  const local = [
    { x: -halfW, z: halfD },
    { x: halfW, z: halfD },
    { x: halfW, z: halfD + opening },
    { x: -halfW, z: halfD + opening },
  ];

  return transformLocalPoly(local, item.x, item.z, item.rotation);
}

export function getDoorWorldSweepCorners(door, room) {
  // Returns the 2D floor sweep bounding box (in cm) of an inward door
  const isHorizontal = door.wall === 'north' || door.wall === 'south';
  const wallLen = isHorizontal ? room.width : room.length;
  const dw = Math.min(wallLen - 10, Math.max(40, door.width || 80));
  const offset = Math.max(0, Math.min(wallLen - dw, door.offset || 0));

  const x0 = -wallLen / 2 + offset;
  const x1 = x0 + dw;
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
  let rotDeg = 0;

  if (door.wall === 'north') {
    originZ = -halfL;
    rotDeg = 0;
  } else if (door.wall === 'south') {
    originZ = halfL;
    rotDeg = 180;
  } else if (door.wall === 'west') {
    originX = -halfW;
    rotDeg = 90;
  } else if (door.wall === 'east') {
    originX = halfW;
    rotDeg = -90;
  }

  return transformLocalPoly(local, originX, originZ, rotDeg);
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
  const eps = 1.0; // allow hairline touching (1 cm tolerance)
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

function isPolyOutOfRoom(poly, room) {
  const halfRoomW = room.width / 2;
  const halfRoomL = room.length / 2;
  const eps = 1.0;
  return poly.some(
    (p) =>
      p.x < -halfRoomW - eps ||
      p.x > halfRoomW + eps ||
      p.z < -halfRoomL - eps ||
      p.z > halfRoomL + eps
  );
}

export function detectCollisions(items, room, doors = []) {
  const collidingIds = new Set(); // furniture body colliding with another body, wall, or sitting inside an opening zone
  const blockedZoneItemIds = new Set(); // furniture whose opening zone is blocked by another item or wall
  const collidingDoorIds = new Set(); // inward doors whose opening zone is blocked by any furniture
  const messages = [];

  const bodyPolys = items.map((item) => ({
    item,
    body: getItemWorldCorners(item, false),
    zone: getItemOpeningZoneCorners(item),
  }));

  // 1. Body vs room walls
  for (const { item, body } of bodyPolys) {
    if (isPolyOutOfRoom(body, room)) {
      collidingIds.add(item.id);
      messages.push(`${item.name} חורג מקיר החדר`);
    }
  }

  // 2. Pairwise furniture body-vs-body collisions
  for (let i = 0; i < bodyPolys.length; i++) {
    for (let j = i + 1; j < bodyPolys.length; j++) {
      if (polygonsOverlap(bodyPolys[i].body, bodyPolys[j].body)) {
        collidingIds.add(bodyPolys[i].item.id);
        collidingIds.add(bodyPolys[j].item.id);
        messages.push(`התנגשות: ${bodyPolys[i].item.name} ↔ ${bodyPolys[j].item.name}`);
      }
    }
  }

  // 3. Furniture opening zones (closet, sofa bed, custom) vs walls and other furniture (ALWAYS checked!)
  for (let i = 0; i < bodyPolys.length; i++) {
    const { item, zone } = bodyPolys[i];
    if (!zone) continue;

    if (isPolyOutOfRoom(zone, room)) {
      blockedZoneItemIds.add(item.id);
      messages.push(`אזור פתיחה של ${item.name} נחסם ע״י קיר`);
    }

    for (let j = 0; j < bodyPolys.length; j++) {
      if (i === j) continue;
      if (polygonsOverlap(zone, bodyPolys[j].body)) {
        blockedZoneItemIds.add(item.id);
        collidingIds.add(bodyPolys[j].item.id);
        messages.push(`${bodyPolys[j].item.name} באזור הפתיחה של ${item.name}`);
      }
    }
  }

  // 4. Inward door opening zones vs all furniture (ALWAYS checked!)
  for (const door of doors) {
    if (door.openDir === 'outward') continue;
    const doorZone = getDoorWorldSweepCorners(door, room);
    for (const { item, body } of bodyPolys) {
      if (polygonsOverlap(doorZone, body)) {
        collidingDoorIds.add(door.id);
        collidingIds.add(item.id);
        messages.push(`${item.name} באזור הפתיחה של ${door.name || 'דלת'}`);
      }
    }
  }

  return { collidingIds, blockedZoneItemIds, collidingDoorIds, messages };
}

export function clampItemToRoom(item, room) {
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
