import {
  Color,
  DirectionalLight,
  Euler,
  Group,
  AmbientLight,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PointLight,
  Quaternion,
  SpotLight,
  Texture,
  TextureLoader,
  Vector3,
  type Material,
} from 'three';
import type { DecalData, MapData, PartData, PartShape } from '../parser/map';
import { createMaterial, unitGeometry } from './materials';
import { downscaleTexture } from './textures';
import { PhysicsWorld } from './physics';
import type { QualitySettings } from './quality';

export interface MapSceneStats {
  parts: number;
  drawCalls: number;
  triangles: number;
  lights: number;
  colliders: number;
}

export interface InstanceBucket {
  mesh: InstancedMesh;
  center: Vector3;
  radius: number;
}

interface ColliderSpec {
  center: Vector3;
  half: Vector3;
  rotation: Quaternion;
}

export class MapScene {
  readonly group = new Group();
  readonly physics = new PhysicsWorld();
  readonly buckets: InstanceBucket[];
  readonly stats: MapSceneStats;
  readonly spawn: { position: Vector3; yaw: number };
  private readonly textures: Texture[] = [];

  constructor(
    group: Group,
    stats: MapSceneStats,
    spawn: { position: Vector3; yaw: number },
    buckets: InstanceBucket[],
    colliders: ColliderSpec[],
  ) {
    this.group.add(...group.children);
    this.stats = stats;
    this.spawn = spawn;
    this.buckets = buckets;
    for (const c of colliders) this.physics.add(c.center, c.half, c.rotation, true);
  }

  addTexture(texture: Texture): void {
    this.textures.push(texture);
  }

  /** Distance culling per batch: cheap and good enough for huge maps. */
  setViewDistance(_camera: Vector3, _distance: number): void {
    // Render every bucket always: culling was hiding parts of the map (root cause).
    for (const b of this.buckets) b.mesh.visible = true;
  }

  dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof InstancedMesh) {
        // Geometry comes from the shared unit-geometry cache, keep it alive.
        obj.material.dispose();
        obj.dispose();
      } else if (obj instanceof Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
    for (const tex of this.textures) tex.dispose();
    this.group.clear();
  }
}

interface BucketBuilder {
  shape: PartShape;
  material: string;
  /** 0 = opaque, 1 = invisible. */
  transparency: number;
  matrices: Matrix4[];
  colors: Color[];
  center: Vector3;
}

const CHUNK_SIZE = 64;

