import {
  BufferAttribute,
  BufferGeometry,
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
import { parseRbxMesh } from '../avatar/rbx-mesh';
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

    // Fully invisible parts are triggers, hitboxes and barriers. Drawing them
    // as 5% opaque ghost boxes was the "invisible walls all over the map" bug.
    if (part.transparency >= 0.99) continue;

    const transparency = Math.round(part.transparency * 10) / 10;
    // A SpecialMesh cylinder on a plain Part is a cylinder, not a box.
    const shape: PartShape = part.mesh?.kind === 'cylinder' ? 'cylinder' : part.shape;
    const chunkX = Math.floor(part.position[0] / CHUNK_SIZE);
    const chunkY = Math.floor(part.position[1] / CHUNK_SIZE);
    const chunkZ = Math.floor(part.position[2] / CHUNK_SIZE);
    const key = `${shape}|${part.material}|${transparency.toFixed(1)}|${chunkX},${chunkY},${chunkZ}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        shape,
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
    const material = createMaterial(
      bucket.material,
      0xffffff,
      opacity,
      settings.simpleMaterials,
      // An instanced bucket has one emissive for many instance colours, so a
      // white glow would wash every neon part white. Keep the diffuse colour.
      0,
    ) as Material & { needsUpdate: boolean };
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

  // Every face decal is drawn, but each one is a draw call and a texture
  // download. Cap the work so a 1700 decal map still runs on a phone.
  const decalBudget = settings.simpleMaterials ? 350 : 900;
  const textureBudget = { left: settings.simpleMaterials ? 60 : 150 };
  let decalsDrawn = 0;
  for (const part of map.parts) {
    for (const decal of part.decals ?? []) {
      if (decalsDrawn >= decalBudget) break;
      decalsDrawn++;
      const mesh = createDecalMesh(part, decal, textureLoader, textures, textureBudget);
      world.add(mesh);
      drawCalls++;
    }
    if (decalsDrawn >= decalBudget) break;
    const face = part.surface ? createSurfaceMesh(part, part.surface, textureLoader, textures) : null;
    if (face) {
      world.add(face);
      drawCalls++;
    }
  }

  // Real Roblox meshes (MeshPart and SpecialMesh with a MeshId). Kept to a
  // budget so a huge map cannot start hundreds of downloads at once.
  const meshBudget = Math.min(160, settings.simpleMaterials ? 60 : 160);
  let meshRequests = 0;
  for (const part of map.parts) {
    const md = part.mesh;
    if (!md || !md.meshId) continue;
    if (md.kind !== 'meshpart' && md.kind !== 'special') continue;
    if (part.transparency >= 0.99) continue;
    if (meshRequests >= meshBudget) break;
    meshRequests++;
    void loadPartMesh(part, world, textures, loaderFor(), settings);
  }

  function loaderFor(): TextureLoader {
    return textureLoader;
  }

  const lightsGroup = new Group();
  const lights = [...map.lights].sort((a, b) => b.brightness - a.brightness).slice(0, settings.maxLights);
  for (const light of lights) {
    const color = new Color(light.color);
    if (light.kind === 'spot' || light.kind === 'surface') {
      // Three.js SpotLight.angle is a half angle in radians, while Roblox
      // stores the full cone angle in degrees.
      const spot = new SpotLight(
        color,
        light.brightness * 2,
        light.range,
        Math.min(Math.PI / 2, Math.max(0.05, ((light.angle * Math.PI) / 180) / 2)),
        0.5,
        1.2,
      );
      spot.position.set(light.position[0], light.position[1], light.position[2]);
      const dir = faceDirection(light.face);
      spot.target.position.set(
        light.position[0] + dir.x,
        light.position[1] + dir.y,
        light.position[2] + dir.z,
      );
      // Every spot used to look at the world origin, so all 37 beams missed.
      lightsGroup.add(spot, spot.target);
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
  const spawnSource = map.parts.find(
    (p) => p.className === 'SpawnLocation' && p.position[1] === spawnPart.position[1],
  );
  const spawnMatrix = new Matrix4().set(
    spawnPart.rotation[0]!, spawnPart.rotation[1]!, spawnPart.rotation[2]!, 0,
    spawnPart.rotation[3]!, spawnPart.rotation[4]!, spawnPart.rotation[5]!, 0,
    spawnPart.rotation[6]!, spawnPart.rotation[7]!, spawnPart.rotation[8]!, 0,
    0, 0, 0, 1,
  );
  // Stand on top of the spawn pad instead of a fixed +4 that dropped the
  // player under the floor when the pad was thick or thin.
  const spawnTop = spawnSource ? spawnSource.size[1] / 2 : 0.5;
  const spawnPos = new Vector3(spawnPart.position[0], spawnPart.position[1] + spawnTop + 3.8, spawnPart.position[2]);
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

const FACE_DIRS: Record<number, [number, number, number]> = {
  0: [1, 0, 0],
  1: [0, 1, 0],
  2: [0, 0, 1],
  3: [-1, 0, 0],
  4: [0, -1, 0],
  5: [0, 0, -1],
};

function faceDirection(face: number | undefined): { x: number; y: number; z: number } {
  const d = FACE_DIRS[face ?? 5] ?? FACE_DIRS[5]!;
  return { x: d[0], y: d[1], z: d[2] };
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
  budget: { left: number },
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
  if (url && budget.left > 0) {
    budget.left--;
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

/** Loads a real mesh through the asset proxy and adds it to the world. */
async function loadPartMesh(
  part: PartData,
  parent: Group,
  textures: Texture[],
  loader: TextureLoader,
  settings: QualitySettings,
): Promise<void> {
  const md = part.mesh!;
  const idMatch = md.meshId!.match(/(\d+)/);
  if (!idMatch) return;
  try {
    const res = await fetch(`/api/roblox-asset?id=${idMatch[1]}`);
    if (!res.ok) return;
    const data = parseRbxMesh(await res.arrayBuffer());
    if (!data) return;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(data.normals, 3));
    geometry.setAttribute('uv', new BufferAttribute(data.uvs, 2));
    geometry.setIndex(new BufferAttribute(data.indices, 1));
    const material = createMaterial(
      part.material,
      0xffffff,
      1 - part.transparency,
      settings.simpleMaterials,
      part.material === 'Neon' ? part.color : 0,
    ) as Material & { color: Color; map: Texture | null; needsUpdate: boolean };
    material.color.set(part.color);
    const mesh = new Mesh(geometry, material as unknown as Material);
    mesh.name = `mesh-${part.name}`;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    const span = box ? new Vector3().subVectors(box.max, box.min) : new Vector3(1, 1, 1);
    const center = box ? box.getCenter(new Vector3()) : new Vector3();
    // Roblox fits a MeshPart's mesh into its Size (a resized MeshPart is
    // stretched). Using the raw vertex scale left 200 stud meshes enclosing
    // the camera and covering the screen.
    const scale =
      md.kind === 'meshpart'
        ? new Vector3(
            part.size[0] / (span.x || part.size[0]),
            part.size[1] / (span.y || part.size[1]),
            part.size[2] / (span.z || part.size[2]),
          )
        : new Vector3(md.scale[0] || 1, md.scale[1] || 1, md.scale[2] || 1);
    const offset = md.kind === 'meshpart' ? center : new Vector3();
    const partMatrix = new Matrix4().set(
      part.rotation[0]!, part.rotation[1]!, part.rotation[2]!, part.position[0],
      part.rotation[3]!, part.rotation[4]!, part.rotation[5]!, part.position[1],
      part.rotation[6]!, part.rotation[7]!, part.rotation[8]!, part.position[2],
      0, 0, 0, 1,
    );
    mesh.matrixAutoUpdate = false;
    mesh.matrix
      .copy(partMatrix)
      .multiply(new Matrix4().makeTranslation(-offset.x, -offset.y, -offset.z))
      .multiply(new Matrix4().makeScale(scale.x, scale.y, scale.z));
    parent.add(mesh);
    if (md.textureId) {
      const texMatch = md.textureId.match(/(\d+)/);
      if (texMatch) {
        loader.load(
          `/api/roblox-asset?id=${texMatch[1]}`,
          (texture) => {
            const scaled = downscaleTexture(texture, 1024);
            scaled.colorSpace = 'srgb';
            material.map = scaled;
            material.color.set(0xffffff);
            material.needsUpdate = true;
            textures.push(scaled);
          },
          undefined,
          () => undefined,
        );
      }
    }
  } catch {
    /* The instanced box stays as the fallback. */
  }
}

/** SurfaceGui text/image painted on a part face. */
function createSurfaceMesh(
  part: PartData,
  surface: NonNullable<PartData['surface']>,
  loader: TextureLoader,
  textures: Texture[],
): Mesh | null {
  const material = new MeshBasicMaterial({
    color: new Color(surface.color),
    transparent: true,
    opacity: 1,
    depthWrite: false,
    side: 2,
  });
  const mesh = new Mesh(new PlaneGeometry(1, 1), material);
  mesh.name = `surface-${part.name}`;
  const face = DECAL_FACE_OFFSETS[surface.face];
  const [nx, ny, nz] = face.normal;
  const eps = 0.02;
  const localPos = new Vector3(
    (nx * part.size[0]) / 2 + nx * eps,
    (ny * part.size[1]) / 2 + ny * eps,
    (nz * part.size[2]) / 2 + nz * eps,
  );
  const localRot = new Quaternion().setFromEuler(new Euler(face.rotX, face.rotY, 0, 'XYZ'));
  const side = surface.face === 'left' || surface.face === 'right' ? part.size[2] : part.size[0];
  const faceScale = new Vector3(side, part.size[1], 1);
  const partMatrix = new Matrix4().set(
    part.rotation[0]!, part.rotation[1]!, part.rotation[2]!, part.position[0],
    part.rotation[3]!, part.rotation[4]!, part.rotation[5]!, part.position[1],
    part.rotation[6]!, part.rotation[7]!, part.rotation[8]!, part.position[2],
    0, 0, 0, 1,
  );
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(partMatrix).multiply(new Matrix4().compose(localPos, localRot, faceScale));
  if (surface.image) {
    const url = resolveTextureUrl(surface.image);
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
        () => undefined,
      );
    }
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
