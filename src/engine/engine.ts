import {
  Color,
  Fog,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { AvatarRig } from '../avatar/rig';
import { sanitizeAvatar, type AvatarConfig } from '../avatar/types';
import { builtInMap, documentToMap, isXmlMap, parseBinary, parseXmlDocument, type MapData } from '../parser';
import type { RbxDocument } from '../parser/model';
import type { ChatEntry } from '../network/network';
import { NetworkManager as NetworkManagerClass } from '../network/network';
import type { AnimState, PeerInfo } from '../network/types';
import { OrbitCamera } from './camera';
import { InputManager } from './input';
import { MapScene, buildMapScene } from './scene';
import { PlayerController } from './player';
import { detectDefaultQuality, QualityManager, type QualityMode } from './quality';

export interface EngineStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  ping: number;
  mode: QualityMode;
  peers: number;
  parts: number;
  pixelRatio: number;
  position: [number, number, number];
}

export interface EngineOptions {
  container: HTMLElement;
  avatar: AvatarConfig;
  playerName: string;
  quality?: QualityMode;
  onStats?: (stats: EngineStats) => void;
  onStatus?: (text: string) => void;
  onWarnings?: (warnings: string[], mapName: string) => void;
  onMapLoaded?: (map: MapData) => void;
  onDocument?: (doc: RbxDocument) => void;
  onChat?: (entry: ChatEntry) => void;
  onNetworkChange?: () => void;
  onChatKey?: () => void;
}

interface RemoteEntry {
  rig: AvatarRig;
  info: PeerInfo;
}

const FIXED_STEP = 1 / 60;
const DEFAULT_MAP_URL = '/maps/map2.rbxl';

/** Owns the renderer, the world, the local player and the network bridge. */
export class Engine {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly cameraController: OrbitCamera;
  readonly player = new PlayerController();
  readonly quality: QualityManager;
  readonly input: InputManager;
  readonly network: NetworkManagerClass;
  mapScene: MapScene | null = null;
  map: MapData = builtInMap();
  document: RbxDocument | null = null;
  avatarConfig: AvatarConfig;
  playerName: string;

  private readonly container: HTMLElement;
  private readonly hooks: EngineOptions;
  private rig: AvatarRig;
  private readonly remotes = new Map<string, RemoteEntry>();
  private readonly moveInput = new Vector2();
  private readonly lookInput = new Vector2();
  private readonly remoteSample = {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    anim: 'idle' as AnimState,
    speed: 0,
  };
  private running = false;
  private audioStarted = false;
  private rafId = 0;
  private accumulator = 0;
  private statsAccumulator = 0;
  private mapBytes: { name: string; bytes: Uint8Array } | null = null;
  private lastStats: EngineStats = {
    fps: 60,
    drawCalls: 0,
    triangles: 0,
    ping: 0,
    mode: 'balanced',
    peers: 0,
    parts: 0,
    pixelRatio: 1,
    position: [0, 0, 0],
  };

