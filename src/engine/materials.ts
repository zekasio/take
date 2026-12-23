import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  CylinderGeometry,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
  type Material,
} from 'three';
import type { PartShape } from '../parser/map';

export interface MaterialParams {
  roughness: number;
  metalness: number;
}

const MATERIAL_PARAMS: Record<string, MaterialParams> = {
  Plastic: { roughness: 0.55, metalness: 0 },
  SmoothPlastic: { roughness: 0.22, metalness: 0 },
  Wood: { roughness: 0.9, metalness: 0 },
  WoodPlanks: { roughness: 0.85, metalness: 0 },
  Marble: { roughness: 0.35, metalness: 0 },
  Slate: { roughness: 0.75, metalness: 0 },
  Concrete: { roughness: 0.95, metalness: 0 },
  Granite: { roughness: 0.8, metalness: 0 },
  Brick: { roughness: 0.9, metalness: 0 },
  Pebble: { roughness: 0.95, metalness: 0 },
  Cobblestone: { roughness: 0.95, metalness: 0 },
  Rock: { roughness: 0.9, metalness: 0 },
  Sandstone: { roughness: 0.95, metalness: 0 },
  CorrodedMetal: { roughness: 0.7, metalness: 0.8 },
  DiamondPlate: { roughness: 0.35, metalness: 0.85 },
  Foil: { roughness: 0.2, metalness: 1 },
  Metal: { roughness: 0.35, metalness: 0.9 },
  Grass: { roughness: 1, metalness: 0 },
  Sand: { roughness: 1, metalness: 0 },
  Fabric: { roughness: 1, metalness: 0 },
  Snow: { roughness: 0.6, metalness: 0 },
  Ice: { roughness: 0.1, metalness: 0.1 },
  Glacier: { roughness: 0.2, metalness: 0 },
  Water: { roughness: 0.05, metalness: 0.2 },
  Neon: { roughness: 0.05, metalness: 0 },
};

export function materialParams(name: string): MaterialParams {
  return MATERIAL_PARAMS[name] ?? MATERIAL_PARAMS.Plastic!;
}

export function createMaterial(
  name: string,
  color: number,
  opacity: number,
  simple: boolean,
  emissive = 0,
): Material {
  const params = materialParams(name);
  const base = {
    color: new Color(color),
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 1,
    side: DoubleSide,
  };
  if (simple) {
    return new MeshLambertMaterial({
      ...base,
      emissive: new Color(emissive),
    });
  }
  return new MeshStandardMaterial({
    ...base,
    roughness: params.roughness,
    // There is no environment map, so a high metalness turns metal parts into
    // black slabs. Keep them close to diffuse so the map stays lit.
    metalness: Math.min(params.metalness, 0.25),
    emissive: new Color(emissive),
    emissiveIntensity: emissive ? 0.8 : 0,
  });
}

const geometryCache = new Map<PartShape, BufferGeometry>();

export function unitGeometry(shape: PartShape): BufferGeometry {
  const cached = geometryCache.get(shape);
  if (cached) return cached;
  let geometry: BufferGeometry;
  switch (shape) {
    case 'sphere':
      geometry = new SphereGeometry(0.5, 16, 12);
      break;
    case 'cylinder': {
      const g = new CylinderGeometry(0.5, 0.5, 1, 16, 1, false);
      g.rotateZ(Math.PI / 2); // Roblox cylinders run along X.
      geometry = g;
      break;
    }
    case 'wedge':
      geometry = wedgeGeometry(false);
      break;
    case 'cornerWedge':
      geometry = wedgeGeometry(true);
      break;
    case 'truss':
      geometry = trussGeometry();
      break;
    default:
      geometry = new BoxGeometry(1, 1, 1);
      break;
  }
  geometryCache.set(shape, geometry);
  return geometry;
}

function wedgeGeometry(corner: boolean): BufferGeometry {
  const positions: number[] = [];
  const tri = (a: number[], b: number[], c: number[]): void => {
    positions.push(...a, ...b, ...c);
  };
  const b0 = [-0.5, -0.5, -0.5];
  const b1 = [0.5, -0.5, -0.5];
  const b2 = [0.5, -0.5, 0.5];
  const b3 = [-0.5, -0.5, 0.5];
  // Bottom.
  tri(b0, b2, b1);
  tri(b0, b3, b2);
  // Back wall.
  tri(b0, b1, [0.5, 0.5, -0.5]);
  tri(b0, [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]);
  // Slope.
  tri([-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], b2);
  tri([-0.5, 0.5, -0.5], b2, b3);
  if (corner) {
    // Corner wedge: side face at x = -0.5.
    tri(b0, [-0.5, 0.5, -0.5], b3);
  } else {
    // Side triangles.
    tri(b0, [-0.5, 0.5, -0.5], b3);
    tri(b1, b2, [0.5, 0.5, -0.5]);
  }
  const g = new BufferGeometry();
  return finalize(g, positions);
}

function trussGeometry(): BufferGeometry {
  // Four corner posts, merged into one geometry.
  const positions: number[] = [];
  const addBox = (sx: number, sy: number, sz: number, ox: number, oy: number, oz: number): void => {
    const half = [sx / 2, sy / 2, sz / 2];
    const corners = [
      [-1, -1, -1],
      [1, -1, -1],
      [1, 1, -1],
      [-1, 1, -1],
      [-1, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [-1, 1, 1],
    ].map(([x, y, z]) => [x! * half[0]! + ox, y! * half[1]! + oy, z! * half[2]! + oz]);
    const faces = [
      [0, 1, 2, 3],
      [5, 4, 7, 6],
      [4, 0, 3, 7],
      [1, 5, 6, 2],
      [3, 2, 6, 7],
      [4, 5, 1, 0],
    ];
    for (const f of faces) {
      const [a, b, c, d] = f.map((i) => corners[i]!);
      positions.push(...a!, ...b!, ...c!, ...a!, ...c!, ...d!);
    }
  };
  const t = 0.12;
  addBox(t, 1, t, -0.5 + t / 2, 0, -0.5 + t / 2);
  addBox(t, 1, t, 0.5 - t / 2, 0, -0.5 + t / 2);
  addBox(t, 1, t, -0.5 + t / 2, 0, 0.5 - t / 2);
  addBox(t, 1, t, 0.5 - t / 2, 0, 0.5 - t / 2);
  addBox(1, t, t, 0, 0.5 - t / 2, -0.5 + t / 2);
  addBox(1, t, t, 0, -0.5 + t / 2, -0.5 + t / 2);
  addBox(1, t, t, 0, 0.5 - t / 2, 0.5 - t / 2);
  addBox(1, t, t, 0, -0.5 + t / 2, 0.5 - t / 2);
  const g = new BufferGeometry();
  return finalize(g, positions);
}

function finalize(g: BufferGeometry, positions: number[]): BufferGeometry {
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Scratch objects used by the scene builder. */
export const scratchPosition = new Vector3();
export const scratchQuaternion = new Quaternion();
export const scratchScale = new Vector3();
