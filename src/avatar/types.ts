export type BodyPart = 'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';

export type AccessoryKind = 'hat' | 'hair' | 'back' | 'shoulder' | 'neck' | 'face';

export type AccessoryShape = 'box' | 'sphere' | 'cylinder';

export interface AccessoryConfig {
  id: string;
  kind: AccessoryKind;
  name: string;
  shape: AccessoryShape;
  color: string;
  size: [number, number, number];
  /** Local offset from the weld anchor, in studs. */
  offset: [number, number, number];
  /** Rotation in degrees. */
  rotation: [number, number, number];
  /** Optional imported model (.glb / .obj) as a data URL or http URL. */
  modelUrl?: string;
  modelType?: 'glb' | 'obj';
  /** Optional 2D image (a Roblox thumbnail) drawn as a billboard. */
  imageUrl?: string;
  /** Roblox mesh asset id of the real 3D item. */
  meshId?: string;
  /** Roblox texture asset id that goes on the mesh. */
  textureId?: string;
  /** Roblox Handle CFrame (9 rotation + 3 position floats). */
  handleCFrame?: number[];
  /** Roblox Handle color (RGB 0-255). */
  handleColor?: number[];
  /** Roblox SpecialMesh scale. */
  meshScale?: number[];
  attachmentCFrame?: number[];
}

export interface AvatarScales {
  height: number;
  width: number;
  depth: number;
  head: number;
  proportion: number;
  bodyType: number;
}

export type RigType = 'R6' | 'R15';

export interface AvatarConfig {
  version: 1;
  name: string;
  rig: RigType;
  scale: number;
  scales?: AvatarScales;
  bodyColors: Record<BodyPart, string>;
  faceUrl: string | null;
  shirtUrl: string | null;
  pantsUrl: string | null;
  accessories: AccessoryConfig[];
  animations: boolean;
}

export const BODY_PARTS: BodyPart[] = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];

export const DEFAULT_AVATAR: AvatarConfig = {
  version: 1,
  name: 'Player',
  rig: 'R6',
  scale: 1,
  scales: { height: 1, width: 1, depth: 1, head: 1, proportion: 0, bodyType: 0 },
  bodyColors: {
    head: '#f5cd30',
    torso: '#0d69ac',
    leftArm: '#f5cd30',
    rightArm: '#f5cd30',
    leftLeg: '#4b974b',
    rightLeg: '#4b974b',
  },
  faceUrl: null,
  shirtUrl: null,
  pantsUrl: null,
  accessories: [
    {
      id: 'starter-cap',
      kind: 'hat',
      name: 'Kasket',
      shape: 'box',
      color: '#c4281c',
      size: [1.3, 0.35, 1.3],
      offset: [0, 0.75, 0],
      rotation: [0, 0, 0],
    },
  ],
  animations: true,
};

export const CLASSIC_COLORS: Array<{ name: string; hex: string }> = [
  { name: 'Bright yellow', hex: '#f5cd30' },
  { name: 'Bright blue', hex: '#0d69ac' },
  { name: 'Bright red', hex: '#c4281c' },
  { name: 'Bright green', hex: '#4b974b' },
  { name: 'Bright orange', hex: '#e29e40' },
  { name: 'Bright violet', hex: '#6b327c' },
  { name: 'Cyan', hex: '#04afec' },
  { name: 'Pink', hex: '#e8bac8' },
  { name: 'White', hex: '#f8f8f8' },
  { name: 'Institutional white', hex: '#f0f0f0' },
  { name: 'Medium stone grey', hex: '#a3a2a5' },
  { name: 'Dark stone grey', hex: '#635f62' },
  { name: 'Really black', hex: '#111111' },
  { name: 'Reddish brown', hex: '#694028' },
  { name: 'Nougat', hex: '#d3a17a' },
  { name: 'Pastel yellow', hex: '#fde965' },
  { name: 'Lime green', hex: '#a4bd47' },
  { name: 'Sand blue', hex: '#74869c' },
  { name: 'Teal', hex: '#008f9c' },
  { name: 'Magenta', hex: '#aa00aa' },
];

export function cloneAvatar(config: AvatarConfig): AvatarConfig {
  return JSON.parse(JSON.stringify(config)) as AvatarConfig;
}

