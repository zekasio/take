import { Quaternion, Vector3 } from 'three';

/** Oriented box collider, built from a Roblox part. */
export interface Collider {
  index: number;
  center: Vector3;
  half: Vector3;
  rotation: Quaternion;
  min: Vector3;
  max: Vector3;
  /** Internal query stamp, avoids duplicate work per frame. */
  stamp: number;
  canCollide: boolean;
}

const CELL_SIZE = 24;

/** Broad phase: hashed uniform grid over world AABBs. */
export class PhysicsWorld {
  readonly colliders: Collider[] = [];
  private readonly grid = new Map<number, number[]>();
  private stamp = 0;

  add(
    center: Vector3,
    half: Vector3,
    rotation: Quaternion,
    canCollide = true,
  ): Collider {
    const collider: Collider = {
      index: this.colliders.length,
      center: center.clone(),
      half: half.clone(),
      rotation: rotation.clone(),
      min: new Vector3(),
      max: new Vector3(),
      stamp: 0,
      canCollide,
    };
    computeAabb(collider);
    this.colliders.push(collider);
    if (canCollide) this.insert(collider);
    return collider;
  }

  private insert(c: Collider): void {
    const x0 = Math.floor(c.min.x / CELL_SIZE);
    const x1 = Math.floor(c.max.x / CELL_SIZE);
    const y0 = Math.floor(c.min.y / CELL_SIZE);
    const y1 = Math.floor(c.max.y / CELL_SIZE);
    const z0 = Math.floor(c.min.z / CELL_SIZE);
    const z1 = Math.floor(c.max.z / CELL_SIZE);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const key = cellKey(x, y, z);
          let bucket = this.grid.get(key);
          if (!bucket) {
            bucket = [];
            this.grid.set(key, bucket);
          }
          bucket.push(c.index);
        }
      }
    }
  }

  /** Collect colliders whose cells touch the given AABB. */
  query(min: Vector3, max: Vector3, out: Collider[]): Collider[] {
    out.length = 0;
    const stamp = ++this.stamp;
    const x0 = Math.floor(min.x / CELL_SIZE);
    const x1 = Math.floor(max.x / CELL_SIZE);
    const y0 = Math.floor(min.y / CELL_SIZE);
    const y1 = Math.floor(max.y / CELL_SIZE);
    const z0 = Math.floor(min.z / CELL_SIZE);
    const z1 = Math.floor(max.z / CELL_SIZE);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const bucket = this.grid.get(cellKey(x, y, z));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const c = this.colliders[bucket[i]!]!;
            if (c.stamp === stamp || !c.canCollide) continue;
            c.stamp = stamp;
            out.push(c);
          }
        }
      }
    }
    return out;
  }
}

function cellKey(x: number, y: number, z: number): number {
  return (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) | 0;
}

export function computeAabb(c: Collider): void {
  const e = c.half;
  const m = c.rotation;
  const x2 = m.x + m.x;
  const y2 = m.y + m.y;
  const z2 = m.z + m.z;
  const xx = m.x * x2;
  const xy = m.x * y2;
  const xz = m.x * z2;
  const yy = m.y * y2;
  const yz = m.y * z2;
  const zz = m.z * z2;
  const wx = m.w * x2;
  const wy = m.w * y2;
  const wz = m.w * z2;
  const ex = Math.abs(1 - (yy + zz)) * e.x + Math.abs(xy - wz) * e.y + Math.abs(xz + wy) * e.z;
  const ey = Math.abs(xy + wz) * e.x + Math.abs(1 - (xx + zz)) * e.y + Math.abs(yz - wx) * e.z;
  const ez = Math.abs(xz - wy) * e.x + Math.abs(yz + wx) * e.y + Math.abs(1 - (xx + yy)) * e.z;
  c.min.set(c.center.x - ex, c.center.y - ey, c.center.z - ez);
  c.max.set(c.center.x + ex, c.center.y + ey, c.center.z + ez);
}

// Scratch vectors: no per-frame allocations.
const AXIS_X = new Vector3();
const AXIS_Y = new Vector3();
const AXIS_Z = new Vector3();
const DELTA = new Vector3();
const AXES: Vector3[] = [AXIS_X, AXIS_Y, AXIS_Z];
const scratchMtv = new Vector3();
const scratchMax = new Vector3();

/**
 * Minimum translation vector between an axis aligned box and an oriented box.
 * Only the six face axes are tested; good enough for Roblox parts.
 * Returns the push direction for box A (outwards from box B).
 */
