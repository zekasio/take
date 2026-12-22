import type { ManualSignalingTransport, NetMessage, NetworkTransport } from './types';

const ICE_SERVERS: RTCIceServer[] = String(
  import.meta.env.VITE_ICE_SERVERS ?? 'stun:stun.l.google.com:19302',
)
  .split(',')
  .map((url: string) => url.trim())
  .filter(Boolean)
  .map((urls: string) => ({ urls }));

export function randomId(length = 8): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < length; i++) out += chars[bytes[i]! % chars.length];
  return out;
}

function encodeSignal(payload: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeSignal<T>(code: string): T {
  const cleaned = code.trim().replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

/** Same browser, different tabs. Zero setup, used for local test rooms. */
export class BroadcastChannelTransport implements NetworkTransport {
  readonly kind = 'local';
  readonly label = 'Yerel sekmeler';
  readonly selfId = randomId();
  private channel: BroadcastChannel | null = null;
  private messageHandler: ((m: NetMessage) => void) | null = null;
  private openHandler: ((open: boolean) => void) | null = null;
  private peers = new Set<string>();

  async start(): Promise<void> {
    this.channel = new BroadcastChannel('rbx-web-engine-room');
    this.channel.onmessage = (event: MessageEvent<{ from: string; message: NetMessage }>) => {
      const data = event.data;
      if (!data || data.from === this.selfId) return;
      this.peers.add(data.from);
      this.openHandler?.(true);
      this.messageHandler?.(data.message);
    };
  }

  send(message: NetMessage): void {
    this.channel?.postMessage({ from: this.selfId, message });
  }

  onMessage(handler: (message: NetMessage) => void): void {
    this.messageHandler = handler;
  }

  onOpenChange(handler: (open: boolean) => void): void {
    this.openHandler = handler;
  }

  peerCount(): number {
    return this.peers.size;
  }

  close(): void {
    this.channel?.close();
    this.channel = null;
    this.peers.clear();
  }
}

/**
 * WebRTC P2P with manual signaling. The host creates an offer code (or invite
 * link), the guest returns an answer code. Works on static hosting like Vercel
 * because it needs no signaling server.
 */
export class WebRTCTransport implements ManualSignalingTransport {
  readonly kind = 'webrtc';
  readonly label = 'WebRTC P2P';
  readonly selfId = randomId();
  private readonly connections: RTCPeerConnection[] = [];
  private readonly channels: RTCDataChannel[] = [];
  private messageHandler: ((m: NetMessage) => void) | null = null;
  private openHandler: ((open: boolean) => void) | null = null;

  async start(): Promise<void> {
    /* Nothing to do until a session is created. */
  }

  async createOffer(): Promise<string> {
    if (this.connections.length >= 7) throw new Error('En fazla 7 konuk bağlanabilir.');
    const pc = this.createPeer();
    const channel = pc.createDataChannel('game', { ordered: true });
    this.attachChannel(channel);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIce(pc);
    this.connections.push(pc);
    return encodeSignal({ type: 'offer', sdp: pc.localDescription?.sdp ?? '' });
  }

  async acceptOffer(code: string): Promise<string> {
    const { sdp } = decodeSignal<{ type: string; sdp: string }>(code);
    if (!sdp) throw new Error('Davet kodu geçersiz.');
    const pc = this.createPeer();
    pc.ondatachannel = (event) => this.attachChannel(event.channel);
    await pc.setRemoteDescription({ type: 'offer', sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIce(pc);
    this.connections.push(pc);
    return encodeSignal({ type: 'answer', sdp: pc.localDescription?.sdp ?? '' });
  }

  async acceptAnswer(code: string): Promise<void> {
    const { sdp } = decodeSignal<{ type: string; sdp: string }>(code);
    const pending = this.connections.find((pc) => pc.signalingState === 'have-local-offer');
    if (!pending) throw new Error('Bekleyen bağlantı bulunamadı. Önce davet kodu oluştur.');
    await pending.setRemoteDescription({ type: 'answer', sdp });
  }

  private createPeer(): RTCPeerConnection {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') this.openHandler?.(true);
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.openHandler?.(this.peerCount() > 0);
      }
    };
    return pc;
  }

  private attachChannel(channel: RTCDataChannel): void {
    this.channels.push(channel);
    channel.onopen = () => {
      this.openHandler?.(true);
    };
    channel.onclose = () => {
      const i = this.channels.indexOf(channel);
      if (i >= 0) this.channels.splice(i, 1);
      this.openHandler?.(this.peerCount() > 0);
    };
    channel.onmessage = (event) => {
      try {
        const message = JSON.parse(String(event.data)) as NetMessage;
        this.messageHandler?.(message);
      } catch {
        /* ignore malformed frames */
      }
    };
  }

  send(message: NetMessage): void {
    const payload = JSON.stringify(message);
    for (const channel of this.channels) {
      if (channel.readyState === 'open') channel.send(payload);
    }
  }

  onMessage(handler: (message: NetMessage) => void): void {
    this.messageHandler = handler;
  }

  onOpenChange(handler: (open: boolean) => void): void {
    this.openHandler = handler;
  }

  peerCount(): number {
    return this.channels.filter((c) => c.readyState === 'open').length;
  }

  close(): void {
    for (const channel of this.channels) channel.close();
    for (const pc of this.connections) pc.close();
    this.channels.length = 0;
    this.connections.length = 0;
  }
}

function waitForIce(pc: RTCPeerConnection, timeoutMs = 4000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = (): void => {
      if (pc.iceGatheringState === 'complete') done();
    };
    pc.addEventListener('icegatheringstatechange', check);
    setTimeout(done, timeoutMs);
  });
}