function clampScale(value: unknown, fallback: number, min = 0.5, max = 1.5): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function sanitizeAvatar(input: unknown): AvatarConfig {
  const base = cloneAvatar(DEFAULT_AVATAR);
  if (!input || typeof input !== 'object') return base;
  const raw = input as Partial<AvatarConfig>;
  if (typeof raw.name === 'string') base.name = raw.name.slice(0, 20);
  if (raw.rig === 'R15' || raw.rig === 'R6') base.rig = raw.rig;
  if (typeof raw.scale === 'number') base.scale = Math.min(2, Math.max(0.5, raw.scale));
  if (raw.scales && typeof raw.scales === 'object') {
    const s = raw.scales as Partial<AvatarScales>;
    base.scales = {
      height: clampScale(s.height, 1),
      width: clampScale(s.width, 1),
      depth: clampScale(s.depth, 1),
      head: clampScale(s.head, 1),
      proportion: clampScale(s.proportion ?? 0, 0, 0, 1),
      bodyType: clampScale(s.bodyType ?? 0, 0, 0, 1),
    };
  }
  if (raw.bodyColors && typeof raw.bodyColors === 'object') {
    for (const part of BODY_PARTS) {
      const color = (raw.bodyColors as Record<string, unknown>)[part];
      if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)) base.bodyColors[part] = color;
    }
  }
  base.faceUrl = typeof raw.faceUrl === 'string' ? raw.faceUrl : null;
  base.shirtUrl = typeof raw.shirtUrl === 'string' ? raw.shirtUrl : null;
  base.pantsUrl = typeof raw.pantsUrl === 'string' ? raw.pantsUrl : null;
  base.animations = raw.animations !== false;
  if (Array.isArray(raw.accessories)) {
    base.accessories = raw.accessories
      .filter((a) => a && typeof a === 'object')
      .slice(0, 12)
      .map((a, i) => sanitizeAccessory(a, i));
  }
  return base;
}

function sanitizeAccessory(input: AccessoryConfig, index: number): AccessoryConfig {
  const kinds: AccessoryKind[] = ['hat', 'hair', 'back', 'shoulder', 'neck', 'face'];
  const shapes: AccessoryShape[] = ['box', 'sphere', 'cylinder'];
  const vec = (v: unknown, fallback: [number, number, number]): [number, number, number] => {
    if (Array.isArray(v) && v.length >= 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      return [v[0] as number, v[1] as number, v[2] as number];
    }
    return fallback;
  };
  return {
    id: typeof input.id === 'string' ? input.id.slice(0, 40) : `acc-${index}-${Date.now()}`,
    kind: kinds.includes(input.kind) ? input.kind : 'hat',
    name: typeof input.name === 'string' ? input.name.slice(0, 30) : 'Aksesuar',
    shape: shapes.includes(input.shape) ? input.shape : 'box',
    color: typeof input.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : '#a3a2a5',
    size: vec(input.size, [1, 0.5, 1]).map((n) => Math.min(12, Math.max(0.1, n))) as [number, number, number],
    offset: vec(input.offset, [0, 0.8, 0]),
    rotation: vec(input.rotation, [0, 0, 0]),
    modelUrl: typeof input.modelUrl === 'string' ? input.modelUrl : undefined,
    modelType: input.modelType === 'obj' ? 'obj' : input.modelType === 'glb' ? 'glb' : undefined,
    imageUrl: typeof input.imageUrl === 'string' ? input.imageUrl : undefined,
    meshId: typeof input.meshId === 'string' ? input.meshId : undefined,
    textureId: typeof input.textureId === 'string' ? input.textureId : undefined,
    handleCFrame: Array.isArray(input.handleCFrame) ? input.handleCFrame.filter((n) => typeof n === 'number') : undefined,
    handleColor: Array.isArray(input.handleColor) ? input.handleColor.filter((n) => typeof n === 'number') : undefined,
    meshScale: Array.isArray(input.meshScale) ? input.meshScale.filter((n) => typeof n === 'number') : undefined,
  attachmentCFrame: Array.isArray(input.attachmentCFrame) ? input.attachmentCFrame.filter((n) => typeof n === 'number') : undefined,
  };
}

export function defaultAccessory(kind: AccessoryKind): AccessoryConfig {
  const id = `acc-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  switch (kind) {
    case 'hair':
      return {
        id,
        kind,
        name: 'Saç',
        shape: 'box',
        color: '#3b1f16',
        size: [1.5, 0.5, 1.5],
        offset: [0, 0.65, 0.05],
        rotation: [0, 0, 0],
      };
    case 'back':
      return {
        id,
        kind,
        name: 'Sırt Çantası',
        shape: 'box',
        color: '#694028',
        size: [1.6, 1.8, 0.7],
        offset: [0, 0.1, 0.75],
        rotation: [0, 0, 0],
      };
    case 'shoulder':
      return {
        id,
        kind,
        name: 'Omuzluk',
        shape: 'sphere',
        color: '#a3a2a5',
        size: [0.9, 0.9, 0.9],
        offset: [1.2, 0.7, 0],
        rotation: [0, 0, 0],
      };
    case 'face':
      return {
        id,
        kind,
        name: 'Yüz Aksesuarı',
        shape: 'box',
        color: '#111111',
        size: [0.9, 0.2, 0.1],
        offset: [0, 0.25, -0.65],
        rotation: [0, 0, 0],
      };
    default:
      return {
        id,
        kind: 'hat',
        name: 'Şapka',
        shape: 'box',
        color: '#0d69ac',
        size: [1.3, 0.5, 1.3],
        offset: [0, 0.9, 0],
        rotation: [0, 0, 0],
      };
  }
}