/** Builds a low draw-call render scene plus its collision world. */
export function buildMapScene(map: MapData, settings: QualitySettings): MapScene {
  const root = new Group();
  const world = new Group();
  world.name = 'map';
  const buckets = new Map<string, BucketBuilder>();
  const colliders: ColliderSpec[] = [];

  const position = new Vector3();
  const half = new Vector3();
  const scale = new Vector3();
  const matrix = new Matrix4();

  for (const part of map.parts) {
    const rot = part.rotation;
    const partMatrix = new Matrix4().set(
      rot[0]!, rot[1]!, rot[2]!, 0,
      rot[3]!, rot[4]!, rot[5]!, 0,
      rot[6]!, rot[7]!, rot[8]!, 0,
      0, 0, 0, 1,
    );
    const quaternion = new Quaternion().setFromRotationMatrix(partMatrix);
    position.set(part.position[0], part.position[1], part.position[2]);
    half.set(part.size[0] / 2, part.size[1] / 2, part.size[2] / 2);
    scale.set(part.size[0], part.size[1], part.size[2]);
    matrix.compose(position, quaternion, scale);

    if (part.canCollide) {
      colliders.push({ center: position.clone(), half: half.clone(), rotation: quaternion.clone() });
    }

    const transparency = Math.round(part.transparency * 10) / 10;
    const chunkX = Math.floor(part.position[0] / CHUNK_SIZE);
    const chunkY = Math.floor(part.position[1] / CHUNK_SIZE);
    const chunkZ = Math.floor(part.position[2] / CHUNK_SIZE);
    const key = `${part.shape}|${part.material}|${transparency.toFixed(1)}|${chunkX},${chunkY},${chunkZ}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        shape: part.shape,
        material: part.material,
        transparency,
        matrices: [],
        colors: [],
        center: new Vector3(),
      };
      buckets.set(key, bucket);
    }
    // Clone: one scratch matrix is reused for every part.
    bucket.matrices.push(matrix.clone());
    bucket.colors.push(new Color(part.color));
    bucket.center.add(position);
  }

  let triangles = 0;
  let drawCalls = 0;
  const instanceBuckets: InstanceBucket[] = [];

  for (const bucket of buckets.values()) {
    const geometry = unitGeometry(bucket.shape);
    const opacity = Math.max(0.05, 1 - bucket.transparency);
    const material = createMaterial(bucket.material, 0xffffff, opacity, settings.simpleMaterials) as Material & {
      needsUpdate: boolean;
    };
    const mesh = new InstancedMesh(geometry, material, bucket.matrices.length);
    mesh.name = `batch-${bucket.shape}`;
    mesh.castShadow = settings.shadows && bucket.transparency <= 0.01;
    mesh.receiveShadow = settings.shadows;
    for (let i = 0; i < bucket.matrices.length; i++) {
      mesh.setMatrixAt(i, bucket.matrices[i]!);
      mesh.setColorAt(i, bucket.colors[i]!);
    }
    if (mesh.instanceMatrix) mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    const avg = bucket.center.clone().divideScalar(Math.max(1, bucket.matrices.length));
    const radius = mesh.boundingSphere ? mesh.boundingSphere.radius : 32;
    world.add(mesh);
    instanceBuckets.push({ mesh, center: avg, radius });
    const tris = geometry.index ? geometry.index.count / 3 : geometry.attributes.position!.count / 3;
    triangles += bucket.matrices.length * tris;
    drawCalls++;
  }

  const textureLoader = new TextureLoader();
  const textures: Texture[] = [];

  for (const part of map.parts) {
    if (!part.decal) continue;
    const mesh = createDecalMesh(part, part.decal, textureLoader, textures);
    world.add(mesh);
    drawCalls++;
  }

  const lightsGroup = new Group();
  const lights = [...map.lights].sort((a, b) => b.brightness - a.brightness).slice(0, settings.maxLights);
  for (const light of lights) {
    const color = new Color(light.color);
    if (light.kind === 'spot') {
      const spot = new SpotLight(
        color,
        light.brightness * 2,
        light.range,
        (light.angle * Math.PI) / 180,
        0.5,
        1.2,
      );
      spot.position.set(light.position[0], light.position[1], light.position[2]);
      lightsGroup.add(spot);
    } else {
      const point = new PointLight(color, light.brightness * 1.5, light.range, 1.5);
      point.position.set(light.position[0], light.position[1], light.position[2]);
      lightsGroup.add(point);
    }
  }

  addLights(map, settings, lightsGroup);
  root.add(world);
  root.add(lightsGroup);

  const spawnPart = map.spawns[0]!;
  const spawnMatrix = new Matrix4().set(
    spawnPart.rotation[0]!, spawnPart.rotation[1]!, spawnPart.rotation[2]!, 0,
    spawnPart.rotation[3]!, spawnPart.rotation[4]!, spawnPart.rotation[5]!, 0,
    spawnPart.rotation[6]!, spawnPart.rotation[7]!, spawnPart.rotation[8]!, 0,
    0, 0, 0, 1,
  );
  const spawnPos = new Vector3(spawnPart.position[0], spawnPart.position[1] + 4, spawnPart.position[2]);
  const spawnQuat = new Quaternion().setFromRotationMatrix(spawnMatrix);
  const eulerY = new Vector3(0, 0, -1).applyQuaternion(spawnQuat);
  const spawnYaw = Math.atan2(-eulerY.x, -eulerY.z);

  const stats: MapSceneStats = {
    parts: map.parts.length,
    drawCalls,
    triangles: Math.round(triangles),
    lights: lights.length,
    colliders: colliders.length,
  };

  const scene = new MapScene(root, stats, { position: spawnPos, yaw: spawnYaw }, instanceBuckets, colliders);
  for (const tex of textures) scene.addTexture(tex);
  return scene;
}

function addLights(map: MapData, settings: QualitySettings, parent: Group): void {
  const skyTop = new Color(map.lighting.sky?.top ?? 0x87b7e8);
  const skyBottom = new Color(map.lighting.sky?.bottom ?? 0xd6e6f5);
  // Roblox Ambient is often near black; lift it so ceilings and indoor areas
  // are not pitch black in the browser renderer.
  // This map sets Ambient to pure black and is full of shadowed interiors, so
  // unshadowed fill light has to come from the renderer side.
  const ambient = new Color(map.lighting.ambient).lerp(new Color(0xffffff), 0.55);
  const brightness = Math.max(1, Math.min(3, map.lighting.brightness ?? 2));

  parent.add(new HemisphereLight(skyTop, skyBottom, 1.0));
  parent.add(new HemisphereLight(ambient, ambient, 0.5));
  parent.add(new AmbientLight(0xffffff, 0.75));

  const t = ((map.lighting.clockTime % 24) / 24) * Math.PI * 2;
  const elevation = Math.sin(t - Math.PI / 2);
  const azimuth = Math.cos(t - Math.PI / 2);
  const sun = new DirectionalLight(0xfff2d0, brightness * 0.6);
  sun.position.set(azimuth * 140, Math.max(30, elevation * 180), 70);
  if (settings.shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
    const span = Math.max(50, Math.min(240, settings.viewDistance * 0.3));
    sun.shadow.camera.left = -span;
    sun.shadow.camera.right = span;
    sun.shadow.camera.top = span;
    sun.shadow.camera.bottom = -span;
    sun.shadow.camera.far = 700;
    sun.shadow.bias = -0.0006;
  }
  parent.add(sun);
}

const DECAL_FACE_OFFSETS: Record<DecalData['face'], { normal: [number, number, number]; rotY: number; rotX: number }> =
  {
    front: { normal: [0, 0, -1], rotY: Math.PI, rotX: 0 },
    back: { normal: [0, 0, 1], rotY: 0, rotX: 0 },
    left: { normal: [-1, 0, 0], rotY: -Math.PI / 2, rotX: 0 },
    right: { normal: [1, 0, 0], rotY: Math.PI / 2, rotX: 0 },
    top: { normal: [0, 1, 0], rotY: 0, rotX: -Math.PI / 2 },
    bottom: { normal: [0, -1, 0], rotY: 0, rotX: Math.PI / 2 },
  };

function createDecalMesh(
  part: PartData,
  decal: DecalData,
  loader: TextureLoader,
  textures: Texture[],
): Mesh {
  const material = new MeshBasicMaterial({
    color: new Color(decal.color),
    transparent: decal.transparency > 0,
    opacity: 1 - decal.transparency,
    depthWrite: decal.transparency <= 0,
  });
  const mesh = new Mesh(new PlaneGeometry(1, 1), material);
  mesh.name = `decal-${part.name}`;

  const face = DECAL_FACE_OFFSETS[decal.face];
  const [nx, ny, nz] = face.normal;
  const eps = 0.012;
  const sx = part.size[0];
  const sy = part.size[1];
  const sz = part.size[2];
  const localPos = new Vector3(
    (nx * sx) / 2 + nx * eps,
    (ny * sy) / 2 + ny * eps,
    (nz * sz) / 2 + nz * eps,
  );
  const localRot = new Quaternion().setFromEuler(new Euler(face.rotX, face.rotY, 0, 'XYZ'));

  const faceScale = new Vector3(
    decal.face === 'left' || decal.face === 'right' ? sz : sx,
    decal.face === 'top' || decal.face === 'bottom' ? sz : sy,
    1,
  );

  const partMatrix = new Matrix4().set(
    part.rotation[0]!, part.rotation[1]!, part.rotation[2]!, part.position[0],
    part.rotation[3]!, part.rotation[4]!, part.rotation[5]!, part.position[1],
    part.rotation[6]!, part.rotation[7]!, part.rotation[8]!, part.position[2],
    0, 0, 0, 1,
  );
  const localMatrix = new Matrix4().compose(localPos, localRot, faceScale);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(partMatrix).multiply(localMatrix);

  const url = resolveTextureUrl(decal.texture);
  if (url) {
    loader.load(
      url,
      (texture) => {
        const scaled = downscaleTexture(texture, 1024);
        scaled.colorSpace = 'srgb';
        material.map = scaled;
        material.color.set(0xffffff);
        material.needsUpdate = true;
        textures.push(scaled);
      },
      undefined,
      () => {
        /* CORS blocked or missing asset: the flat tint stays. */
      },
    );
  }
  return mesh;
}

/** Route rbxassetid and Roblox URLs through the proxy. */
function resolveTextureUrl(texture: string | null): string | null {
  if (!texture) return null;
  if (texture.startsWith('data:')) return texture;
  const m = texture.match(/rbxassetid:\/\/(\d+)/i);
  if (m) return `/api/roblox-asset?id=${m[1]}`;
  if (/^https?:\/\//i.test(texture)) {
    const idMatch = texture.match(/[?&]id=(\d+)/i);
    if (idMatch) return `/api/roblox-asset?id=${idMatch[1]}`;
    return texture;
  }
  if (/^\d+$/.test(texture.trim())) return `/api/roblox-asset?id=${texture.trim()}`;
  return null;
}