  constructor(options: EngineOptions) {
    this.container = options.container;
    this.hooks = options;
    this.avatarConfig = sanitizeAvatar(options.avatar);
    this.playerName = options.playerName;

    const initialQuality = options.quality ?? detectDefaultQuality();
    let appliedMode: QualityMode = initialQuality;
    this.quality = new QualityManager(initialQuality, (settings) => {
      this.renderer.shadowMap.enabled = settings.shadows;
      this.renderer.setPixelRatio(this.quality.pixelRatio);
      // Material and shadow changes need a new batch; DPR changes do not.
      if (this.mapScene && settings.mode !== appliedMode) {
        appliedMode = settings.mode;
        this.rebuildMap();
      }
    });
    this.lastStats.mode = initialQuality;

    this.renderer = new WebGLRenderer({
      antialias: this.quality.settings.antialias,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = 'srgb';
    this.renderer.shadowMap.enabled = this.quality.settings.shadows;
    this.renderer.setPixelRatio(this.quality.pixelRatio);
    this.renderer.domElement.className = 'game-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.cameraController = new OrbitCamera(this.aspect);
    this.scene.background = new Color(0x9ec9f0);
    // No permanent lights here: buildMapScene->addLights owns the lighting.
    // The old HemisphereLight + DirectionalLight pair was never removed, so it
    // doubled every light once the map finished loading.

    this.input = new InputManager(this.renderer.domElement, {
      onZoom: (delta) => this.cameraController.zoom(delta),
      onToggleView: () => this.toggleFirstPerson(),
      onToggleShiftLock: () => this.toggleShiftLock(),
      onSprintChange: () => undefined,
      onChatKey: () => this.hooks.onChatKey?.(),
    });

    this.quality.bindRenderer(this.renderer);
    this.rig = new AvatarRig(this.avatarConfig, { castShadow: this.quality.settings.shadows });
    this.scene.add(this.rig.group);

    this.network = new NetworkManagerClass({
      onPeerJoin: (peer) => this.addRemote(peer),
      onPeerLeave: (id) => this.removeRemote(id),
      onPeerAvatar: (peer) => this.updateRemoteAvatar(peer),
      onChat: (entry) => this.hooks.onChat?.(entry),
      onMap: (name, bytes) => this.acceptMapTransfer(name, bytes),
      onStatus: (text) => this.hooks.onStatus?.(text),
      onTransportChange: () => this.hooks.onNetworkChange?.(),
    });

    this.resize = this.resize.bind(this);
    window.addEventListener('resize', this.resize);
    this.resize();

    // Browsers block audio until the first gesture, so map sounds start then.
    this.startAudio = this.startAudio.bind(this);
    window.addEventListener('pointerdown', this.startAudio);
    window.addEventListener('keydown', this.startAudio);
  }

  get aspect(): number {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    return Math.max(0.2, w / Math.max(1, h));
  }

  get camera(): PerspectiveCamera {
    return this.cameraController.camera;
  }

  async init(): Promise<void> {
    let map: MapData;
    try {
      const res = await fetch(DEFAULT_MAP_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = await res.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const parsed = detectAndParse(bytes, DEFAULT_MAP_URL.split('/').pop() ?? 'map.rbxlx');
      map = parsed.map;
      this.document = parsed.doc;
      this.setMap(map, bytes);
      this.hooks.onDocument?.(parsed.doc);
    } catch (e) {
      map = builtInMap();
      this.setMap(map, null);
      this.hooks.onStatus?.(`Varsayılan harita yüklenemedi: ${(e as Error).message}. Yerleşik arena açıldı.`);
    }
    this.start();
  }

  private setMap(map: MapData, bytes: Uint8Array | null): void {
    this.map = map;
    this.mapBytes = bytes ? { name: map.source, bytes } : null;
    // KeyframeSequences in the map replace the bundled walk/idle/jump files.
    this.rig.setAnimationSources(map.animations ?? []);
    for (const entry of this.remotes.values()) entry.rig.setAnimationSources(map.animations ?? []);
    this.rebuildMap();
    this.network.setSharedMap(map.name, bytes);
    this.hooks.onWarnings?.(map.warnings, map.name);
    this.hooks.onMapLoaded?.(map);
    this.respawn(true);
  }

  private rebuildMap(): void {
    if (this.mapScene) {
      this.scene.remove(this.mapScene.group);
      this.mapScene.dispose();
    }
    this.mapScene = buildMapScene(this.map, this.quality.settings);
    this.scene.add(this.mapScene.group);
    this.applyEnvironment();
    this.lastStats.parts = this.mapScene.stats.parts;
  }

  /** Plays the ambient sounds the map stores, once, after the first input. */
  private startAudio(): void {
    if (this.audioStarted) return;
    this.audioStarted = true;
    window.removeEventListener('pointerdown', this.startAudio);
    window.removeEventListener('keydown', this.startAudio);
    for (const sound of this.map.sounds.slice(0, 8)) {
      const id = sound.soundId?.match(/(\d+)/);
      if (!id) continue;
      const audio = new Audio(`/api/roblox-asset?id=${id[1]}`);
      audio.volume = Math.min(1, Math.max(0, sound.volume));
      audio.loop = sound.looped;
      void audio.play().catch(() => undefined);
    }
  }

  private applyEnvironment(): void {
    const lighting = this.map.lighting;
    const color = new Color(lighting.fogColor);
    // A near-black fog colour painted the sky and the whole far map black.
    // Lift it toward daylight instead of replacing the night mood outright.
    if (color.r + color.g + color.b < 0.25) color.lerp(new Color(0x9ec9f0), 0.55);
    this.scene.background = color;
    if (lighting.fogEnd > 0 && lighting.fogEnd < 20000) {
      this.scene.fog = new Fog(color, lighting.fogStart, lighting.fogEnd);
    } else {
      this.scene.fog = null;
    }
  }

  loadMapData(map: MapData, bytes: Uint8Array | null = null): void {
    this.setMap(map, bytes);
  }

  async loadMapFile(file: File): Promise<void> {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const parsed = detectAndParse(bytes, file.name);
    this.document = parsed.doc;
    this.setMap(parsed.map, bytes);
    this.hooks.onDocument?.(parsed.doc);
  }

  private acceptMapTransfer(name: string, bytes: Uint8Array): void {
    try {
      const parsed = detectAndParse(bytes, name);
      this.document = parsed.doc;
      this.setMap(parsed.map, bytes);
      this.hooks.onDocument?.(parsed.doc);
      this.hooks.onStatus?.(`${name} haritası oda sahibinden alındı.`);
    } catch (e) {
      this.hooks.onStatus?.(`Aktarılan harita açılamadı: ${(e as Error).message}`);
    }
  }

  respawn(useMapSpawn = false): void {
    if (!this.mapScene) return;
    let spawn = this.mapScene.spawn;
    if (!useMapSpawn) {
      let bestDist = Infinity;
      for (const s of this.map.spawns) {
        const dx = s.position[0] - this.player.position.x;
        const dz = s.position[2] - this.player.position.z;
        const dist = dx * dx + dz * dz;
        if (dist < bestDist) {
          bestDist = dist;
          const pad = this.map.parts.find(
            (p) =>
              p.className === 'SpawnLocation' &&
              p.position[0] === s.position[0] &&
              p.position[2] === s.position[2],
          );
          const top = pad ? pad.size[1] / 2 : 0.5;
          spawn = {
            position: new Vector3(s.position[0], s.position[1] + top + 3.8, s.position[2]),
            yaw: this.mapScene.spawn.yaw,
          };
        }
      }
    }
    this.player.teleport(spawn.position, spawn.yaw);
    this.cameraController.yaw = spawn.yaw;
  }

  setAvatar(config: AvatarConfig): void {
    const next = sanitizeAvatar(config);
    const rebuild =
      this.rig.config.rig !== next.rig ||
      JSON.stringify(this.rig.config.scales) !== JSON.stringify(next.scales);
    if (rebuild) {
      // The rig type decides the body pieces, so a switch needs a fresh rig.
      const position = this.rig.group.position.clone();
      const rotation = this.rig.group.rotation.clone();
      this.scene.remove(this.rig.group);
      this.rig.dispose();
      this.rig = new AvatarRig(next, { castShadow: this.quality.settings.shadows });
      this.rig.setAnimationSources(this.map?.animations ?? []);
      this.rig.group.position.copy(position);
      this.rig.group.rotation.copy(rotation);
      this.scene.add(this.rig.group);
    } else {
      this.rig.config = next;
      this.rig.apply(next);
    }
    this.avatarConfig = next;
    this.network.setProfile(this.playerName, next);
  }

  /** Plays an emote picked in the StarterGui Animations list. Returns false if unknown. */
  playAnimation(name: string, rate = 1): boolean {
    return this.rig.playAnimation(name, rate);
  }

  /** Stops the current emote. */
  stopAnimation(): void {
    this.rig.stopAnimation();
  }

  setPlayerName(name: string): void {
    this.playerName = name.slice(0, 20) || 'Player';
    this.network.setProfile(this.playerName, this.avatarConfig);
  }

  setQuality(mode: QualityMode): void {
    this.quality.setMode(mode);
    this.lastStats.mode = mode;
    this.rebuildMap();
  }

  toggleFirstPerson(): void {
    this.cameraController.toggleFirstPerson();
    this.rig.group.visible = !this.cameraController.firstPerson;
  }

  toggleShiftLock(): void {
    this.cameraController.shiftLock = !this.cameraController.shiftLock;
    if (this.cameraController.shiftLock) {
      this.cameraController.yaw = this.player.yaw + Math.PI;
      this.renderer.domElement.requestPointerLock?.();
    } else if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  private addRemote(peer: PeerInfo): void {
    this.removeRemote(peer.id);
    const rig = new AvatarRig(sanitizeAvatar(peer.avatar), {
      label: peer.name,
      castShadow: this.quality.settings.shadows,
    });
    rig.setAnimationSources(this.map?.animations ?? []);
    rig.group.position.copy(this.mapScene?.spawn.position ?? new Vector3(0, 4, 0));
    this.scene.add(rig.group);
    this.remotes.set(peer.id, { rig, info: peer });
  }

  private removeRemote(id: string): void {
    const entry = this.remotes.get(id);
    if (!entry) return;
    this.scene.remove(entry.rig.group);
    entry.rig.dispose();
    this.remotes.delete(id);
  }

  private updateRemoteAvatar(peer: PeerInfo): void {
    this.removeRemote(peer.id);
    this.addRemote(peer);
  }

  private updateRemotes(dt: number): void {
    const feetOffset = this.player.half.y;
    for (const [id, entry] of this.remotes) {
      if (!this.network.samplePeer(id, this.remoteSample)) continue;
      entry.rig.group.position.set(
        this.remoteSample.x,
        this.remoteSample.y - feetOffset,
        this.remoteSample.z,
      );
      entry.rig.group.rotation.y = this.remoteSample.yaw + Math.PI;
      const grounded =
        this.remoteSample.anim === 'idle' ||
        this.remoteSample.anim === 'walk' ||
        this.remoteSample.anim === 'run';
      const vy = this.remoteSample.anim === 'jump' ? 12 : -12;
      entry.rig.update(dt, this.remoteSample.speed, grounded, vy, false);
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    let last = performance.now();
    const loop = (now: number): void => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.0005, (now - last) / 1000));
      last = now;
      this.tick(dt);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private tick(dt: number): void {
    dt = Math.min(0.05, Math.max(0.0005, dt));
    this.quality.update(dt);

    this.input.consumeCameraDelta(this.lookInput);
    if (this.lookInput.x !== 0 || this.lookInput.y !== 0) {
      this.cameraController.addLookDelta(this.lookInput);
    }

    this.input.readMove(this.moveInput);
    const jump = this.input.consumeJump();
    if (this.input.consumeSit()) this.player.sitting = !this.player.sitting;
    this.accumulator = Math.min(this.accumulator + dt, FIXED_STEP * 6);
    let first = true;
    while (this.accumulator >= FIXED_STEP) {
      this.player.step(
        FIXED_STEP,
        this.moveInput,
        jump && first,
        this.cameraController.yaw,
        this.mapScene?.physics ?? nullPhysics,
        this.input.sprinting,
        this.cameraController.shiftLock,
      );
      this.accumulator -= FIXED_STEP;
      first = false;
    }

    const bounds = this.map.bounds;
    if (this.player.position.y < bounds.min[1] - 80) {
      this.respawn();
    }

    this.rig.group.position.set(
      this.player.position.x,
      this.player.position.y - this.player.half.y,
      this.player.position.z,
    );
    this.rig.group.rotation.y = this.player.yaw + Math.PI;
    this.rig.group.visible = !this.cameraController.firstPerson;
    this.rig.update(dt, this.player.speed, this.player.grounded, this.player.velocity.y, this.player.sitting);
    this.cameraController.update(dt, this.player.position);

    this.mapScene?.setViewDistance(this.camera.position, this.quality.settings.viewDistance);
    this.updateRemotes(dt);

    this.network.update(dt, {
      x: this.player.position.x,
      y: this.player.position.y,
      z: this.player.position.z,
      yaw: this.player.yaw,
      anim: this.player.anim,
      speed: this.player.speed,
    });

    this.renderer.render(this.scene, this.camera);

    this.statsAccumulator += dt;
    if (this.statsAccumulator >= 0.25) {
      this.statsAccumulator = 0;
      const info = this.renderer.info.render;
      this.lastStats = {
        fps: Math.round(this.quality.fps),
        drawCalls: info.calls,
        triangles: info.triangles,
        ping: this.network.ping,
        mode: this.quality.settings.mode,
        peers: this.network.peerCount,
        parts: this.mapScene?.stats.parts ?? 0,
        pixelRatio: Math.round(this.quality.pixelRatio * 100) / 100,
        position: [this.player.position.x, this.player.position.y, this.player.position.z],
      };
      this.hooks.onStats?.(this.lastStats);
    }
  }

  getStats(): EngineStats {
    return this.lastStats;
  }

  getMapBytes(): { name: string; bytes: Uint8Array } | null {
    return this.mapBytes;
  }

  private resize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.cameraController.setAspect(w / Math.max(1, h));
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('pointerdown', this.startAudio);
    window.removeEventListener('keydown', this.startAudio);
    this.input.dispose();
    this.network.closeConnection();
    for (const id of [...this.remotes.keys()]) this.removeRemote(id);
    this.rig.dispose();
    this.mapScene?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

const nullPhysics = {
  colliders: [],
  add: () => {
    throw new Error('no physics');
  },
  query: () => [],
} as unknown as MapScene['physics'];

function detectAndParse(bytes: Uint8Array, name: string): { map: MapData; doc: RbxDocument } {
  if (isXmlMap(bytes)) {
    const doc = parseXmlDocument(new TextDecoder().decode(bytes), name);
    return { map: documentToMap(doc), doc };
  }
  const doc = parseBinary(bytes, name);
  return { map: documentToMap(doc), doc };
}