/**
 * External relay adapter. Set VITE_WS_SIGNALING_URL to a WebSocket server that
 * broadcasts JSON frames inside a room. Not hosted on Vercel itself.
 */
export class RelayTransport implements NetworkTransport {
  readonly kind = 'relay';
  readonly label = 'Harici WebSocket';
  readonly selfId = randomId();
  private url: string;
  private socket: WebSocket | null = null;
  private messageHandler: ((m: NetMessage) => void) | null = null;
  private openHandler: ((open: boolean) => void) | null = null;
  private room: string;

  constructor(url: string, room: string) {
    this.url = url;
    this.room = room;
  }

  async start(): Promise<void> {
    const url = `${this.url}${this.url.includes('?') ? '&' : '?'}room=${encodeURIComponent(this.room)}&id=${this.selfId}`;
    this.socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Sunucuya bağlanılamadı.')), 8000);
      this.socket!.onopen = () => {
        clearTimeout(timer);
        this.openHandler?.(true);
        resolve();
      };
      this.socket!.onerror = () => {
        clearTimeout(timer);
        reject(new Error('WebSocket bağlantı hatası.'));
      };
    });
    this.socket.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data)) as NetMessage | { sender: string; message: NetMessage };
        if ('sender' in data) {
          if (data.sender === this.selfId) return;
          this.messageHandler?.(data.message);
        } else {
          this.messageHandler?.(data);
        }
      } catch {
        /* ignore */
      }
    };
    this.socket.onclose = () => this.openHandler?.(false);
  }

  send(message: NetMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ room: this.room, sender: this.selfId, message }));
    }
  }

  onMessage(handler: (message: NetMessage) => void): void {
    this.messageHandler = handler;
  }

  onOpenChange(handler: (open: boolean) => void): void {
    this.openHandler = handler;
  }

  peerCount(): number {
    return this.socket?.readyState === WebSocket.OPEN ? 1 : 0;
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
  }
}

export function envRelayUrl(): string | null {
  const url = import.meta.env.VITE_WS_SIGNALING_URL as string | undefined;
  return url && url.length > 0 ? url : null;
}

export function inviteLink(baseUrl: string, offerCode: string): string {
  const url = new URL(baseUrl);
  url.hash = `invite=${offerCode}`;
  return url.toString();
}

export function readInviteFromUrl(): string | null {
  const hash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  return params.get('invite');
}

export function decodeSignalPayload(code: string): { type: string; sdp: string } {
  return decodeSignal<{ type: string; sdp: string }>(code);
}

export { encodeSignal };