export function mtvAabbObb(
  aCenter: Vector3,
  aHalf: Vector3,
  bCenter: Vector3,
  bHalf: Vector3,
  bRotation: Quaternion,
  out: Vector3,
): boolean {
  AXIS_X.set(1, 0, 0).applyQuaternion(bRotation);
  AXIS_Y.set(0, 1, 0).applyQuaternion(bRotation);
  AXIS_Z.set(0, 0, 1).applyQuaternion(bRotation);
  DELTA.subVectors(aCenter, bCenter);

  let minOverlap = Infinity;
  let bestAxis: Vector3 | null = null;
  let bestSign = 1;

  // A's axes (world aligned).
  for (let i = 0; i < 3; i++) {
    const axis = AXES[i]!;
    const ra = axis.x * aHalf.x + axis.y * aHalf.y + axis.z * aHalf.z;
    const rb =
      Math.abs(axis.dot(AXIS_X)) * bHalf.x +
      Math.abs(axis.dot(AXIS_Y)) * bHalf.y +
      Math.abs(axis.dot(AXIS_Z)) * bHalf.z;
    const dist = axis.dot(DELTA);
    const overlap = ra + rb - Math.abs(dist);
    if (overlap <= 0) return false;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestAxis = axis;
      bestSign = dist >= 0 ? 1 : -1;
    }
  }
  // B's axes. A is world aligned, so its projection is the dot product sum.
  for (let i = 0; i < 3; i++) {
    const axis = AXES[i]!;
    const ra =
      Math.abs(axis.dot(AXIS_X)) * aHalf.x +
      Math.abs(axis.dot(AXIS_Y)) * aHalf.y +
      Math.abs(axis.dot(AXIS_Z)) * aHalf.z;
    const rb = i === 0 ? bHalf.x : i === 1 ? bHalf.y : bHalf.z;
    const dist = axis.dot(DELTA);
    const overlap = ra + rb - Math.abs(dist);
    if (overlap <= 0) return false;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestAxis = axis;
      bestSign = dist >= 0 ? 1 : -1;
    }
  }
  if (!bestAxis) return false;
  out.copy(bestAxis).multiplyScalar(minOverlap * bestSign);
  return true;
}

export interface MoveResult {
  grounded: boolean;
  hitWall: boolean;
  hitCeiling: boolean;
}

const queryBuffer: Collider[] = [];
const moveMin = new Vector3();
const moveMax = new Vector3();

/**
 * Move and resolve an axis aligned player box against the world.
 * Velocity is modified when a collision normal opposes it.
 */
export function collideBox(
  world: PhysicsWorld,
  center: Vector3,
  half: Vector3,
  velocity: Vector3,
  stepHeight = 0.7,
): MoveResult {
  const result: MoveResult = { grounded: false, hitWall: false, hitCeiling: false };
  const feetY = center.y - half.y;

  for (let iteration = 0; iteration < 3; iteration++) {
    moveMin.set(center.x - half.x, center.y - half.y, center.z - half.z);
    moveMax.set(center.x + half.x, center.y + half.y, center.z + half.z);
    world.query(moveMin, moveMax, queryBuffer);
    if (queryBuffer.length === 0) break;

    let resolvedAny = false;
    for (let i = 0; i < queryBuffer.length; i++) {
      const c = queryBuffer[i]!;
      // Quick AABB reject.
      if (
        moveMax.x <= c.min.x ||
        moveMin.x >= c.max.x ||
        moveMax.y <= c.min.y ||
        moveMin.y >= c.max.y ||
        moveMax.z <= c.min.z ||
        moveMin.z >= c.max.z
      ) {
        continue;
      }
      if (!mtvAabbObb(center, half, c.center, c.half, c.rotation, scratchMtv)) continue;

      const topDelta = c.max.y - feetY;
      const horizontal =
        Math.abs(scratchMtv.y) < Math.abs(scratchMtv.x) || Math.abs(scratchMtv.y) < Math.abs(scratchMtv.z);

      // Step up on small ledges instead of blocking.
      if (horizontal && topDelta > 0 && topDelta <= stepHeight) {
        center.y += Math.min(topDelta, stepHeight) + 0.001;
        resolvedAny = true;
        result.grounded = true;
        continue;
      }

      scratchMax.copy(scratchMtv);
      center.add(scratchMax);
      resolvedAny = true;
      if (Math.abs(scratchMax.y) >= Math.abs(scratchMax.x) && Math.abs(scratchMax.y) >= Math.abs(scratchMax.z)) {
        if (scratchMax.y > 0) result.grounded = true;
        else result.hitCeiling = true;
        if (velocity.y * scratchMax.y < 0) velocity.y = 0;
      } else {
        result.hitWall = true;
        const dot = velocity.x * scratchMax.x + velocity.z * scratchMax.z;
        if (dot < 0) {
          const len = scratchMax.x * scratchMax.x + scratchMax.z * scratchMax.z;
          if (len > 1e-6) {
            const scale = dot / len;
            velocity.x -= scratchMax.x * scale;
            velocity.z -= scratchMax.z * scale;
          }
        }
      }
    }
    if (!resolvedAny) break;
  }

  // Ground probe just below the box.
  moveMin.set(center.x - half.x, center.y - half.y - 0.12, center.z - half.z);
  moveMax.set(center.x + half.x, center.y - half.y + 0.02, center.z + half.z);
  world.query(moveMin, moveMax, queryBuffer);
  for (let i = 0; i < queryBuffer.length && !result.grounded; i++) {
    const c = queryBuffer[i]!;
    if (
      moveMax.x > c.min.x &&
      moveMin.x < c.max.x &&
      moveMax.z > c.min.z &&
      moveMin.z < c.max.z &&
      feetY <= c.max.y + 0.12 &&
      feetY >= c.min.y
    ) {
      result.grounded = true;
    }
  }

  return result;
}

export function aabbOverlap(
  aMin: Vector3,
  aMax: Vector3,
  bMin: Vector3,
  bMax: Vector3,
): boolean {
  return (
    aMin.x < bMax.x &&
    aMax.x > bMin.x &&
    aMin.y < bMax.y &&
    aMax.y > bMin.y &&
    aMin.z < bMax.z &&
    aMax.z > bMin.z
  );
}
