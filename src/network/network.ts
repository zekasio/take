import type { AvatarConfig } from '../avatar/types';
import { DEFAULT_AVATAR, sanitizeAvatar } from '../avatar/types';
import { BroadcastChannelTransport, envRelayUrl, RelayTransport, WebRTCTransport, randomId } from './transport';
import type { AnimState, ManualSignalingTransport, NetMessage, NetworkTransport, PeerInfo } from './types';

export interface Snapshot {
  time: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: AnimState;
  speed: number;
}

export interface RemotePeer extends PeerInfo {
  buffer: Snapshot[];
  lastSeen: number;
}

export interface ChatEntry {
  id: string;
  name: string;
  text: string;
  ts: number;
  system?: boolean;
}

export interface NetworkCallbacks {
  onPeerJoin(peer: PeerInfo): void;
  onPeerLeave(id: string): void;
  onPeerAvatar(peer: PeerInfo): void;
  onChat(entry: ChatEntry): void;
  onMap(name: string, bytes: Uint8Array): void;
  onStatus(text: string): void;
  onTransportChange(): void;
}

export interface LocalPlayerState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: AnimState;
  speed: number;
}

const SNAPSHOT_HZ = 18;
const INTERP_DELAY = 0.12;
const MAX_MAP_BYTES = 4 * 1024 * 1024;
const MAP_CHUNK_SIZE = 48 * 1024;

export class NetworkManager {
  transport: NetworkTransport | null = null;
  localId = randomId();
  localName = 'Player';
  localAvatar: AvatarConfig = sanitizeAvatar(DEFAULT_AVATAR);
  isHost = false;
  ping = 0;
  readonly peers = new Map<string, RemotePeer>();
  private callbacks: NetworkCallbacks;
  private sendAccumulator = 0;
  private pingAccumulator = 0;
  private seq = 0;
  private sharedMap: { name: string; bytes: Uint8Array } | null = null;
  private incomingMap: { name: string; size: number; chunks: number; parts: string[] } | null = null;
  private lastChatSent = 0;

  constructor(callbacks: NetworkCallbacks) {
    this.callbacks = callbacks;
  }

  get connected(): boolean {
    return this.transport !== null;
  }

  get peerCount(): number {
    return this.peers.size;
  }

  private adopt(transport: NetworkTransport): void {
    this.transport = transport;
    this.localId = transport.selfId;
    transport.onMessage((message) => this.handleMessage(message));
    transport.onOpenChange((open) => {
      if (open) {
        this.sendHello(true);
        this.send({ t: 'avatar', id: this.localId, avatar: this.localAvatar, name: this.localName });
      }
      this.callbacks.onTransportChange();
    });
    this.callbacks.onTransportChange();
  }

  async connectLocal(name: string, avatar: AvatarConfig): Promise<void> {
    this.closeConnection();
    this.localName = name;
    this.localAvatar = sanitizeAvatar(avatar);
    this.isHost = false;
    const transport = new BroadcastChannelTransport();
    await transport.start();
    this.adopt(transport);
    this.sendHello(true);
    this.callbacks.onStatus('Yerel oda açık. Aynı tarayıcıda yeni sekmede oyunu aç.');
  }

  async connectRelay(name: string, avatar: AvatarConfig, room: string): Promise<void> {
    const url = envRelayUrl();
    if (!url) throw new Error('VITE_WS_SIGNALING_URL tanımlı değil.');
    this.closeConnection();
    this.localName = name;
    this.localAvatar = sanitizeAvatar(avatar);
    this.isHost = true;
    const transport = new RelayTransport(url, room);
    this.adopt(transport);
    await transport.start();
    this.sendHello(true);
    this.callbacks.onStatus(`Harici sunucuya bağlandı (oda: ${room}).`);
  }

  async startWebRTC(name: string, avatar: AvatarConfig): Promise<void> {
    this.closeConnection();
    this.localName = name;
    this.localAvatar = sanitizeAvatar(avatar);
    this.isHost = true;
    const transport = new WebRTCTransport();
    await transport.start();
    this.adopt(transport);
    this.callbacks.onStatus('WebRTC hazır. Davet kodu oluştur ve karşı tarafa gönder.');
  }

  private signaling(): ManualSignalingTransport {
    if (!this.transport || !('createOffer' in this.transport)) {
      throw new Error('WebRTC oturumu açık değil.');
    }
    return this.transport as ManualSignalingTransport;
  }

  async createOffer(): Promise<string> {
    const code = await this.signaling().createOffer();
    this.callbacks.onStatus('Davet kodu hazır. Karşı tarafa gönder; dönen cevabı buraya yapıştır.');
    return code;
  }

  async acceptOffer(code: string): Promise<string> {
    const answer = await this.signaling().acceptOffer(code);
    this.callbacks.onStatus('Cevap kodu hazır. Onu oda sahibine gönder.');
    return answer;
  }

