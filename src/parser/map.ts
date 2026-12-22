import { readProp, type CFrameValue, type RbxDocument, type RbxNode } from './model';

export type PartShape = 'box' | 'wedge' | 'cornerWedge' | 'truss' | 'cylinder' | 'sphere';

export interface DecalData {
  texture: string | null;
  color: number;
  transparency: number;
  face: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
}

export interface PartData {
  className: string;
  name: string;
  position: [number, number, number];
  rotation: number[];
  size: [number, number, number];
  color: number;
  transparency: number;
  canCollide: boolean;
  anchored: boolean;
  shape: PartShape;
  material: string;
  decal?: DecalData;
}

export interface LightData {
  kind: 'point' | 'spot';
  position: [number, number, number];
  color: number;
  brightness: number;
  range: number;
  angle: number;
}

export interface SpawnData {
  position: [number, number, number];
  rotation: number[];
}

export interface LightingData {
  ambient: number;
  outdoors: number;
  fogColor: number;
  fogStart: number;
  fogEnd: number;
  brightness: number;
  clockTime: number;
  globalShadows: boolean;
  sky: {
    top: number;
    bottom: number;
    sun: number;
    starCount: number;
  } | null;
}

export interface MapData {
  name: string;
  parts: PartData[];
  lights: LightData[];
  spawns: SpawnData[];
  lighting: LightingData;
  warnings: string[];
  bounds: { min: [number, number, number]; max: [number, number, number] };
  source: string;
}

const PART_CLASSES = new Set([
  'Part',
  'WedgePart',
  'CornerWedgePart',
  'TrussPart',
  'MeshPart',
  'SpawnLocation',
  'UnionOperation',
  'NegateOperation',
]);

const MATERIALS: Record<number, string> = {
  256: 'Plastic',
  272: 'SmoothPlastic',
  512: 'Wood',
  528: 'WoodPlanks',
  784: 'Marble',
  800: 'Slate',
  816: 'Concrete',
  832: 'Granite',
  848: 'Brick',
  864: 'Pebble',
  880: 'Cobblestone',
  896: 'Rock',
  912: 'Sandstone',
  1040: 'CorrodedMetal',
  1056: 'DiamondPlate',
  1072: 'Foil',
  1088: 'Metal',
  1280: 'Grass',
  1296: 'Sand',
  1312: 'Fabric',
  1328: 'Snow',
  1536: 'Ice',
  1552: 'Glacier',
  1792: 'Air',
  2048: 'Water',
};

const FACE_NAMES: Record<number, DecalData['face']> = {
  0: 'right',
  1: 'top',
  2: 'back',
  3: 'left',
  4: 'bottom',
  5: 'front',
};

const PART_TYPES: Record<number, PartShape> = {
  0: 'sphere',
  1: 'box',
  2: 'cylinder',
  3: 'wedge',
  4: 'cornerWedge',
};

export function colorToHex(rgb: unknown, fallback = 0x8a8a8a): number {
  if (typeof rgb === 'number') return clampHex(rgb);
  if (Array.isArray(rgb) && rgb.length >= 3) {
    const [r, g, b] = rgb as number[];
    return (
      (Math.round(clamp01(r) * 255) << 16) |
      (Math.round(clamp01(g) * 255) << 8) |
      Math.round(clamp01(b) * 255)
    );
  }
  return fallback;
}

