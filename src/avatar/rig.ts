import {
  CanvasTexture,
  Color,
  Euler,
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Matrix4,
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
  CylinderGeometry,
  DoubleSide,
} from 'three';
import { parseRbxMesh } from './rbx-mesh';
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

/** R15 proportions (studs). Every limb is three pieces so the body looks less blocky. */
const R15 = {
  head: { size: [1.25, 1.25, 1.25], center: [0, 4.9, 0] },
  upperTorso: { size: [2, 1.1, 1], center: [0, 3.7, 0] },
  lowerTorso: { size: [2, 0.8, 1], center: [0, 2.75, 0] },
};

function splitFaces(faces: Region[], from: number, to: number): Region[] {
  return faces.map(([x, y, w, h]) => {
    const oy = Math.round(y + h * from);
    return [x, oy, w, Math.max(1, Math.round(h * (to - from)))] as Region;
  });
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
  private readonly parts = new Map<BodyPart, Mesh>();
  private readonly pivots = new Map<BodyPart, Object3D>();
  private readonly pieceMeshes = new Map<string, Mesh>();
  private readonly pieceBase = new Map<string, MeshStandardMaterial>();
  private readonly pieceOwner = new Map<string, BodyPart>();
  private readonly clothingMaterials = new Map<string, MeshStandardMaterial[]>();
  private readonly accessoryGroup = new Group();
  private readonly textures: Texture[] = [];
  private readonly options: RigOptions;
  private label: Sprite | null = null;
  private phase = 0;
  private idleTime = 0;
  private currentPartKey = '';

  constructor(config: AvatarConfig, options: RigOptions = {}) {
    this.config = config;
    this.options = options;
    this.group.name = 'avatar';
    this.build();
    this.apply(config);
  }

  private build(): void {
    const make = (
      name: string,
      owner: BodyPart,
      size: [number, number, number],
      position: [number, number, number],
      parent: Object3D = this.group,
    ): Mesh => {
      const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0 });
      const mesh = new Mesh(new BoxGeometry(size[0], size[1], size[2]), material);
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
      return pivot;
    };

    if (this.config.rig === 'R15') {
      const head = make('head', 'head', R15.head.size as [number, number, number], R15.head.center as [number, number, number]);
      this.parts.set('head', head);
      make('upperTorso', 'torso', R15.upperTorso.size as [number, number, number], R15.upperTorso.center as [number, number, number]);
      make('lowerTorso', 'torso', R15.lowerTorso.size as [number, number, number], R15.lowerTorso.center as [number, number, number]);

      for (const side of [-1, 1] as const) {
        const armPart: BodyPart = side === 1 ? 'leftArm' : 'rightArm';
        const armPivot = makePivot(armPart, [side * 1.45, 4.15, 0]);
        const arm = `${side === 1 ? 'left' : 'right'}`;
        make(`${arm}UpperArm`, armPart, [0.9, 1, 0.9], [0, -0.5, 0], armPivot);
        make(`${arm}LowerArm`, armPart, [0.9, 0.9, 0.9], [0, -1.45, 0], armPivot);
        make(`${arm}Hand`, armPart, [0.9, 0.3, 0.9], [0, -2.05, 0], armPivot);

        const legPart: BodyPart = side === 1 ? 'leftLeg' : 'rightLeg';
        const legPivot = makePivot(legPart, [side * 0.5, 2.45, 0]);
        const leg = `${side === 1 ? 'left' : 'right'}`;
        make(`${leg}UpperLeg`, legPart, [1, 1.1, 1], [0, -0.55, 0], legPivot);
        make(`${leg}LowerLeg`, legPart, [1, 1, 1], [0, -1.6, 0], legPivot);
        make(`${leg}Foot`, legPart, [1, 0.35, 1], [0, -2.275, 0], legPivot);
      }
    } else {
      const head = make('head', 'head', [R6.head.size.x, R6.head.size.y, R6.head.size.z], [R6.head.center.x, R6.head.center.y, R6.head.center.z]);
      this.parts.set('head', head);
      const torso = make('torso', 'torso', [R6.torso.size.x, R6.torso.size.y, R6.torso.size.z], [R6.torso.center.x, R6.torso.center.y, R6.torso.center.z]);
      this.parts.set('torso', torso);

      for (const part of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg'] as const) {
        const data = R6[part];
        const pivot = makePivot(part, [data.pivot.x, data.pivot.y, data.pivot.z]);
        const mesh = make(
          part,
          part,
          [data.size.x, data.size.y, data.size.z],
          [0, -data.size.y / 2, 0],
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
    const plane = new Mesh(new PlaneGeometry(1, 1), material);
    plane.name = 'face';
    plane.position.set(0, 0.03, -R6.head.size.z / 2 - 0.006);
    plane.rotation.y = Math.PI;
    head.add(plane);

    if (url) {
      new TextureLoader().load(
        url,
        (texture) => {
          const scaled = downscaleTexture(texture, 512);
          scaled.colorSpace = 'srgb';
          material.map = scaled;
          material.transparent = true;
          material.needsUpdate = true;
          this.textures.push(scaled);
        },
        undefined,
        () => this.drawDefaultFace(material),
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
      loader.load(
        url,
        (texture) => {
          const scaled = downscaleTexture(texture, 512);
          scaled.colorSpace = 'srgb';
          this.textures.push(scaled);
          for (const { piece, faces } of pieces) this.applyClothing(piece, scaled, faces);
        },
        undefined,
        () => {
          /* Keep the plain body color when the image is blocked. */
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
      materials.push(new MeshStandardMaterial({ map: faceTexture, roughness: 0.62, metalness: 0 }));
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
    for (const child of [...this.accessoryGroup.children]) {
      this.accessoryGroup.remove(child);
      disposeObject(child);
    }
    for (const accessory of this.config.accessories) {
      const anchor = this.anchorFor(accessory);
      const holder = new Group();
      holder.name = `accessory-${accessory.id}`;
      if (accessory.meshId) {
        // The mesh carries its own Handle CFrame; do not add the billboard offset.
        holder.position.copy(anchor);
      } else {
        holder.position.copy(anchor);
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
        void this.loadRbxAccessory(accessory, holder);
      } else if (accessory.imageUrl) {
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
      this.accessoryGroup.add(holder);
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
      const material = new MeshStandardMaterial({ side: DoubleSide, roughness: 0.62, metalness: 0, color: new Color(colorHex) });
      const mesh = new Mesh(geometry, material);
      if (accessory.meshScale && accessory.meshScale.length >= 3) {
        mesh.scale.set(accessory.meshScale[0], accessory.meshScale[1], accessory.meshScale[2]);
      }
      const acf = accessory.attachmentCFrame;
      if (acf && acf.length >= 12) {
        // Attachment CFrame is the connection point relative to the Handle.
        // Place the Handle so the attachment point lands on the holder (head anchor):
        //   attachment point in Handle space = -R^-1 * P, so Handle origin = anchor + R^-1 * P
        const r00 = acf[0], r01 = acf[1], r02 = acf[2];
        const r10 = acf[3], r11 = acf[4], r12 = acf[5];
        const r20 = acf[6], r21 = acf[7], r22 = acf[8];
        const px = acf[9], py = acf[10], pz = acf[11];
        // inverse rotation = transpose; handle position = -R^T * P
        const ipx = -(r00 * px + r10 * py + r20 * pz);
        const ipy = -(r01 * px + r11 * py + r21 * pz);
        const ipz = -(r02 * px + r12 * py + r22 * pz);
        const m = new Matrix4();
        m.set(r00, r10, r20, 0, r01, r11, r21, 0, r02, r12, r22, 0, 0, 0, 0, 1);
        mesh.position.set(ipx, ipy, ipz);
        mesh.quaternion.setFromRotationMatrix(m);
      } else if (accessory.handleCFrame && accessory.handleCFrame.length >= 12) {
        const cf = accessory.handleCFrame;
        const r00 = cf[0], r01 = cf[1], r02 = cf[2];
        const r10 = cf[3], r11 = cf[4], r12 = cf[5];
        const r20 = cf[6], r21 = cf[7], r22 = cf[8];
        const px = cf[9], py = cf[10], pz = cf[11];
        const m = new Matrix4();
        m.set(r00, r01, r02, px, r10, r11, r12, py, r20, r21, r22, pz, 0, 0, 0, 1);
        mesh.position.set(px, py, pz);
        mesh.quaternion.setFromRotationMatrix(m);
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
        new TextureLoader().load(
          `/api/roblox-asset?id=${accessory.textureId}`,
          (texture) => {
            texture.colorSpace = 'srgb';
            material.map = texture;
            material.map.needsUpdate = true;
            material.needsUpdate = true;
            this.textures.push(texture);
          },
          undefined,
          () => {
            /* Keep the plain material when the texture is blocked. */
          },
        );
      }
    } catch {
      if (accessory.imageUrl) this.addPlaneAccessory(accessory, holder);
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
      },
      undefined,
      () => {
        /* Keep the empty plane when the thumbnail is blocked. */
      },
    );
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
    const headY = this.config.rig === 'R15' ? 4.9 : 4.625;
    switch (accessory.kind) {
      case 'hair':
      case 'hat':
        return new Vector3(0, headY, 0);
      case 'face':
        return new Vector3(0, headY, -0.62);
      case 'back':
        return new Vector3(0, 3, 0);
      case 'shoulder':
        return new Vector3(0, 3.4, 0);
      default:
        return new Vector3(0, 3, 0);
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

  update(dt: number, speed: number, grounded: boolean, verticalVelocity: number): void {
    if (!this.config.animations || this.options.animations === false) {
      this.resetPose();
      return;
    }
    const leftArm = this.pivots.get('leftArm');
    const rightArm = this.pivots.get('rightArm');
    const leftLeg = this.pivots.get('leftLeg');
    const rightLeg = this.pivots.get('rightLeg');
    if (!leftArm || !rightArm || !leftLeg || !rightLeg) return;

    this.idleTime += dt;
    const moving = grounded && speed > 0.5;
    if (moving) {
      this.phase += dt * (3.2 + speed * 0.55);
    } else if (!grounded) {
      this.phase += dt * 2;
    }

    if (!grounded) {
      const up = verticalVelocity > 1;
      leftArm.rotation.x = up ? -2.2 : -1.5;
      rightArm.rotation.x = up ? -2.2 : -1.5;
      leftArm.rotation.z = 0.15;
      rightArm.rotation.z = -0.15;
      leftLeg.rotation.x = 0.25;
      rightLeg.rotation.x = -0.15;
      leftArm.rotation.y = 0;
      rightArm.rotation.y = 0;
      return;
    }

    if (moving) {
      const amp = Math.min(0.85, 0.32 + speed / 34);
      const swing = Math.sin(this.phase) * amp;
      leftLeg.rotation.x = swing;
      rightLeg.rotation.x = -swing;
      leftArm.rotation.x = -swing * 0.9;
      rightArm.rotation.x = swing * 0.9;
      leftArm.rotation.z = 0.06;
      rightArm.rotation.z = -0.06;
    } else {
      const breathe = Math.sin(this.idleTime * 1.8) * 0.04;
      leftLeg.rotation.x = 0;
      rightLeg.rotation.x = 0;
      leftArm.rotation.x = breathe;
      rightArm.rotation.x = -breathe;
      leftArm.rotation.z = 0.03;
      rightArm.rotation.z = -0.03;
    }
    leftArm.rotation.y = 0;
    rightArm.rotation.y = 0;
    this.parts.get('head')?.rotation.set(0, Math.sin(this.idleTime * 0.4) * 0.06, 0);
  }

  private resetPose(): void {
    for (const pivot of this.pivots.values()) pivot.rotation.set(0, 0, 0);
    this.parts.get('head')?.rotation.set(0, 0, 0);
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