  async acceptAnswer(code: string): Promise<void> {
    await this.signaling().acceptAnswer(code);
    this.callbacks.onStatus('Cevap alındı, bağlantı kuruluyor...');
  }

  private sendHello(wantMap: boolean): void {
    this.send({
      t: 'hello',
      id: this.localId,
      name: this.localName,
      avatar: this.localAvatar,
      wantMap,
    });
  }

  setProfile(name: string, avatar: AvatarConfig): void {
    this.localName = name;
    this.localAvatar = sanitizeAvatar(avatar);
    if (!this.transport) return;
    this.send({ t: 'avatar', id: this.localId, avatar: this.localAvatar, name: this.localName });
  }

  setSharedMap(name: string, bytes: Uint8Array | null): void {
    this.sharedMap = bytes && bytes.byteLength <= MAX_MAP_BYTES ? { name, bytes } : null;
  }

  sendChat(text: string): boolean {
    const clean = sanitizeChat(text);
    if (!clean) return false;
    const now = performance.now();
    if (now - this.lastChatSent < 600) return false;
    this.lastChatSent = now;
    const entry: ChatEntry = { id: this.localId, name: this.localName, text: clean, ts: Date.now() };
    this.send({ t: 'chat', id: this.localId, name: this.localName, text: clean, ts: entry.ts });
    this.callbacks.onChat(entry);
    return true;
  }

  systemChat(text: string): void {
    this.callbacks.onChat({ id: 'system', name: 'Sistem', text, ts: Date.now(), system: true });
  }

  private send(message: NetMessage): void {
    this.transport?.send(message);
  }

  private handleMessage(message: NetMessage): void {
    switch (message.t) {
      case 'hello': {
        if (message.id === this.localId) return;
        const isNew = !this.peers.has(message.id);
        const avatar = sanitizeAvatar(message.avatar);
        const peer: RemotePeer = {
          id: message.id,
          name: String(message.name).slice(0, 20) || 'Player',
          avatar,
          buffer: this.peers.get(message.id)?.buffer ?? [],
          lastSeen: performance.now(),
        };
        this.peers.set(message.id, peer);
        if (isNew) {
          this.callbacks.onPeerJoin(peer);
          this.callbacks.onStatus(`${peer.name} odaya katıldı.`);
          this.systemChat(`${peer.name} odaya katıldı.`);
          // Answer with our own hello + avatar so the new peer sees us too.
          this.sendHello(false);
          this.send({ t: 'avatar', id: this.localId, avatar: this.localAvatar, name: this.localName });
          if (message.wantMap && this.sharedMap) this.sendMap(this.sharedMap);
        }
        break;
      }
      case 'snapshot': {
        if (message.id === this.localId) return;
        let peer = this.peers.get(message.id);
        if (!peer) {
          peer = {
            id: message.id,
            name: 'Player',
            avatar: sanitizeAvatar(DEFAULT_AVATAR),
            buffer: [],
            lastSeen: performance.now(),
          };
          this.peers.set(message.id, peer);
          this.callbacks.onPeerJoin(peer);
        }
        peer.lastSeen = performance.now();
        peer.buffer.push({
          time: performance.now(),
          x: message.x,
          y: message.y,
          z: message.z,
          yaw: message.yaw,
          anim: message.anim,
          speed: message.speed,
        });
        if (peer.buffer.length > 30) peer.buffer.splice(0, peer.buffer.length - 30);
        break;
      }
      case 'avatar': {
        const peer = this.peers.get(message.id);
        if (!peer) return;
        peer.avatar = sanitizeAvatar(message.avatar);
        peer.name = String(message.name).slice(0, 20) || peer.name;
        this.callbacks.onPeerAvatar(peer);
        break;
      }
      case 'chat':
        this.callbacks.onChat({
          id: message.id,
          name: String(message.name).slice(0, 20),
          text: sanitizeChat(message.text),
          ts: message.ts,
        });
        break;
      case 'leave': {
        this.removePeer(message.id);
        break;
      }
      case 'ping':
        this.send({ t: 'pong', id: this.localId, ts: message.ts, to: message.id });
        break;
      case 'pong':
        if (message.to === this.localId) {
          this.ping = Math.max(1, Math.round(performance.now() - message.ts));
        }
        break;
      case 'map-meta': {
        if (message.size > MAX_MAP_BYTES) {
          this.callbacks.onStatus('Harita çok büyük (4 MB üstü), aktarılmadı.');
          return;
        }
        this.incomingMap = {
          name: message.name,
          size: message.size,
          chunks: message.chunks,
          parts: new Array(message.chunks).fill(''),
        };
        this.callbacks.onStatus(`${message.name} haritası alınıyor...`);
        break;
      }
      case 'map-chunk': {
        if (!this.incomingMap) return;
        this.incomingMap.parts[message.index] = message.data;
        break;
      }
      case 'map-end': {
        if (!this.incomingMap) return;
        const map = this.incomingMap;
        this.incomingMap = null;
        if (map.parts.some((p) => !p)) {
          this.callbacks.onStatus('Harita aktarımı eksik kaldı.');
          return;
        }
        try {
          const binary = atob(map.parts.join(''));
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          this.callbacks.onMap(map.name, bytes);
        } catch {
          this.callbacks.onStatus('Harita verisi çözülemedi.');
        }
        break;
      }
      default:
        break;
    }
  }