function clampHex(v: number): number {
  if (!Number.isFinite(v)) return 0x8a8a8a;
  if (v > 0xffffff) {
    const r = Math.min(255, Math.round(v / 255 / 255));
    const g = Math.min(255, Math.round(v / 255) % 256);
    const b = Math.min(255, Math.round(v) % 256);
    return (r << 16) | (g << 8) | b;
  }
  return Math.max(0, Math.round(v)) & 0xffffff;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

const IDENTITY: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function readCFrame(node: RbxNode): CFrameValue {
  const cf = readProp<CFrameValue>(node, 'CFrame');
  if (cf && Array.isArray(cf.position) && Array.isArray(cf.rotation)) {
    return cf;
  }
  const pos = readProp<number[]>(node, 'Position', 'WorldPivot', 'Position');
  if (Array.isArray(pos) && pos.length >= 3) {
    return { position: [pos[0]!, pos[1]!, pos[2]!], rotation: IDENTITY };
  }
  return { position: [0, 0, 0], rotation: IDENTITY };
}

function readVector3(node: RbxNode, names: string[], fallback: [number, number, number]): [number, number, number] {
  const v = readProp<number[]>(node, ...names);
  if (Array.isArray(v) && v.length >= 3) {
    return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
  }
  return fallback;
}

function readMaterial(node: RbxNode): string {
  const raw = readProp<string | number>(node, 'Material');
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number') return MATERIALS[raw] ?? 'Plastic';
  return 'Plastic';
}

function readShape(node: RbxNode): PartShape {
  if (node.className === 'WedgePart') return 'wedge';
  if (node.className === 'CornerWedgePart') return 'cornerWedge';
  if (node.className === 'TrussPart') return 'truss';
  if (node.className === 'MeshPart' || node.className === 'UnionOperation') return 'box';
  const partType = readProp<number>(node, 'PartType', 'shape');
  if (typeof partType === 'number') return PART_TYPES[partType] ?? 'box';
  return 'box';
}

function readDecal(parent: RbxNode): DecalData | undefined {
  let best: DecalData | undefined;
  for (const child of parent.children) {
    if (child.className !== 'Decal' && child.className !== 'Texture') continue;
    const texture = readProp<string>(child, 'Texture', 'TextureContent', 'TextureId');
    const faceRaw = readProp<number | string>(child, 'Face');
    const face =
      typeof faceRaw === 'number'
        ? (FACE_NAMES[faceRaw] ?? 'front')
        : typeof faceRaw === 'string'
          ? ((faceRaw.toLowerCase() as DecalData['face']) ?? 'front')
          : 'front';
    best = {
      texture: typeof texture === 'string' && texture.length > 0 ? texture : null,
      color: colorToHex(readProp(child, 'Color3', 'Color'), 0xffffff),
      transparency: Number(readProp<number>(child, 'Transparency') ?? 0),
      face,
    };
    break;
  }
  return best;
}

function readLights(parent: RbxNode, position: [number, number, number]): LightData[] {
  const out: LightData[] = [];
  for (const child of parent.children) {
    if (child.className !== 'PointLight' && child.className !== 'SpotLight' && child.className !== 'SurfaceLight')
      continue;
    if (readProp<boolean>(child, 'Enabled') === false) continue;
    out.push({
      kind: child.className === 'SpotLight' ? 'spot' : 'point',
      position,
      color: colorToHex(readProp(child, 'Color'), 0xffffff),
      brightness: Math.max(0, Number(readProp<number>(child, 'Brightness') ?? 1)),
      range: Math.max(1, Number(readProp<number>(child, 'Range') ?? 8)),
      angle: Math.max(1, Number(readProp<number>(child, 'Angle') ?? 90)),
    });
  }
  return out;
}

export function defaultLighting(): LightingData {
  return {
    ambient: 0x808080,
    outdoors: 0x808080,
    fogColor: 0xc8d4e6,
    fogStart: 0,
    fogEnd: 100000,
    brightness: 2,
    clockTime: 14,
    globalShadows: false,
    sky: null,
  };
}

export function documentToMap(doc: RbxDocument): MapData {
  const parts: PartData[] = [];
  const lights: LightData[] = [];
  const spawns: SpawnData[] = [];
  const warnings = [...doc.warnings];
  let lighting = defaultLighting();
  const boundsMin: [number, number, number] = [Infinity, Infinity, Infinity];
  const boundsMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const unsupported = new Set<string>();
  let meshFallbacks = 0;

  const updateBounds = (p: PartData): void => {
    const r = p.rotation;
    const hx = p.size[0] / 2;
    const hy = p.size[1] / 2;
    const hz = p.size[2] / 2;
    const ex = Math.abs(r[0]!) * hx + Math.abs(r[1]!) * hy + Math.abs(r[2]!) * hz;
    const ey = Math.abs(r[3]!) * hx + Math.abs(r[4]!) * hy + Math.abs(r[5]!) * hz;
    const ez = Math.abs(r[6]!) * hx + Math.abs(r[7]!) * hy + Math.abs(r[8]!) * hz;
    boundsMin[0] = Math.min(boundsMin[0], p.position[0] - ex);
    boundsMin[1] = Math.min(boundsMin[1], p.position[1] - ey);
    boundsMin[2] = Math.min(boundsMin[2], p.position[2] - ez);
    boundsMax[0] = Math.max(boundsMax[0], p.position[0] + ex);
    boundsMax[1] = Math.max(boundsMax[1], p.position[1] + ey);
    boundsMax[2] = Math.max(boundsMax[2], p.position[2] + ez);
  };

  const visit = (node: RbxNode): void => {
    if (node.className === 'Lighting') {
      const ambient = readProp(node, 'Ambient', 'OutdoorAmbient');
      lighting = {
        ...lighting,
        ambient: colorToHex(ambient ?? [0.5, 0.5, 0.5]),
        outdoors: colorToHex(readProp(node, 'OutdoorAmbient') ?? [0.5, 0.5, 0.5]),
        fogColor: colorToHex(readProp(node, 'FogColor') ?? [0.78, 0.83, 0.9]),
        fogStart: Number(readProp(node, 'FogStart') ?? 0),
        fogEnd: Number(readProp(node, 'FogEnd') ?? 100000),
        brightness: Number(readProp(node, 'Brightness') ?? 2),
        clockTime: Number(readProp(node, 'ClockTime') ?? 14),
        globalShadows: Boolean(readProp<boolean>(node, 'GlobalShadows') ?? false),
      };
      const sky = node.children.find((c) => c.className === 'Sky');
      if (sky) {
        lighting.sky = {
          top: colorToHex(readProp(sky, 'SkyboxUp', 'CelestialBodiesShown') ?? [0.35, 0.55, 0.9]),
          bottom: colorToHex(readProp(sky, 'SkyboxDn') ?? [0.75, 0.85, 0.95]),
          sun: colorToHex(readProp(sky, 'SunAngularSize') ?? [1, 0.95, 0.85]),
          starCount: Number(readProp(sky, 'StarCount') ?? 0),
        };
      }
    }

    if (PART_CLASSES.has(node.className)) {
      const cf = readCFrame(node);
      const isSpawn = node.className === 'SpawnLocation';
      const size = readVector3(node, ['size', 'Size'], isSpawn ? [6, 1, 6] : [4, 1, 2]);
      size[0] = Math.max(0.05, Math.abs(size[0]));
      size[1] = Math.max(0.05, Math.abs(size[1]));
      size[2] = Math.max(0.05, Math.abs(size[2]));
      const part: PartData = {
        className: node.className,
        name: node.name,
        position: cf.position,
        rotation: cf.rotation.length === 9 ? cf.rotation : IDENTITY,
        size,
        color: colorToHex(readProp(node, 'Color3uint8', 'Color3', 'Color', 'BrickColor'), 0x8a8a8a),
        transparency: Math.min(1, Math.max(0, Number(readProp<number>(node, 'Transparency') ?? 0))),
        canCollide: Boolean(readProp<boolean>(node, 'CanCollide') ?? true),
        anchored: Boolean(readProp<boolean>(node, 'Anchored') ?? true),
        shape: readShape(node),
        material: readMaterial(node),
        decal: readDecal(node),
      };
      if (node.className === 'MeshPart' || node.className === 'UnionOperation') {
        const meshId = readProp<string>(node, 'MeshId', 'MeshID');
        if (meshId) meshFallbacks++;
      }
      parts.push(part);
      updateBounds(part);
      lights.push(...readLights(node, cf.position));
      if (isSpawn) spawns.push({ position: cf.position, rotation: part.rotation });
    } else if (
      !SUPPORTED_TREE_CLASSES.has(node.className) &&
      node !== doc.root &&
      !node.className.startsWith('DataModel') &&
      node.className !== 'Unknown'
    ) {
      unsupported.add(node.className);
      for (const child of node.children) visit(child);
      return;
    }

    for (const child of node.children) visit(child);
  };

  for (const child of doc.root.children) visit(child);

  if (meshFallbacks > 0) warnings.push(`${meshFallbacks} MeshPart için box fallback kullanıldı.`);
  if (unsupported.size > 0) {
    warnings.push(`Desteklenmeyen nesneler yok sayıldı: ${[...unsupported].slice(0, 6).join(', ')}`);
  }
  if (parts.length === 0) warnings.push('Haritada render edilecek parça yok, boş sahne gösteriliyor.');
  if (spawns.length === 0) {
    const cx = Number.isFinite(boundsMin[0]) ? (boundsMin[0] + boundsMax[0]) / 2 : 0;
    const cz = Number.isFinite(boundsMin[2]) ? (boundsMin[2] + boundsMax[2]) / 2 : 0;
    const cy = Number.isFinite(boundsMax[1]) ? boundsMax[1] + 6 : 8;
    spawns.push({ position: [cx, cy, cz], rotation: IDENTITY });
    warnings.push('SpawnLocation bulunamadı, haritanın ortası kullanıldı.');
  }

  const bounds =
    Number.isFinite(boundsMin[0]) && Number.isFinite(boundsMax[0])
      ? { min: boundsMin, max: boundsMax }
      : { min: [-50, -5, -50] as [number, number, number], max: [50, 50, 50] as [number, number, number] };

  const uniqueWarnings = [...new Set(warnings)].slice(0, 24);

  return {
    name: doc.source.replace(/\.[^.]+$/, ''),
    parts,
    lights,
    spawns,
    lighting,
    warnings: uniqueWarnings,
    bounds,
    source: doc.source,
  };
}

const SUPPORTED_TREE_CLASSES = new Set([
  'Workspace',
  'Folder',
  'Model',
  'DataModel',
  'Camera',
  'Terrain',
  'ServiceProvider',
  'Lighting',
  'Sky',
  'Players',
  'Teams',
  'SoundService',
  'ReplicatedStorage',
  'ServerStorage',
  'StarterGui',
  'StarterPack',
  'StarterPlayer',
  'Chat',
  'Debris',
  'CollectionService',
  'Script',
  'LocalScript',
  'ModuleScript',
  'Humanoid',
  'Animation',
  'Animator',
  'Attachment',
  'Motor6D',
  'Weld',
  'WeldConstraint',
  'SpawnLocation',
  'Decal',
  'Texture',
  'PointLight',
  'SpotLight',
  'SurfaceLight',
  'ParticleEmitter',
  'SpecialMesh',
  'BlockMesh',
  'CylinderMesh',
  'Smoke',
  'Fire',
  'Sparkles',
  'BillboardGui',
  'SurfaceGui',
  'ScreenGui',
  'TextLabel',
  'Frame',
  'Tool',
  'Accessory',
  'Hat',
]);

export function builtInMap(): MapData {
  const parts: PartData[] = [];
  const add = (
    name: string,
    position: [number, number, number],
    size: [number, number, number],
    color: number,
    shape: PartShape = 'box',
    material = 'Plastic',
  ): PartData => {
    const part: PartData = {
      className: 'Part',
      name,
      position,
      rotation: [...IDENTITY],
      size,
      color,
      transparency: 0,
      canCollide: true,
      anchored: true,
      shape,
      material,
    };
    parts.push(part);
    return part;
  };

  add('Baseplate', [0, -1, 0], [92, 2, 92], 0x6b6e72, 'box', 'Concrete');
  add('SpawnPad', [0, 0.5, 0], [8, 1, 8], 0x4b974b);
  add('Block1', [-8, 1.5, -6], [6, 3, 6], 0xc4281c);
  add('Block2', [8, 2.5, -6], [4, 5, 4], 0xf5cd30);
  add('Block3', [0, 1, -16], [12, 2, 4], 0x0d69ac);
  add('Ramp', [10, 1.5, 8], [8, 5, 8], 0xe29e40, 'wedge');
  add('Cylinder', [-10, 2, 10], [4, 4, 4], 0x04afec, 'cylinder', 'SmoothPlastic');
  add('Truss', [20, 8, 0], [2, 16, 2], 0xa3a2a5, 'truss', 'Metal');
  add('Glass', [0, 3, 16], [10, 6, 1], 0x9ad9ff, 'box', 'Ice');
  parts[parts.length - 1]!.transparency = 0.55;
  parts[parts.length - 1]!.canCollide = false;

  return {
    name: 'Yerleşik Arena',
    parts,
    lights: [{ kind: 'point', position: [0, 10, 0], color: 0xfff0cc, brightness: 1.5, range: 40, angle: 90 }],
    spawns: [{ position: [0, 1.5, 0], rotation: [...IDENTITY] }],
    lighting: defaultLighting(),
    warnings: ['Varsayılan harita yüklenemedi, yerleşik arena kullanılıyor.'],
    bounds: { min: [-46, -2, -46], max: [46, 40, 46] },
    source: 'built-in.rbxlx',
  };
}

export function emptyMap(name = 'Boş Harita'): MapData {
  return {
    name,
    parts: [],
    lights: [],
    spawns: [{ position: [0, 4, 0], rotation: IDENTITY }],
    lighting: defaultLighting(),
    warnings: [],
    bounds: { min: [-50, -5, -50], max: [50, 50, 50] },
    source: name,
  };
}
