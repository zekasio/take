import {
  CanvasTexture,
  Color,
  Euler,
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Matrix4,
  Quaternion,
  PlaneGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  CanvasTexture as CanvasTextureType,
  Texture,
  TextureLoader,
  Vector3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Box3,
  CylinderGeometry,
  DoubleSide,
} from 'three';
import { parseRbxMesh } from './rbx-mesh';
import { KeyframePlayer } from './keyframe-player';
import type { AnimationData, JointTarget } from '../parser/animation';
import type { AccessoryConfig, AvatarConfig, BodyPart } from './types';
import { downscaleTexture } from '../engine/textures';

const R6 = {
  head: { size: new Vector3(1.25, 1.25, 1.25), center: new Vector3(0, 4.625, 0) },
  torso: { size: new Vector3(2, 2, 1), center: new Vector3(0, 3, 0) },
  leftArm: { size: new Vector3(1, 2, 1), pivot: new Vector3(1.5, 4, 0) },
  rightArm: { size: new Vector3(1, 2, 1), pivot: new Vector3(-1.5, 4, 0) },
  leftLeg: { size: new Vector3(1, 2, 1), pivot: new Vector3(0.5, 2, 0) },
  rightLeg: { size: new Vector3(1, 2, 1), pivot: new Vector3(-0.5, 2, 0) },
};

/**
 * Classic clothing template regions (585x559), as [x, y, width, height] in pixels.
 * BoxGeometry material order is +X, -X, +Y, -Y, +Z, -Z. The avatar faces -Z.
 * Source: create.roblox.com/docs/avatar/classic-clothing
 */
const CLOTH_W = 585;
const CLOTH_H = 559;
type Region = [number, number, number, number];

const TORSO_FACES: Region[] = [
  [165, 74, 64, 128], // +X side
  [361, 74, 64, 128], // -X side
  [231, 8, 128, 64], // +Y shoulders
  [231, 204, 128, 64], // -Y waist
  [427, 74, 128, 128], // +Z back
  [231, 74, 128, 128], // -Z front
];

const RIGHT_LIMB_FACES: Region[] = [
  [19, 355, 64, 128], // +X
  [151, 355, 64, 128], // -X
  [217, 289, 64, 64], // +Y
  [217, 485, 64, 64], // -Y
  [85, 355, 64, 128], // +Z
  [217, 355, 64, 128], // -Z
];

const LEFT_LIMB_FACES: Region[] = [
  [506, 355, 64, 128], // +X
  [374, 355, 64, 128], // -X
  [308, 289, 64, 64], // +Y
  [308, 485, 64, 64], // -Y
  [440, 355, 64, 128], // +Z
  [308, 355, 64, 128], // -Z
];

function splitFaces(faces: Region[], from: number, to: number): Region[] {
  return faces.map(([x, y, w, h]) => {
    const oy = Math.round(y + h * from);
    return [x, oy, w, Math.max(1, Math.round(h * (to - from)))] as Region;
  });
}

/** Applies a Roblox CFrame (9 rotation + 3 position values) to a mesh. */
function applyCFrame(mesh: Mesh, cf: number[], inverse: boolean): void {
  const m = new Matrix4().set(
    cf[0], cf[1], cf[2], cf[9],
    cf[3], cf[4], cf[5], cf[10],
    cf[6], cf[7], cf[8], cf[11],
    0, 0, 0, 1,
  );
  if (inverse) m.invert();
  mesh.position.setFromMatrixPosition(m);
  mesh.quaternion.setFromRotationMatrix(m);
}

/** One joint pose the animation player applies to the rig. */
export interface JointTransform {
  rotation: Quaternion;
  position?: Vector3;
}

export const RIG_HEIGHT = 5.25;
export const RIG_HALF_WIDTH = 1.2;

export interface RigOptions {
  castShadow?: boolean;
  label?: string;
  animations?: boolean;
}

/** R6 block avatar with procedural joints and Roblox style weld anchors. */
export class AvatarRig {
  readonly group = new Group();
  config: AvatarConfig;
  readonly parts = new Map<BodyPart, Mesh>();
  readonly pivots = new Map<BodyPart, Object3D>();
  private readonly pieceMeshes = new Map<string, Mesh>();
  private readonly pieceBase = new Map<string, MeshStandardMaterial>();
  private readonly pieceOwner = new Map<string, BodyPart>();
  private readonly clothingMaterials = new Map<string, MeshStandardMaterial[]>();
  private readonly accessoryGroup = new Group();
  /** Every accessory holder we attached, so a rebuild can remove the real ones. */
  private readonly accessoryHolders: Group[] = [];
  private readonly textures: Texture[] = [];
  private readonly options: RigOptions;
  /** Rest local position of every joint object, so a pose can be undone. */
  private readonly restPositions = new Map<string, Vector3>();
  private label: Sprite | null = null;
  private currentPartKey = '';
  /** Real head bounds (in head-local space) once the head mesh is loaded. */
  private headBox = new Box3(new Vector3(-0.625, -0.625, -0.625), new Vector3(0.625, 0.625, 0.625));
  private pendingLoads = 0;
  private readyResolve: (() => void) | null = null;
  readonly ready: Promise<void>;