  private sendMap(map: { name: string; bytes: Uint8Array }): void {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < map.bytes.length; i += chunk) {
      binary += String.fromCharCode(...map.bytes.subarray(i, i + chunk));
    }
    const encoded = btoa(binary);
    const total = Math.ceil(encoded.length / MAP_CHUNK_SIZE);
    this.send({ t: 'map-meta', id: this.localId, name: map.name, size: map.bytes.byteLength, chunks: total });
    for (let i = 0; i < total; i++) {
      this.send({
        t: 'map-chunk',
        id: this.localId,
        index: i,
        data: encoded.slice(i * MAP_CHUNK_SIZE, (i + 1) * MAP_CHUNK_SIZE),
      });
    }
    this.send({ t: 'map-end', id: this.localId });
  }

  removePeer(id: string): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    this.callbacks.onPeerLeave(id);
    this.callbacks.onStatus(`${peer.name} odadan ayrıldı.`);
    this.systemChat(`${peer.name} odadan ayrıldı.`);
  }

  /** Sends local snapshots at ~18 Hz and handles ping timing. */
  update(dt: number, local: LocalPlayerState): void {
    if (!this.transport) return;
    this.sendAccumulator += dt;
    this.pingAccumulator += dt;
    if (this.sendAccumulator >= 1 / SNAPSHOT_HZ) {
      this.sendAccumulator = 0;
      this.seq++;
      this.send({
        t: 'snapshot',
        id: this.localId,
        seq: this.seq,
        x: round(local.x),
        y: round(local.y),
        z: round(local.z),
        yaw: round(local.yaw),
        anim: local.anim,
        speed: round(local.speed),
      });
    }
    if (this.pingAccumulator >= 2) {
      this.pingAccumulator = 0;
      this.send({ t: 'ping', id: this.localId, ts: performance.now() });
    }
    const now = performance.now();
    for (const [id, peer] of this.peers) {
      if (now - peer.lastSeen > 20000) this.removePeer(id);
    }
  }

  /** Samples a peer position with interpolation. Returns false if no data. */
  samplePeer(id: string, out: { x: number; y: number; z: number; yaw: number; anim: AnimState; speed: number }): boolean {
    const peer = this.peers.get(id);
    if (!peer || peer.buffer.length === 0) return false;
    const renderTime = performance.now() - INTERP_DELAY;
    const buffer = peer.buffer;
    if (buffer.length === 1 || renderTime <= buffer[0]!.time) {
      const s = buffer[buffer.length - 1]!;
      out.x = s.x;
      out.y = s.y;
      out.z = s.z;
      out.yaw = s.yaw;
      out.anim = s.anim;
      out.speed = s.speed;
      return true;
    }
    for (let i = buffer.length - 1; i > 0; i--) {
      const b = buffer[i]!;
      const a = buffer[i - 1]!;
      if (renderTime >= a.time && renderTime <= b.time) {
        const span = Math.max(1, b.time - a.time);
        const t = Math.min(1, Math.max(0, (renderTime - a.time) / span));
        out.x = a.x + (b.x - a.x) * t;
        out.y = a.y + (b.y - a.y) * t;
        out.z = a.z + (b.z - a.z) * t;
        out.yaw = a.yaw + shortestAngle(a.yaw, b.yaw) * t;
        out.anim = b.anim;
        out.speed = b.speed;
        return true;
      }
    }
    const last = buffer[buffer.length - 1]!;
    out.x = last.x;
    out.y = last.y;
    out.z = last.z;
    out.yaw = last.yaw;
    out.anim = last.anim;
    out.speed = last.speed;
    return true;
  }

  closeConnection(): void {
    if (this.transport) {
      this.send({ t: 'leave', id: this.localId });
      this.transport.close();
    }
    this.transport = null;
    for (const id of [...this.peers.keys()]) {
      this.peers.delete(id);
      this.callbacks.onPeerLeave(id);
    }
    this.incomingMap = null;
    this.callbacks.onTransportChange();
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function shortestAngle(a: number, b: number): number {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function sanitizeChat(text: string): string {
  return String(text)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

export function makeRoomCode(): string {
  return randomId(5).toUpperCase();
}
