import type { AvatarConfig } from '../avatar/types';

export type AnimState = 'idle' | 'walk' | 'run' | 'jump' | 'fall' | 'sit';

export interface PeerInfo {
  id: string;
  name: string;
  avatar: AvatarConfig;
}

export type NetMessage =
  | { t: 'hello'; id: string; name: string; avatar: AvatarConfig; wantMap: boolean }
  | { t: 'snapshot'; id: string; seq: number; x: number; y: number; z: number; yaw: number; anim: AnimState; speed: number }
  | { t: 'chat'; id: string; name: string; text: string; ts: number }
  | { t: 'avatar'; id: string; avatar: AvatarConfig; name: string }
  | { t: 'leave'; id: string }
  | { t: 'ping'; id: string; ts: number }
  | { t: 'pong'; id: string; ts: number; to: string }
  | { t: 'map-meta'; id: string; name: string; size: number; chunks: number }
  | { t: 'map-chunk'; id: string; index: number; data: string }
  | { t: 'map-end'; id: string };

export interface NetworkTransport {
  readonly kind: string;
  readonly label: string;
  readonly selfId: string;
  start(): Promise<void>;
  send(message: NetMessage): void;
  onMessage(handler: (message: NetMessage) => void): void;
  onOpenChange(handler: (open: boolean) => void): void;
  peerCount(): number;
  close(): void;
}

/** Optional interface for transports that use manual copy/paste signaling. */
export interface ManualSignalingTransport extends NetworkTransport {
  createOffer(): Promise<string>;
  acceptOffer(code: string): Promise<string>;
  acceptAnswer(code: string): Promise<void>;
}