  constructor(config: AvatarConfig, options: RigOptions = {}) {
    this.config = config;
    this.options = options;
    this.group.name = 'avatar';
    this.ready = new Promise<void>((res) => { this.readyResolve = res; });
    this.group.visible = false;
    this.build();
    this.apply(config);
    this.checkReady();
    // Load all bundled animations once so a frame never waits on the network.
    void this.keyframePlayer.preload();
  }

  private checkReady(): void {
    if (this.pendingLoads <= 0) {
      this.group.visible = true;
      this.readyResolve?.();
      this.readyResolve = null;
    }
  }

  private robloxScales(): { h: number; w: number; d: number; head: number } {
    const s = this.config.scales;
    return {
      h: s?.height ?? 1,
      w: s?.width ?? 1,
      d: s?.depth ?? 1,
      head: s?.head ?? 1,
    };
  }

  private build(): void {
    const sc = this.robloxScales();
    const make = (
      name: string,
      owner: BodyPart,
      size: [number, number, number],
      position: [number, number, number],
      parent: Object3D = this.group,
      shape: 'box' | 'sphere' = 'box',
    ): Mesh => {
      const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.05 });
      const geometry = shape === 'sphere' ? new SphereGeometry(size[0] / 2, 24, 16) : new BoxGeometry(size[0], size[1], size[2]);
      const mesh = new Mesh(geometry, material);
      mesh.position.set(position[0], position[1], position[2]);
      mesh.castShadow = !!this.options.castShadow;
      mesh.receiveShadow = false;
      parent.add(mesh);
      this.pieceMeshes.set(name, mesh);
      this.pieceBase.set(name, material);
      this.pieceOwner.set(name, owner);
      return mesh;
    };

    const makePivot = (part: BodyPart, position: [number, number, number]): Object3D => {
      const pivot = new Object3D();
      pivot.position.set(position[0], position[1], position[2]);
      this.group.add(pivot);
      this.pivots.set(part, pivot);
      this.restPositions.set(part, pivot.position.clone());
      return pivot;
    };

    if (this.config.rig === 'R15') {
      const head = this.createHeadMesh([0, 4.9 * sc.h, 0], sc.head);
      this.parts.set('head', head);
      this.restPositions.set('head', head.position.clone());
      // One shared torso pivot: rotating upper and lower torso on their own
      // centres tore the body in half during animation.
      const torsoPivot = makePivot('torso', [0, 3.25 * sc.h, 0]);
      make('upperTorso', 'torso', [2 * sc.w, 1.1 * sc.h, 1 * sc.d], [0, 0.45 * sc.h, 0], torsoPivot);
      make('lowerTorso', 'torso', [2 * sc.w, 0.8 * sc.h, 1 * sc.d], [0, -0.5 * sc.h, 0], torsoPivot);

      for (const side of [-1, 1] as const) {
        const armPart: BodyPart = side === 1 ? 'leftArm' : 'rightArm';
        const armPivot = makePivot(armPart, [side * 1.45 * sc.w, 4.15 * sc.h, 0]);
        const arm = `${side === 1 ? 'left' : 'right'}`;
        make(`${arm}UpperArm`, armPart, [0.9 * sc.w, 1 * sc.h, 0.9 * sc.d], [0, -0.5 * sc.h, 0], armPivot);
        make(`${arm}LowerArm`, armPart, [0.9 * sc.w, 0.9 * sc.h, 0.9 * sc.d], [0, -1.45 * sc.h, 0], armPivot);
        make(`${arm}Hand`, armPart, [0.9 * sc.w, 0.3 * sc.h, 0.9 * sc.d], [0, -2.05 * sc.h, 0], armPivot);

        const legPart: BodyPart = side === 1 ? 'leftLeg' : 'rightLeg';
        const legPivot = makePivot(legPart, [side * 0.5 * sc.w, 2.45 * sc.h, 0]);
        const leg = `${side === 1 ? 'left' : 'right'}`;
        make(`${leg}UpperLeg`, legPart, [1 * sc.w, 1.1 * sc.h, 1 * sc.d], [0, -0.55 * sc.h, 0], legPivot);
        make(`${leg}LowerLeg`, legPart, [1 * sc.w, 1 * sc.h, 1 * sc.d], [0, -1.6 * sc.h, 0], legPivot);
        make(`${leg}Foot`, legPart, [1 * sc.w, 0.35 * sc.h, 1 * sc.d], [0, -2.275 * sc.h, 0], legPivot);
      }
    } else {
      const head = this.createHeadMesh([0, 4.625 * sc.h, 0], sc.head);
      this.parts.set('head', head);
      const torso = make('torso', 'torso', [2 * sc.w, 2 * sc.h, 1 * sc.d], [0, 3 * sc.h, 0]);
      this.parts.set('torso', torso);
      this.restPositions.set('torso', torso.position.clone());

      for (const part of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg'] as const) {
        const data = R6[part];
        const pivot = makePivot(part, [data.pivot.x * sc.w, data.pivot.y * sc.h, data.pivot.z]);
        const mesh = make(
          part,
          part,
          [data.size.x * sc.w, data.size.y * sc.h, data.size.z * sc.d],
          [0, -data.size.y * sc.h / 2, 0],
          pivot,
        );
        this.parts.set(part, mesh);
      }
    }

    this.group.add(this.accessoryGroup);
    if (this.options.label) this.setLabel(this.options.label);
  }

  private setLabel(text: string): void {
    if (this.label) {
      this.group.remove(this.label);
      this.label.material.dispose();
      this.label.material.map?.dispose();
    }
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, 256, 64);
    ctx.font = 'bold 32px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.slice(0, 16), 128, 34);
    const texture = new CanvasTexture(canvas);
    const material = new SpriteMaterial({ map: texture, depthTest: false, transparent: true });
    const sprite = new Sprite(material);
    sprite.scale.set(4, 1, 1);
    sprite.position.set(0, 6.4, 0);
    sprite.renderOrder = 999;
    this.group.add(sprite);
    this.label = sprite;
    this.textures.push(texture);
  }

  private createHeadMesh(position: [number, number, number], headScale: number): Mesh {
    const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.05 });
    const mesh = new Mesh(new BufferGeometry(), material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.castShadow = !!this.options.castShadow;
    this.group.add(mesh);
    this.pieceMeshes.set('head', mesh);
    this.pieceBase.set('head', material);
    this.pieceOwner.set('head', 'head');
    this.pendingLoads++;
    void this.loadHeadMesh(mesh, headScale);
    return mesh;
  }

  private async loadHeadMesh(mesh: Mesh, headScale: number): Promise<void> {
    try {
      const res = await fetch('/models/head.json');
      if (!res.ok) throw new Error('head mesh fetch failed');
      const data = (await res.json()) as { positions: number[]; normals: number[]; uvs: number[]; indices: number[] };
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(data.positions), 3));
      geometry.setAttribute('normal', new BufferAttribute(new Float32Array(data.normals), 3));
      geometry.setAttribute('uv', new BufferAttribute(new Float32Array(data.uvs), 2));
      geometry.setIndex(new BufferAttribute(new Uint32Array(data.indices), 1));
      geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      const size = box ? new Vector3().subVectors(box.max, box.min) : new Vector3(1, 1, 1);
      const target = 1.25 * headScale;
      // Roblox heads are a 1.25 cube. Scaling only by the largest dimension
      // left this mesh short and narrow, so the head looked squeezed and the
      // hat sat above it. Fit every axis to the head box instead.
      geometry.scale(
        target / (size.x || target),
        target / (size.y || target),
        target / (size.z || target),
      );
      geometry.computeBoundingBox();
      const b2 = geometry.boundingBox!;
      // Center the geometry on its own bounding box.
      const cx = (b2.min.x + b2.max.x) / 2;
      const cy = (b2.min.y + b2.max.y) / 2;
      const cz = (b2.min.z + b2.max.z) / 2;
      geometry.translate(-cx, -cy, -cz);
      geometry.computeBoundingBox();
      this.headBox.copy(geometry.boundingBox!);
      mesh.geometry.dispose();
      mesh.geometry = geometry;
      // The face and hats were built before the mesh arrived: realign them to
      // the real head bounds so the face does not fight the head surface and
      // hats sit on the head top instead of floating.
      this.alignHeadChildren();
    } catch {
      // Keep the empty geometry if the mesh cannot be loaded.
    } finally {
      this.pendingLoads = Math.max(0, this.pendingLoads - 1);
      this.checkReady();
    }
  }

  apply(config: AvatarConfig): void {
    this.config = config;
    for (const [piece, owner] of this.pieceOwner) {
      const material = this.pieceBase.get(piece);
      if (material) material.color.set(config.bodyColors[owner] ?? '#ffffff');
    }
    this.group.scale.setScalar(config.scale);
    this.rebuildAccessories();
    this.applyImages(config);
    if (this.options.animations === false || !config.animations) this.resetPose();
  }

  private applyImages(config: AvatarConfig): void {
    const key = `${config.faceUrl ?? ''}|${config.shirtUrl ?? ''}|${config.pantsUrl ?? ''}`;
    if (key === this.currentPartKey) return;
    this.currentPartKey = key;

    this.setFace(config.faceUrl);
    this.setClothing(config.shirtUrl, config.pantsUrl);
  }

  /** Distance from the rig origin to the top of the torso. */
  private torsoTopY(): number {
    const sc = this.robloxScales();
    if (this.config.rig === 'R15') {
      const upper = this.pieceMeshes.get('upperTorso');
      if (upper) return upper.position.y + 0.55 * sc.h;
      return 4.25 * sc.h;
    }
    const torso = this.parts.get('torso');
    return torso ? torso.position.y + sc.h : 4 * sc.h;
  }

  /** Puts the face plane on the real head front and rebuilds head accessories. */
  private alignHeadChildren(): void {
    const head = this.parts.get('head');
    // Seat the head on the torso using the real mesh bounds instead of a
    // fixed multiplier, so a scaled head neither sinks in nor floats.
    if (head) {
      head.position.y = this.torsoTopY() - this.headBox.min.y;
      this.restPositions.set('head', head.position.clone());
    }
    const face = head?.children.find((c) => c.name === 'face') as Mesh | undefined;
    if (face) {
      const width = this.headBox.max.x - this.headBox.min.x || 1.25;
      face.position.set(0, 0, this.headBox.min.z - 0.01);
      face.scale.setScalar(Math.max(1, width / 1.2));
    }
    this.rebuildAccessories();
  }

  private setFace(url: string | null): void {
    const head = this.parts.get('head');
    if (!head) return;
    // Remove the previous face plane.
    const old = head.children.find((c) => c.name === 'face') as Mesh | undefined;
    if (old) {
      head.remove(old);
      old.geometry.dispose();
      const mat = old.material as MeshStandardMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    const material = new MeshStandardMaterial({
      transparent: true,
      roughness: 0.8,
      metalness: 0,
      color: 0xffffff,
    });
    const plane = new Mesh(new PlaneGeometry(1.2, 1.2), material);
    plane.name = 'face';
    plane.position.set(0, 0, this.headBox.min.z - 0.01);
    plane.rotation.y = Math.PI;
    head.add(plane);

    if (url) {
      this.pendingLoads++;
      new TextureLoader().load(
        url,
        (texture) => {
          const scaled = downscaleTexture(texture, 512);
          scaled.colorSpace = 'srgb';
          material.map = scaled;
          material.transparent = true;
          material.needsUpdate = true;
          this.textures.push(scaled);
          this.pendingLoads = Math.max(0, this.pendingLoads - 1);
          this.checkReady();
        },
        undefined,
        () => {
          this.drawDefaultFace(material);
          this.pendingLoads = Math.max(0, this.pendingLoads - 1);
          this.checkReady();
        },
      );
    } else {
      this.drawDefaultFace(material);
    }
  }

  private drawDefaultFace(material: MeshStandardMaterial): void {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 128, 128);
    ctx.fillStyle = '#111111';
    ctx.beginPath();
    ctx.ellipse(40, 52, 9, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(88, 52, 9, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(64, 74, 26, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    const texture = new CanvasTextureType(canvas);
    material.map = texture;
    material.transparent = true;
    material.needsUpdate = true;
    this.textures.push(texture);
  }

  /** Which body pieces wear the shirt and the pants, and which template region each face uses. */
  private clothingTargets(): Array<{ garment: 'shirt' | 'pants'; piece: string; faces: Region[] }> {
    if (this.config.rig === 'R15') {
      const arm = (side: 'left' | 'right', limb: Region[]) => [
        { garment: 'shirt' as const, piece: `${side}UpperArm`, faces: splitFaces(limb, 0, 0.5) },
        { garment: 'shirt' as const, piece: `${side}LowerArm`, faces: splitFaces(limb, 0.5, 0.85) },
        { garment: 'shirt' as const, piece: `${side}Hand`, faces: splitFaces(limb, 0.85, 1) },
      ];
      const leg = (side: 'left' | 'right', limb: Region[]) => [
        { garment: 'pants' as const, piece: `${side}UpperLeg`, faces: splitFaces(limb, 0, 0.55) },
        { garment: 'pants' as const, piece: `${side}LowerLeg`, faces: splitFaces(limb, 0.55, 0.9) },
        { garment: 'pants' as const, piece: `${side}Foot`, faces: splitFaces(limb, 0.9, 1) },
      ];
      return [
        { garment: 'shirt', piece: 'upperTorso', faces: splitFaces(TORSO_FACES, 0, 0.55) },
        { garment: 'shirt', piece: 'lowerTorso', faces: splitFaces(TORSO_FACES, 0.45, 1) },
        ...arm('left', LEFT_LIMB_FACES),
        ...arm('right', RIGHT_LIMB_FACES),
        ...leg('left', LEFT_LIMB_FACES),
        ...leg('right', RIGHT_LIMB_FACES),
      ];
    }
    return [
      { garment: 'shirt', piece: 'torso', faces: TORSO_FACES },
      { garment: 'shirt', piece: 'leftArm', faces: LEFT_LIMB_FACES },
      { garment: 'shirt', piece: 'rightArm', faces: RIGHT_LIMB_FACES },
      { garment: 'pants', piece: 'leftLeg', faces: LEFT_LIMB_FACES },
      { garment: 'pants', piece: 'rightLeg', faces: RIGHT_LIMB_FACES },
    ];
  }

  private setClothing(shirt: string | null, pants: string | null): void {
    const loader = new TextureLoader();
    const targets = this.clothingTargets();
    for (const target of targets) this.clearClothing(target.piece);

    const garments: Array<{ garment: 'shirt' | 'pants'; url: string | null }> = [
      { garment: 'shirt', url: shirt },
      { garment: 'pants', url: pants },
    ];
    for (const { garment, url } of garments) {
      if (!url) continue;
      const pieces = targets.filter((t) => t.garment === garment);
      this.pendingLoads++;
      loader.load(
        url,
        (texture) => {
          const scaled = downscaleTexture(texture, 512);
          scaled.colorSpace = 'srgb';
          this.textures.push(scaled);
          for (const { piece, faces } of pieces) this.applyClothing(piece, scaled, faces);
          this.pendingLoads = Math.max(0, this.pendingLoads - 1);
          this.checkReady();
        },
        undefined,
        () => {
          /* Keep the plain body color when the image is blocked. */
          this.pendingLoads = Math.max(0, this.pendingLoads - 1);
          this.checkReady();
        },
      );
    }
  }

  /** Crops the template regions onto the six box faces so sleeves and torso get their own part. */
  private applyClothing(piece: string, texture: Texture, faces: Region[]): void {
    const mesh = this.pieceMeshes.get(piece);
    if (!mesh) return;
    const owner = this.pieceOwner.get(piece);
    const bodyColor = (owner && this.config.bodyColors[owner]) || '#ffffff';
    const img = texture.image as { width?: number; height?: number } | undefined;
    const tw = Number(img?.width ?? CLOTH_W);
    const th = Number(img?.height ?? CLOTH_H);
    const scaleX = tw / CLOTH_W;
    const scaleY = th / CLOTH_H;
    const materials: MeshStandardMaterial[] = [];
    for (let i = 0; i < 6; i++) {
      const [x, y, w, h] = faces[i] ?? faces[0];
      const sx = Math.max(0, Math.round(x * scaleX));
      const sy = Math.max(0, Math.round(y * scaleY));
      const sw = Math.max(1, Math.round(w * scaleX));
      const sh = Math.max(1, Math.round(h * scaleY));
      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        // Fill transparent holes with the body color so skin shows through.
        ctx.fillStyle = bodyColor;
        ctx.fillRect(0, 0, sw, sh);
        try {
          ctx.drawImage(img as CanvasImageSource, sx, sy, sw, sh, 0, 0, sw, sh);
        } catch {
          /* keep the body color fill */
        }
      }
      const faceTexture = new CanvasTexture(canvas);
      faceTexture.colorSpace = 'srgb';
      faceTexture.needsUpdate = true;
      materials.push(new MeshStandardMaterial({ map: faceTexture, roughness: 0.68, metalness: 0.05 }));
    }
    this.disposeClothing(piece);
    this.clothingMaterials.set(piece, materials);
    mesh.material = materials;
    this.textures.push(...materials.map((m) => m.map!).filter(Boolean));
  }

  private disposeClothing(piece: string): void {
    const old = this.clothingMaterials.get(piece);
    if (!old) return;
    old.forEach((m) => {
      m.map?.dispose();
      m.dispose();
    });
    this.clothingMaterials.delete(piece);
  }

  private clearClothing(piece: string): void {
    const mesh = this.pieceMeshes.get(piece);
    const base = this.pieceBase.get(piece);
    if (!mesh || !base) return;
    this.disposeClothing(piece);
    mesh.material = base;
  }

  private rebuildAccessories(): void {
    // Holders live under the head/torso meshes, not under accessoryGroup, so
    // clearing accessoryGroup left every old hat in place and doubled them on
    // each rebuild. Remove them from their real parent.
    for (const child of [...this.accessoryGroup.children]) {
      this.accessoryGroup.remove(child);
      disposeObject(child);
    }
    for (const holder of this.accessoryHolders) {
      holder.removeFromParent();
      disposeObject(holder);
    }
    this.accessoryHolders.length = 0;
    for (const accessory of this.config.accessories) {
      const anchor = this.anchorFor(accessory);
      const holder = new Group();
      holder.name = `accessory-${accessory.id}`;
      // Parent hats/hair/face to the head and the rest to the torso so they
      // follow the joint rotation instead of floating at the group origin.
      const parentPart =
        accessory.kind === 'hair' || accessory.kind === 'hat' || accessory.kind === 'face'
          ? this.parts.get('head')
          : this.parts.get('torso');
      const parent = parentPart ?? this.group;
      const partPos = parentPart ? parentPart.position : new Vector3(0, 0, 0);
      const localAnchor = anchor.clone().sub(partPos);
      const onHead = accessory.kind === 'hat' || accessory.kind === 'hair' || accessory.kind === 'face';
      if (accessory.meshId) {
        holder.position.copy(localAnchor);
      } else if (onHead) {
        // Sit the item on the real head box so a hat never floats above it.
        if (accessory.kind === 'face') {
          holder.position.set(0, 0, this.headBox.min.z - 0.03);
        } else {
          holder.position.set(
            0,
            this.headBox.max.y - 0.02 + accessory.size[1] / 2,
            accessory.offset[2],
          );
        }
        holder.rotation.copy(
          new Euler(
            (accessory.rotation[0] * Math.PI) / 180,
            (accessory.rotation[1] * Math.PI) / 180,
            (accessory.rotation[2] * Math.PI) / 180,
          ),
        );
      } else {
        holder.position.copy(localAnchor);
        holder.position.add(new Vector3(...accessory.offset));
        holder.rotation.copy(
          new Euler(
            (accessory.rotation[0] * Math.PI) / 180,
            (accessory.rotation[1] * Math.PI) / 180,
            (accessory.rotation[2] * Math.PI) / 180,
          ),
        );
      }

      if (accessory.meshId) {
        this.pendingLoads++;
        void this.loadRbxAccessory(accessory, holder);
      } else if (accessory.imageUrl) {
        this.pendingLoads++;
        this.addPlaneAccessory(accessory, holder);
      } else if (accessory.modelUrl) {
        holder.scale.set(...accessory.size);
        void this.loadAccommodatingModel(accessory, holder);
      } else {
        const geometry =
          accessory.shape === 'sphere'
            ? new SphereGeometry(0.5, 14, 10)
            : accessory.shape === 'cylinder'
              ? new CylinderGeometry(0.5, 0.5, 1, 12)
              : new BoxGeometry(1, 1, 1);
        const mesh = new Mesh(
          geometry,
          new MeshStandardMaterial({
            color: new Color(accessory.color),
            roughness: 0.55,
            metalness: 0,
          }),
        );
        mesh.castShadow = !!this.options.castShadow;
        mesh.scale.set(...accessory.size);
        holder.add(mesh);
      }
      parent.add(holder);
      this.accessoryHolders.push(holder);
    }
  }

  /** Loads the real Roblox accessory: the mesh plus its texture. */
  private async loadRbxAccessory(accessory: AccessoryConfig, holder: Group): Promise<void> {
    try {
      const res = await fetch(`/api/roblox-asset?id=${accessory.meshId}`);
      if (!res.ok) throw new Error(`mesh ${res.status}`);
      const data = parseRbxMesh(await res.arrayBuffer());
      if (!data) throw new Error('mesh parse');

      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
      geometry.setAttribute('normal', new BufferAttribute(data.normals, 3));
      geometry.setAttribute('uv', new BufferAttribute(data.uvs, 2));
      geometry.setIndex(new BufferAttribute(data.indices, 1));
      geometry.computeBoundingBox();

      // Textured accessories keep their texture colors: tinting with the default
      // Part color (gray) would dim them. Only apply handleColor to untextured meshes.
      let colorHex: string;
      if (accessory.textureId) {
        colorHex = '#ffffff';
      } else if (accessory.handleColor) {
        colorHex = `#${accessory.handleColor.map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0')).join('')}`;
      } else {
        colorHex = accessory.color;
      }
      const material = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.68, metalness: 0.05, color: new Color(colorHex) });
      const mesh = new Mesh(geometry, material);
      if (accessory.meshScale && accessory.meshScale.length >= 3) {
        mesh.scale.set(accessory.meshScale[0], accessory.meshScale[1], accessory.meshScale[2]);
      }
      const acf = accessory.attachmentCFrame;
      const hcf = accessory.handleCFrame;
      const onHead = accessory.kind === 'hat' || accessory.kind === 'hair' || accessory.kind === 'face';
      const raw = geometry.boundingBox;
      const scaled = raw
        ? new Box3(
            new Vector3(raw.min.x * mesh.scale.x, raw.min.y * mesh.scale.y, raw.min.z * mesh.scale.z),
            new Vector3(raw.max.x * mesh.scale.x, raw.max.y * mesh.scale.y, raw.max.z * mesh.scale.z),
          )
        : null;
      if (onHead && acf && acf.length >= 12) {
        // Roblox welds an accessory so its own attachment point meets the
        // matching attachment on the head. Use that, then push the item down
        // if its lowest point still hangs above the head.
        applyCFrame(mesh, acf, true);
        const attach = accessory.kind === 'face'
          ? new Vector3(0, 0, this.headBox.min.z)
          : new Vector3(0, this.headBox.max.y - 0.02, 0);
        mesh.position.add(attach);
        mesh.updateMatrix();
        if (scaled) {
          const box = scaled.clone().applyMatrix4(mesh.matrix);
          const clearance = box.min.y - this.headBox.max.y;
          const height = box.max.y - box.min.y;
          if (height < this.headBox.max.y - this.headBox.min.y && clearance > 0.05) {
            mesh.position.y -= clearance;
          }
        }
      } else if (onHead && scaled) {
        // No attachment data: place the item by its own bounds.
        const center = scaled.getCenter(new Vector3());
        const width = scaled.max.x - scaled.min.x;
        const height = scaled.max.y - scaled.min.y;
        const headHeight = this.headBox.max.y - this.headBox.min.y;
        const headTop = this.headBox.max.y;
        if (height > headHeight * 1.05 && width > headHeight * 0.9) {
          mesh.position.set(-center.x, -center.y, -center.z);
        } else if (accessory.kind === 'face') {
          mesh.position.set(-center.x, -center.y, this.headBox.min.z - 0.02 - scaled.max.z);
        } else {
          mesh.position.set(-center.x, headTop + 0.02 - scaled.min.y, -center.z);
        }
        mesh.quaternion.identity();
      } else if (acf && acf.length >= 12) {
        // Attachment CFrame: place the Handle so its attachment point lands
        // on the holder anchor (inverse transform).
        applyCFrame(mesh, acf, true);
      } else if (hcf && hcf.length >= 12) {
        applyCFrame(mesh, hcf, false);
      } else {
        const box = geometry.boundingBox;
        if (box) {
          const width = box.max.x - box.min.x;
          const height = box.max.y - box.min.y;
          const headTop = 0.625;
          mesh.position.y = height > width * 0.85 ? -(box.min.y + box.max.y) / 2 : headTop - box.min.y;
        }
      }
      holder.add(mesh);

      if (accessory.textureId) {
        this.pendingLoads++;
        new TextureLoader().load(
          `/api/roblox-asset?id=${accessory.textureId}`,
          (texture) => {
            texture.colorSpace = 'srgb';
            material.map = texture;
            material.map.needsUpdate = true;
            material.needsUpdate = true;
            this.textures.push(texture);
            this.pendingLoads = Math.max(0, this.pendingLoads - 1);
            this.checkReady();
          },
          undefined,
          () => {
            /* Keep the plain material when the texture is blocked. */
            this.pendingLoads = Math.max(0, this.pendingLoads - 1);
            this.checkReady();
          },
        );
      }
    } catch {
      if (accessory.imageUrl) {
        this.pendingLoads++;
        this.addPlaneAccessory(accessory, holder);
      }
    } finally {
      this.pendingLoads = Math.max(0, this.pendingLoads - 1);
      this.checkReady();
    }
  }

  /**
   * Fallback when the mesh cannot be loaded: the transparent thumbnail is drawn
   * on a plane fixed to the body, so the item turns with the head.
   */
  private addPlaneAccessory(accessory: AccessoryConfig, holder: Group): void {
    const geometry = new PlaneGeometry(accessory.size[0], accessory.size[1]);
    const material = new MeshStandardMaterial({
      transparent: true,
      alphaTest: 0.05,
      depthWrite: false,
      roughness: 0.8,
      metalness: 0,
    });
    const mesh = new Mesh(geometry, material);
    // The avatar faces -Z; PlaneGeometry faces +Z by default. Back items face the other way.
    mesh.rotation.y = accessory.kind === 'back' ? 0 : Math.PI;
    holder.add(mesh);
    new TextureLoader().load(
      accessory.imageUrl!,
      (texture) => {
        texture.colorSpace = 'srgb';
        material.map = texture;
        material.needsUpdate = true;
        this.textures.push(texture);
        this.fitAccessory(mesh, texture, accessory);
        this.pendingLoads = Math.max(0, this.pendingLoads - 1);
        this.checkReady();
      },
      undefined,
      () => {
        this.pendingLoads = Math.max(0, this.pendingLoads - 1);
        this.checkReady();
      },
    );
    // If no imageUrl, resolve immediately.
    if (!accessory.imageUrl) {
      this.pendingLoads = Math.max(0, this.pendingLoads - 1);
      this.checkReady();
    }
  }

  /**
   * Places the image by its own opaque area, not by a fixed height.
   * Tall images (a kemono head) are centred on the head. Flat ones (bow, crown)
   * rest on the head top. This is why hats no longer float above the head.
   */
  private fitAccessory(mesh: Mesh, texture: Texture, accessory: AccessoryConfig): void {
    const image = texture.image as (CanvasImageSource & { width?: number; height?: number }) | undefined;
    if (!image || !image.width || !image.height) return;
    const S = 64;
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let data: Uint8ClampedArray;
    try {
      ctx.drawImage(image, 0, 0, S, S);
      data = ctx.getImageData(0, 0, S, S).data;
    } catch {
      return; // tainted canvas: keep the default placement.
    }

    let minX = S;
    let minY = S;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (data[(y * S + x) * 4 + 3] > 24) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return;

    const x0 = minX / S;
    const x1 = (maxX + 1) / S;
    const y0 = minY / S;
    const y1 = (maxY + 1) / S;
    const planeW = accessory.size[0];
    const planeH = accessory.size[1];
    const contentW = (x1 - x0) * planeW;
    const contentH = (y1 - y0) * planeH;
    if (contentW <= 0) return;

    const headTop = 0.625;
    const tall = contentH / contentW > 0.85;
    const targetW = accessory.kind === 'face' ? 1.15 : 1.7;
    const scale = targetW / contentW;
    mesh.scale.set(scale, scale, 1);

    const contentCenter = (0.5 - (y0 + y1) / 2) * planeH * scale;
    const contentBottom = (0.5 - y1) * planeH * scale;
    if (tall || accessory.kind === 'face') {
      mesh.position.y = -contentCenter;
    } else {
      mesh.position.y = headTop + 0.05 - contentBottom;
    }
  }

  private anchorFor(accessory: AccessoryConfig): Vector3 {
    const sc = this.robloxScales();
    const headY = (this.config.rig === 'R15' ? 4.9 : 4.625) * sc.h;
    switch (accessory.kind) {
      case 'hair':
      case 'hat':
        return new Vector3(0, headY, 0);
      case 'face':
        return new Vector3(0, headY, -0.62 * sc.d);
      case 'shoulder':
        return new Vector3(0, 3.4 * sc.h, 0);
      case 'neck':
        // Neck items sit at the top of the torso, not on a shoulder.
        return new Vector3(0, 4 * sc.h, 0);
      default:
        return new Vector3(0, 3 * sc.h, 0);
    }
  }

  private async loadAccommodatingModel(accessory: AccessoryConfig, holder: Group): Promise<void> {
    try {
      if (accessory.modelType === 'obj') {
        const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
        const obj = await new OBJLoader().loadAsync(accessory.modelUrl!);
        holder.add(obj);
      } else {
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const gltf = await new GLTFLoader().loadAsync(accessory.modelUrl!);
        holder.add(gltf.scene);
      }
    } catch {
      const mesh = new Mesh(
        new BoxGeometry(1, 1, 1),
        new MeshStandardMaterial({ color: new Color(accessory.color) }),
      );
      mesh.scale.set(...accessory.size);
      holder.add(mesh);
    }
  }

  readonly keyframePlayer = new KeyframePlayer();

  /** KeyframeSequences that came from the loaded map replace the bundled ones. */
  setAnimationSources(list: AnimationData[]): void {
    this.keyframePlayer.setSources(list);
  }

  private torsoObject(): Object3D | undefined {
    return this.config.rig === 'R15' ? this.pivots.get('torso') : this.parts.get('torso');
  }

  /**
   * Applies a whole animation frame at once.
   *
   * In Roblox the arms, head and legs are welded to the Torso, so a Torso
   * rotation carries them with it. Here they are siblings of the torso, so the
   * torso rotation is composed into every joint and each joint is moved around
   * the torso centre. Without this the torso turned on its own and the body
   * came apart at the waist and shoulders.
   */
  applyPose(pose: Map<JointTarget, JointTransform>): void {
    const torsoPose = pose.get('Torso');
    const torsoQ = torsoPose?.rotation ?? new Quaternion();
    const shift = torsoPose?.position ?? new Vector3();
    const torsoRest = this.restPositions.get('torso');
    const torso = this.torsoObject();
    if (torso && torsoRest) {
      torso.quaternion.copy(torsoQ);
      torso.position.copy(torsoRest).add(shift);
    }
    const center = (torsoRest ?? new Vector3()).clone().add(shift);

    const place = (key: string, obj: Object3D | undefined, target: JointTarget): void => {
      const rest = this.restPositions.get(key);
      if (!obj) return;
      if (rest && torsoRest) {
        obj.position.copy(rest).sub(torsoRest).applyQuaternion(torsoQ).add(center);
      }
      const joint = pose.get(target);
      obj.quaternion.copy(torsoQ);
      if (joint) {
        obj.quaternion.multiply(joint.rotation);
        if (joint.position) obj.position.add(joint.position.clone().applyQuaternion(torsoQ));
      }
    };

    place('head', this.parts.get('head'), 'Head');
    place('leftArm', this.pivots.get('leftArm'), 'Left Arm');
    place('rightArm', this.pivots.get('rightArm'), 'Right Arm');
    place('leftLeg', this.pivots.get('leftLeg'), 'Left Leg');
    place('rightLeg', this.pivots.get('rightLeg'), 'Right Leg');
  }

  clearPose(): void {
    this.resetPose();
  }

  private emote: { name: string; time: number; duration: number } | null = null;

  /** Plays a named emote from the StarterGui Animations list. */
  playAnimation(name: string, duration = 6): void {
    this.emote = { name, time: 0, duration };
  }

  get emoteName(): string | null {
    return this.emote?.name ?? null;
  }

  private updateEmote(dt: number): boolean {
    const emote = this.emote;
    if (!emote) return false;
    emote.time += dt;
    if (emote.time > emote.duration) {
      this.emote = null;
      return false;
    }
    const t = emote.time;
    const lower = emote.name.toLowerCase();
    const fast = lower.includes('dance') || lower.includes('dans') ? 1.7 : 1;
    const swing = Math.sin(t * 6 * fast);
    const leftArm = this.pivots.get('leftArm');
    const rightArm = this.pivots.get('rightArm');
    const leftLeg = this.pivots.get('leftLeg');
    const rightLeg = this.pivots.get('rightLeg');
    if (leftArm && rightArm) {
      leftArm.rotation.x = -2.0 + swing * 0.45;
      rightArm.rotation.x = -2.0 - swing * 0.45;
      leftArm.rotation.z = 0.3 + swing * 0.2;
      rightArm.rotation.z = -0.3 - swing * 0.2;
    }
    if (leftLeg && rightLeg) {
      leftLeg.rotation.x = swing * 0.35;
      rightLeg.rotation.x = -swing * 0.35;
    }
    this.parts.get('head')?.rotation.set(0, swing * 0.25, 0);
    return true;
  }

  update(dt: number, speed: number, grounded: boolean, verticalVelocity: number, sitting = false): void {
    if (this.updateEmote(dt)) return;
    if (this.options.animations === false || !this.config.animations) {
      this.resetPose();
      return;
    }
    this.keyframePlayer.update(this, dt, speed, grounded, verticalVelocity, sitting);
  }

  resetPose(): void {
    this.emote = null;
    const objects: Array<[string, Object3D | undefined]> = [
      ['torso', this.torsoObject()],
      ['head', this.parts.get('head')],
      ['leftArm', this.pivots.get('leftArm')],
      ['rightArm', this.pivots.get('rightArm')],
      ['leftLeg', this.pivots.get('leftLeg')],
      ['rightLeg', this.pivots.get('rightLeg')],
    ];
    for (const [key, obj] of objects) {
      if (!obj) continue;
      obj.quaternion.identity();
      const rest = this.restPositions.get(key);
      if (rest) obj.position.copy(rest);
    }
  }

  dispose(): void {
    this.group.traverse((obj) => disposeObject(obj));
    for (const texture of this.textures) texture.dispose();
    this.textures.length = 0;
    this.group.clear();
  }
}

function disposeObject(obj: Object3D): void {
  const mesh = obj as Mesh;
  if (mesh.isMesh) {
    mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const map = (m as MeshStandardMaterial).map;
      if (map) map.dispose();
      m.dispose();
    }
  }
  for (const child of obj.children) disposeObject(child);
}
